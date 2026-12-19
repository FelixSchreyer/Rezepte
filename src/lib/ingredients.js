// Maps recipe ingredient lines onto the ingredient dictionary
// (data/ingredients.json, built from Open Food Facts by
// scripts/build-ingredient-vocab.py). Pure: the dictionary and the saved
// matches are passed in, so everything here can be tested without a network.
//
// A line resolves in this order:
//   1. its key — the line without amount, unit and preparation, lower-cased
//      and roughly singular (parseIngredient() from shopping.js)
//   2. a saved match for that key (an admin's correction, or the AI's pick)
//   3. the dictionary: a name or synonym that is exactly the key — or the key
//      without words like "fresh" or "large". Never a part of a name: "oat
//      milk" must not become "milk".
//   4. otherwise unmatched; candidates() then offers the AI a short list to
//      choose from (see lib/ingredient-sync.js).

import { parseIngredient } from "./shopping.js";

// Words that describe a food without changing what it is. Removed only for
// a second try, so an entry that contains one ("ground ginger") still wins.
var DESCRIPTORS = {
  fresh: 1, freshly: 1, large: 1, small: 1, medium: 1, big: 1, ripe: 1, organic: 1,
  chopped: 1, diced: 1, sliced: 1, minced: 1, grated: 1, peeled: 1, cubed: 1, crushed: 1,
  shredded: 1, halved: 1, quartered: 1, trimmed: 1, washed: 1, rinsed: 1, cooked: 1,
  finely: 1, roughly: 1, thinly: 1, lightly: 1, good: 1, quality: 1, extra: 1, virgin: 1,
  boneless: 1, skinless: 1, unsalted: 1, plain: 1, about: 1, approx: 1
};

// "pinch of salt", "salt to taste", "parsley, to serve": what's left is the food.
var LEADING = /^(?:(?:a|an|some|few|a few)\s+)?(?:pinche?|handful|dash|splash|knob|drizzle|sprig|bunch|piece|slice|cup|can|tin)s?\s+of\s+/;
var TRAILING = /\s+(?:to taste|to serve|for serving|for garnish|for frying|optional|as needed|if needed)$/;

export function ingredientKey(text) {
  var key = parseIngredient(text).key || "";
  key = key.replace(/[.;:!?]+$/, "").replace(/\s+/g, " ").trim();
  for (var i = 0; i < 2; i++) key = key.replace(LEADING, "").replace(TRAILING, "").replace(/^of\s+/, "").trim();
  return key;
}

function withoutDescriptors(key) {
  return key.split(" ").filter(function (w) { return !DESCRIPTORS[w]; }).join(" ");
}

function words(key) {
  return key.split(/[^a-z0-9àâäçéèêëîïôöùûüñœ']+/).filter(function (w) { return w.length > 1; });
}

// vocab: the parsed data/ingredients.json — { items: { id: [name, [synonyms], [parents]] } }
export function buildIndex(vocab) {
  var items = vocab.items || {};
  var exact = {};      // key -> id
  var rank = {};       // key -> how strongly exact[key] claims it
  var byWord = {};     // word -> [id]
  var ids = Object.keys(items);
  // When two entries share a key, a main name beats a synonym, and both beat
  // a name that only matches once "pinch of" and the like are cut off
  // ("knob of butter" must not take "butter"). English entries ("en:...")
  // win ties.
  ids.sort(function (a, b) { return (a.indexOf("en:") === 0) - (b.indexOf("en:") === 0); });
  function claim(name, id, strength) {
    var plain = parseIngredient(name).key || "";
    var k = ingredientKey(name);
    if (!k) return;
    var r = strength - (k === plain ? 0 : 2);
    if (rank[k] === undefined || r >= rank[k]) { exact[k] = id; rank[k] = r; }
  }
  ids.forEach(function (id) {
    items[id][1].forEach(function (s) { claim(s, id, 1); });
    claim(items[id][0], id, 2);
  });
  ids.forEach(function (id) {
    var seen = {};
    [items[id][0]].concat(items[id][1]).forEach(function (n) {
      words(ingredientKey(n)).forEach(function (w) {
        if (seen[w]) return;
        seen[w] = true;
        (byWord[w] = byWord[w] || []).push(id);
      });
    });
  });
  return { items: items, exact: exact, byWord: byWord };
}

export function displayName(index, id) {
  var item = index.items[id];
  return item ? item[0] : id;
}

// matches: { key: { offId, source } } — the saved ones (see matchesByKey()).
// Returns { key, id, source }: source "manual" | "llm" | "vocab", or null
// when nothing matched. A saved match with offId null means "no ingredient"
// (manual) or "the AI found none" (llm).
export function matchLine(text, index, matches) {
  var key = ingredientKey(text);
  if (!key) return { key: "", id: null, source: null };
  var saved = matches[key];
  if (saved) return { key: key, id: saved.offId || null, source: saved.source };
  if (index.exact[key]) return { key: key, id: index.exact[key], source: "vocab" };
  var bare = withoutDescriptors(key);
  if (bare && bare !== key && index.exact[bare]) return { key: key, id: index.exact[bare], source: "vocab" };
  return { key: key, id: null, source: null };
}

export function matchesByKey(rows) {
  var out = {};
  (rows || []).forEach(function (r) { out[r.key] = r; });
  return out;
}

// Up to n dictionary entries that share words with the key, most shared
// words first, then the shortest name — the AI chooses among these.
export function candidates(key, index, n) {
  var score = {};
  var ws = words(withoutDescriptors(key) || key);
  ws.forEach(function (w) {
    (index.byWord[w] || []).forEach(function (id) { score[id] = (score[id] || 0) + 1; });
  });
  return Object.keys(score)
    .sort(function (a, b) {
      return score[b] - score[a] ||
        displayName(index, a).length - displayName(index, b).length ||
        (b.indexOf("en:") === 0) - (a.indexOf("en:") === 0) ||
        (a < b ? -1 : 1);
    })
    .slice(0, n || 20)
    .map(function (id) { return { id: id, name: displayName(index, id), synonyms: index.items[id][1].slice(0, 3) }; });
}

// The entry's parents, their parents and so on, nearest first, each once:
// spring onion -> [onion, onion family vegetable, root vegetable, ...].
export function ancestors(id, index) {
  var out = [];
  var seen = {};
  var queue = ((index.items[id] || [])[2] || []).slice();
  while (queue.length) {
    var p = queue.shift();
    if (seen[p] || !index.items[p]) continue;
    seen[p] = true;
    out.push(p);
    queue = queue.concat(index.items[p][2]);
  }
  return out;
}

// Every ingredient line that was eaten: the snapshots on the cook events.
export function eatenLines(events) {
  var out = [];
  (events || []).forEach(function (e) { (e.ingredients || []).forEach(function (t) { out.push(t); }); });
  return out;
}

// Resolved = matched to an entry, or marked by an admin as no ingredient.
function resolved(m) {
  return !!m.id || (m.source === "manual");
}

// { matched, total } over the eaten lines.
export function coverage(lines, index, matches) {
  var total = 0, matched = 0;
  lines.forEach(function (t) {
    var m = matchLine(t, index, matches);
    if (!m.key) return;
    total++;
    if (resolved(m)) matched++;
  });
  return { matched: matched, total: total };
}

// Keys nobody has looked at yet — no saved match and no dictionary hit —
// each once. These are what the AI is asked about.
export function pendingKeys(lines, index, matches) {
  var seen = {};
  var out = [];
  lines.forEach(function (t) {
    var m = matchLine(t, index, matches);
    if (!m.key || m.source || seen[m.key]) return;
    seen[m.key] = true;
    out.push(m.key);
  });
  return out;
}

// One row per key for the review page: how it resolved, how often it was
// eaten, and one line as an example. Unresolved first, then the AI's picks,
// then admins' corrections, then dictionary hits; alphabetical within.
var ORDER = { none: 0, llm: 1, manual: 2, vocab: 3 };

export function reviewRows(lines, index, matches) {
  var byKey = {};
  lines.forEach(function (t) {
    var m = matchLine(t, index, matches);
    if (!m.key) return;
    if (!byKey[m.key]) byKey[m.key] = { key: m.key, id: m.id, source: m.source, resolved: resolved(m), count: 0, example: t };
    byKey[m.key].count++;
  });
  return Object.keys(byKey).map(function (k) { return byKey[k]; }).sort(function (a, b) {
    var oa = a.resolved ? ORDER[a.source] : 0, ob = b.resolved ? ORDER[b.source] : 0;
    return oa - ob || (a.key < b.key ? -1 : 1);
  });
}
