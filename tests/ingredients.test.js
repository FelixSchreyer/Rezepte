// Tests for src/lib/ingredients.js — matching ingredient lines onto the
// dictionary. A small hand-made dictionary for the rules, then one check
// against the real data/ingredients.json.

import { describe, it, expect } from "./harness.js";
import { SEED_RECIPES } from "../src/backend/seed.js";
import { ancestors, buildIndex, candidates, coverage, eatenLines, ingredientKey, matchLine, matchesByKey, pendingKeys, reviewRows } from "../src/lib/ingredients.js";

var VOCAB = { items: {
  "en:spring-onion": ["spring onion", ["green onion", "scallions"], ["en:onion"]],
  "en:onion": ["onion", ["onions"], ["en:onion-family-vegetable", "en:vegetable"]],
  "en:onion-family-vegetable": ["onion family vegetable", [], ["en:vegetable"]],
  "en:vegetable": ["vegetable", [], []],
  "en:milk": ["milk", [], ["en:dairy"]],
  "en:dairy": ["dairy", [], []],
  "en:oat-milk": ["oat milk", [], []],
  "en:white-rice": ["white rice", [], ["en:rice"]],
  "en:rice": ["rice", [], []],
  "en:salt": ["salt", [], []],
  "en:courgette": ["Courgette", ["zucchini"], ["en:vegetable"]],
  "en:pear": ["pear", [], []],
  "en:ground-ginger": ["ground ginger", [], ["en:ginger"]],
  "en:ginger": ["ginger", ["ginger root"], []],
  "en:knob-of-butter": ["knob of butter", [], ["en:butter"]],
  "en:butter": ["butter", [], ["en:dairy"]]
} };
var INDEX = buildIndex(VOCAB);

function id(text, saved) {
  return matchLine(text, INDEX, matchesByKey(saved || [])).id;
}

describe("ingredients — the key of a line", function () {
  it("drops amount, unit and preparation", function () {
    expect(ingredientKey("1 spring onion, green part only")).toBe("spring onion");
    expect(ingredientKey("200g white rice")).toBe("white rice");
    expect(ingredientKey("2 large carrots, diced")).toBe("large carrot");
  });

  it("drops \"pinch of\" and \"to taste\"", function () {
    expect(ingredientKey("pinch of salt")).toBe("salt");
    expect(ingredientKey("salt to taste")).toBe("salt");
  });

  it("is empty for an empty line", function () {
    expect(ingredientKey("  ")).toBe("");
  });
});

describe("ingredients — matching", function () {
  it("finds an entry by its name or a synonym, singular or plural", function () {
    expect(id("2 scallions, sliced")).toBe("en:spring-onion");
    expect(id("1 green onion")).toBe("en:spring-onion");
    expect(id("3 onions")).toBe("en:onion");
    expect(id("1 zucchini")).toBe("en:courgette");
    expect(id("1 courgette, peeled and sliced")).toBe("en:courgette");
  });

  it("never takes part of a name: oat milk is not milk", function () {
    expect(id("200 ml oat milk")).toBe("en:oat-milk");
    expect(id("200 ml almond milk")).toBeNull();
  });

  it("tries again without words like \"ripe\" or \"fresh\"", function () {
    expect(id("1 ripe pear, peeled and grated")).toBe("en:pear");
    expect(id("1 tsp fresh ginger")).toBe("en:ginger");
  });

  it("keeps a describing word when an entry has it", function () {
    expect(id("1 tsp ground ginger")).toBe("en:ground-ginger");
  });

  it("prefers a real name over one that only matches after cutting \"knob of\"", function () {
    expect(id("1 tbsp butter")).toBe("en:butter");
  });

  it("puts a saved match before the dictionary", function () {
    expect(id("1 onion", [{ key: "onion", offId: "en:spring-onion", source: "manual" }])).toBe("en:spring-onion");
  });

  it("reports a saved \"no ingredient\" and where it came from", function () {
    var m = matchLine("to serve", INDEX, matchesByKey([{ key: "to serve", offId: null, source: "manual" }]));
    expect(m.id).toBeNull();
    expect(m.source).toBe("manual");
  });
});

describe("ingredients — candidates and groups", function () {
  it("offers entries that share words, closest first", function () {
    var names = candidates("almond milk", INDEX, 5).map(function (c) { return c.name; });
    expect(names[0]).toBe("milk");
    expect(names.indexOf("oat milk") !== -1).toBe(true);
  });

  it("offers nothing when no word is shared", function () {
    expect(candidates("quinoa", INDEX, 5)).toHaveLength(0);
  });

  it("lists every ancestor once, nearest first", function () {
    expect(ancestors("en:spring-onion", INDEX)).toEqual(["en:onion", "en:onion-family-vegetable", "en:vegetable"]);
  });
});

describe("ingredients — eaten lines", function () {
  var events = [
    { id: "a", ingredients: ["1 onion", "2 scallions", "200 ml almond milk"] },
    { id: "b", ingredients: ["1 onion", "to serve"] },
    { id: "c" }
  ];
  var lines = eatenLines(events);

  it("collects the snapshots of all cook events", function () {
    expect(lines).toHaveLength(5);
  });

  it("counts a manual \"no ingredient\" as done, an AI \"none\" as open", function () {
    var saved = matchesByKey([
      { key: "to serve", offId: null, source: "manual" },
      { key: "almond milk", offId: null, source: "llm" }
    ]);
    expect(coverage(lines, INDEX, saved)).toEqual({ matched: 4, total: 5 });
  });

  it("asks the AI only about keys nobody has looked at, each once", function () {
    expect(pendingKeys(lines, INDEX, {})).toEqual(["almond milk", "to serve"]);
    expect(pendingKeys(lines, INDEX, matchesByKey([{ key: "almond milk", offId: null, source: "llm" }]))).toEqual(["to serve"]);
  });

  it("lists open rows first and counts how often each was eaten", function () {
    var rows = reviewRows(lines, INDEX, {});
    expect(rows[0].resolved).toBe(false);
    var onion = rows.filter(function (r) { return r.key === "onion"; })[0];
    expect(onion.count).toBe(2);
    expect(onion.source).toBe("vocab");
  });
});

describe("ingredients — the real dictionary", function () {
  it("matches most seed-recipe lines without the AI", async function () {
    var res = await fetch("../data/ingredients.json");
    var index = buildIndex(await res.json());
    var lines = [];
    SEED_RECIPES.forEach(function (r) { lines = lines.concat(r.ingredients); });
    var misses = lines.filter(function (t) { return !matchLine(t, index, {}).id; });
    var rate = 1 - misses.length / lines.length;
    if (rate < 0.7) throw new Error(Math.round(rate * 100) + "% matched; missed: " + misses.join(" | "));
  });
});
