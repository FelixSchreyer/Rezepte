// The side-effecting half of ingredient matching (lib/ingredients.js is the
// pure half): loads the dictionary, and asks the AI about lines it can't
// match, saving the answers to ingredient_matches for everyone.
//
// Runs in the background after "Cooked" (ui/detail.js) and from the admin
// review page (ui/ingredients.js). Nothing waits for it: when it fails, the
// lines simply stay unmatched until the next try.

import { state } from "../state.js";
import { Backend } from "../backend/index.js";
import { buildIndex, candidates, matchesByKey, pendingKeys } from "./ingredients.js";

var VOCAB_URL = "data/ingredients.json";
var BATCH = 100;           // keys per AI call, the Edge Function's limit
var CANDIDATES = 20;

var index = null;
var loading = null;

// The dictionary index once loaded, or null.
export function vocabIndex() {
  return index;
}

// Fetched once per page load (~400 KB), then kept.
export function loadVocab() {
  if (index) return Promise.resolve(index);
  if (!loading) {
    loading = fetch(VOCAB_URL).then(function (res) {
      if (!res.ok) throw new Error("ingredient dictionary: HTTP " + res.status);
      return res.json();
    }).then(function (vocab) {
      index = buildIndex(vocab);
      return index;
    }).finally(function () { loading = null; });
  }
  return loading;
}

var inFlight = {};   // keys being asked about right now, across calls

// Asks the AI about every line in `lines` that nothing matches yet, and
// saves its answers. Resolves with how many keys were answered.
export async function matchInBackground(lines) {
  var idx = await loadVocab();
  var keys = pendingKeys(lines || [], idx, matchesByKey(state.ingredientMatches))
    .filter(function (k) { return !inFlight[k]; });
  if (!keys.length) return 0;
  keys.forEach(function (k) { inFlight[k] = true; });
  var answered = 0;
  try {
    for (var i = 0; i < keys.length; i += BATCH) {
      var items = keys.slice(i, i + BATCH).map(function (k) {
        return { key: k, candidates: candidates(k, idx, CANDIDATES) };
      });
      // Nothing in the dictionary shares a word: no need to ask.
      var rows = items.filter(function (it) { return !it.candidates.length; })
        .map(function (it) { return { key: it.key, offId: null, source: "llm" }; });
      var ask = items.filter(function (it) { return it.candidates.length; });
      if (ask.length) {
        var answers = await Backend.matchIngredients(ask.map(function (it) {
          return { key: it.key, candidates: it.candidates.map(label) };
        }));
        answers.forEach(function (a) {
          var it = ask.find(function (x) { return x.key === a.key; });
          if (!it) return;
          var c = a.choice >= 0 ? it.candidates[a.choice] : null;
          rows.push({ key: a.key, offId: c ? c.id : null, source: "llm" });
        });
      }
      await Backend.saveIngredientMatches(rows, state.uid);
      answered += rows.length;
    }
  } finally {
    keys.forEach(function (k) { delete inFlight[k]; });
  }
  return answered;
}

// "spring onion (green onion, scallions)": synonyms help the AI tell
// similar entries apart.
function label(c) {
  return c.name + (c.synonyms.length ? " (" + c.synonyms.join(", ") + ")" : "");
}
