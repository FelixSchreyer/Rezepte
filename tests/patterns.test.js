// Tests for src/lib/patterns.js — the pattern analysis. Besides the small
// building blocks, it runs on made-up histories of a patient (simulate()):
// a planted "onion -> bad two days later" must be found, a flare with bland
// food must not blame the bland food, and pure chance must stay quiet.

import { describe, it, expect } from "./harness.js";
import { buildIndex } from "../src/lib/ingredients.js";
import { dayKey, shiftDay } from "../src/lib/checkins.js";
import { analyse, findCombos, judge, timeSlot, gammaQuantile, describeHit, describeWindow, groupHits } from "../src/lib/patterns.js";
import { basisOf, currentTraits, traitsByRecipe } from "../src/lib/trait-sync.js";

var VOCAB = { items: {
  "en:onion": ["onion", ["onions"], ["en:onion-family-vegetable"]],
  "en:garlic": ["garlic", [], ["en:onion-family-vegetable"]],
  "en:onion-family-vegetable": ["onion family vegetable", [], ["en:vegetable"]],
  "en:vegetable": ["vegetable", [], []],
  "en:carrot": ["carrot", [], ["en:root-vegetable"]],
  "en:potato": ["potato", [], ["en:root-vegetable"]],
  "en:root-vegetable": ["root vegetable", [], ["en:vegetable"]],
  "en:tomato": ["tomato", [], ["en:vegetable"]],
  "en:lentils": ["lentils", [], ["en:legume"]],
  "en:legume": ["legume", [], []],
  "en:rice": ["rice", [], ["en:cereal"]],
  "en:pasta": ["pasta", [], ["en:cereal"]],
  "en:cereal": ["cereal", [], []],
  "en:chicken": ["chicken", [], ["en:meat"]],
  "en:meat": ["meat", [], []],
  "en:cream": ["cream", [], ["en:dairy"]],
  "en:dairy": ["dairy", [], []]
} };
var INDEX = buildIndex(VOCAB);

var RECIPES = {
  soup:    { ingredients: ["1 onion", "2 garlic", "300 g potato"], traits: [] },
  chicken: { ingredients: ["200 g rice", "1 chicken", "1 carrot"], traits: [] },
  lentil:  { ingredients: ["200 g lentils", "1 carrot", "1 tomato"], traits: ["high-fibre"] },
  creamy:  { ingredients: ["200 g pasta", "100 ml cream"], traits: ["fatty"] },
  tomato:  { ingredients: ["1 onion", "2 garlic", "2 tomato", "200 g pasta"], traits: ["sour"] },
  potato:  { ingredients: ["300 g potato", "1 carrot"], traits: [] },
  bland:   { ingredients: ["200 g rice"], traits: [] }
};
var EVERYDAY = ["soup", "chicken", "lentil", "creamy", "tomato", "potato", "chicken", "potato"];

function rng(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function at(day, hour) {
  var p = day.split("-").map(Number);
  return new Date(p[0], p[1] - 1, p[2], hour, 0).getTime();
}

// A made-up patient: one or two recipe meals a day, mostly good days.
//   effect: { ingredient: "en:onion", lag: 2, chance: 0.85 } — planted trigger
//   flare:  { from, to } (day numbers) — severe phase, bad days, bland rice
export function simulate(opts) {
  var r = rng(opts.seed || 1);
  var n = opts.days || 240;
  var start = "2026-01-05";
  var states = [], phases = [], events = [];
  for (var i = 0; i < n; i++) {
    var inFlare = opts.flare && i >= opts.flare.from && i <= opts.flare.to;
    var x = r();
    states.push(inFlare ? (x < 0.85 ? "poor" : "medium") : (x < 0.75 ? "good" : x < 0.95 ? "medium" : "poor"));
    phases.push(inFlare ? "severe" : "remission");
    var day = shiftDay(start, i);
    var names = inFlare ? ["bland"] : [EVERYDAY[Math.floor(r() * EVERYDAY.length)]];
    if (!inFlare && r() < 0.4) names.push(EVERYDAY[Math.floor(r() * EVERYDAY.length)]);
    if (!inFlare && opts.blandSometimes && r() < 0.05) names.push("bland");
    names.forEach(function (name, k) {
      events.push({ recipeId: name, cookedAt: at(day, k === 0 ? 19 : 12), ingredients: RECIPES[name].ingredients, traits: RECIPES[name].traits, _day: i });
    });
  }
  if (opts.effect) {
    events.forEach(function (ev) {
      var hasIt = ev.ingredients.some(function (t) { return t.indexOf(opts.effect.ingredient.slice(3)) >= 0; });
      var d = ev._day + opts.effect.lag;
      if (hasIt && d < n && phases[ev._day] !== "severe" && r() < opts.effect.chance) states[d] = "poor";
    });
  }
  var checkins = [];
  for (var j = 0; j < n; j++) {
    if (r() < (opts.missing || 0)) continue;
    checkins.push({ day: shiftDay(start, j), state: states[j], phase: phases[j] });
  }
  return { checkins: checkins, cookEvents: events };
}

export function run(sim) {
  return analyse({ checkins: sim.checkins, cookEvents: sim.cookEvents, index: INDEX, matches: {}, recipeTraits: {} });
}

function hitsOf(result, dir) {
  var out = [];
  result.results.forEach(function (r) {
    if (r.direction !== dir) return;
    r.hits.forEach(function (h) { out.push(Object.assign({ version: r.version }, h)); });
  });
  return out;
}

describe("patterns — building blocks", function () {
  it("puts meals into time slots, after midnight counting as late", function () {
    expect(timeSlot(new Date(2026, 0, 5, 8, 0).getTime())).toBe("morning");
    expect(timeSlot(new Date(2026, 0, 5, 12, 30).getTime())).toBe("midday");
    expect(timeSlot(new Date(2026, 0, 5, 16, 0).getTime())).toBe("afternoon");
    expect(timeSlot(new Date(2026, 0, 5, 19, 0).getTime())).toBe("evening");
    expect(timeSlot(new Date(2026, 0, 5, 22, 0).getTime())).toBe("late");
    expect(timeSlot(new Date(2026, 0, 6, 1, 0).getTime())).toBe("late");
  });

  it("clusters ingredients that are almost always eaten together", function () {
    var meals = [];
    var sides = ["en:rice", "en:pasta", "en:potato"];
    for (var i = 0; i < 15; i++) meals.push(["en:onion", "en:garlic", sides[i % 3]]);
    for (var j = 0; j < 6; j++) meals.push(["en:carrot"]);
    expect(findCombos(meals)).toEqual([["en:garlic", "en:onion"]]);
  });

  it("shrinks small counts towards 1", function () {
    var few = judge(2, 0.5);     // 4x as often, but only 2 cases
    var many = judge(20, 5);     // the same 4x, 20 cases
    expect(few.ratio).toBe(4);
    expect(few.shrunk < many.shrunk).toBe(true);
    expect(few.lower <= 1).toBe(true);
    expect(many.lower > 1).toBe(true);
  });

  it("approximates Gamma quantiles closely", function () {
    // Gamma(10, 1): 5% quantile 5.425, 95% quantile 15.705
    expect(Math.abs(gammaQuantile(10, 1, -1.645) - 5.425) < 0.05).toBe(true);
    expect(Math.abs(gammaQuantile(10, 1, 1.645) - 15.705) < 0.05).toBe(true);
  });

  it("says when there is too little data", function () {
    var res = run(simulate({ seed: 3, days: 20 }));
    expect(res.results.length).toBe(6);
    res.results.forEach(function (r) {
      expect(r.enough).toBe(false);
      expect(r.hits).toEqual([]);
    });
  });

  it("copes with no check-ins at all", function () {
    var res = analyse({ checkins: [], cookEvents: [], index: INDEX, matches: {}, recipeTraits: {} });
    expect(res.results.length).toBe(6);
  });
});

describe("patterns — made-up histories", function () {
  it("finds a planted trigger: onion, bad two days later", function () {
    var res = run(simulate({ seed: 7, effect: { ingredient: "en:onion", lag: 2, chance: 0.85 } }));
    var onion = hitsOf(res, "worse").filter(function (h) {
      return h.window === "2-3" && /onion/.test(h.label);
    });
    expect(onion.length > 0).toBe(true);
    // ... and says it in a sentence
    expect(/onion/.test(describeHit(onion[0], "worse"))).toBe(true);
  });

  it("does not blame the bland food of a flare", function () {
    for (var seed = 1; seed <= 5; seed++) {
      var res = run(simulate({ seed: seed, flare: { from: 90, to: 120 }, blandSometimes: true }));
      var rice = hitsOf(res, "worse").concat(hitsOf(res, "better")).filter(function (h) {
        return h.feature === "ing:en:rice";
      });
      expect(rice).toEqual([]);
    }
  });

  it("stays nearly quiet on pure chance", function () {
    var total = 0;
    for (var seed = 11; seed <= 20; seed++) total += hitsOf(run(simulate({ seed: seed, missing: 0.05 })), "worse").length;
    // 10 histories x 3 versions x 3 windows x ~30 features: a handful at most
    expect(total <= 10).toBe(true);
  });
});

describe("patterns — dish traits per recipe", function () {
  var recipe = { id: "r1", title: "Chili", ingredients: ["1 chili"], instructions: "Cook." };

  it("notices when a recipe changed since the AI's estimate", function () {
    var rows = [{ recipeId: "r1", traits: ["spicy"], basis: basisOf(recipe), source: "llm" }];
    expect(currentTraits(recipe, rows)).toEqual(["spicy"]);
    var edited = Object.assign({}, recipe, { ingredients: ["1 chili", "200 ml cream"] });
    expect(currentTraits(edited, rows)).toBe(null);
  });

  it("keeps an admin's correction when the recipe changes", function () {
    var rows = [{ recipeId: "r1", traits: [], basis: "old", source: "manual" }];
    expect(currentTraits(recipe, rows)).toEqual([]);
    expect(traitsByRecipe([recipe], rows)).toEqual({ r1: [] });
  });

  it("uses the recipe's traits for events cooked before snapshots existed", function () {
    var sim = simulate({ seed: 5, days: 30 });
    sim.cookEvents.forEach(function (ev) { ev.traits = null; });
    var res = analyse({ checkins: sim.checkins, cookEvents: sim.cookEvents, index: INDEX, matches: {}, recipeTraits: { creamy: ["fatty"] } });
    expect(!!res.features["trait:fatty"]).toBe(true);
  });
});

describe("patterns — grouping for the page", function () {
  it("makes one card per feature, its windows in order, and counts other versions", function () {
    var entry = { hits: [
      { feature: "grp:x", kind: "group", label: "X", window: "4-7", versionsAgreeing: 1 },
      { feature: "ing:y", kind: "ingredient", label: "Y", window: "0-1", versionsAgreeing: 1 },
      { feature: "grp:x", kind: "group", label: "X", window: "2-3", versionsAgreeing: 3 }
    ] };
    var g = groupHits(entry);
    expect(g.map(function (c) { return c.feature; })).toEqual(["grp:x", "ing:y"]);
    expect(g[0].windows.map(function (h) { return h.window; })).toEqual(["2-3", "4-7"]);
    expect(g[0].otherVersions).toBe(2);
    expect(g[1].otherVersions).toBe(0);
  });
});

describe("patterns — card sentences", function () {
  it("describes a window without repeating the name", function () {
    var h = { window: "2-3", exposed: 9, cases: 14, expected: 3.14 };
    expect(describeWindow(h, "worse")).toBe("2–3 days before: 9 of 14 days that got worse (about 3.1 expected).");
    expect(describeWindow(Object.assign({}, h, { window: "0-1" }), "better")).toBe("Same or previous day: 9 of 14 days that got better (about 3.1 expected).");
  });
});

describe("patterns — card sentences, nothing expected", function () {
  it("says \"almost none\" rather than 0", function () {
    expect(describeWindow({ window: "2-3", exposed: 9, cases: 14, expected: 0.01 }, "worse"))
      .toBe("2–3 days before: 9 of 14 days that got worse (almost none expected).");
  });
});
