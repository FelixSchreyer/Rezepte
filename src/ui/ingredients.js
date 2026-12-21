// "Ingredients" page of the account panel (admins only): how every eaten
// ingredient line was matched to the ingredient dictionary, and the place to
// correct it. A correction is saved for that wording, for everyone, and wins
// over the dictionary and the AI (see lib/ingredients.js).
//
//   m.editKey   the row being corrected, or ""
//   m.search    the search text while correcting
//   m.matching  the AI is being asked about the remaining lines
//   m.traiting  the AI is estimating dish traits
//
// Below the ingredients: the dish traits (fatty, spicy, …) of every cooked
// recipe, switched on and off with a tap (see lib/trait-sync.js).

import { state } from "../state.js";
import { el } from "../lib/dom.js";
import { ancestors, candidates, coverage, displayName, eatenLines, matchesByKey, pendingKeys, reviewRows } from "../lib/ingredients.js";
import { loadVocab, matchInBackground, vocabIndex } from "../lib/ingredient-sync.js";
import { Backend } from "../backend/index.js";
import { DISH_TRAITS } from "../config.js";
import { currentTraits, toggleTrait, traitsInBackground } from "../lib/trait-sync.js";
import { renderModalInPlace } from "./modal.js";

var SOURCE_LABEL = { vocab: "Dictionary", llm: "AI", manual: "Checked" };
var RESULTS = 8;

export function renderIngredients(m) {
  var wrap = el("div");
  var index = vocabIndex();
  if (!index) {
    if (!m.vocabLoading) {
      m.vocabLoading = true;
      loadVocab().catch(function(){ m.error = "Couldn't load the ingredient dictionary — check your connection."; })
        .then(function(){ m.vocabLoading = false; if (state.modal === m) renderModalInPlace(); });
    }
    wrap.appendChild(el("p", { class: "reminder-note", text: m.error || "Loading the ingredient dictionary…" }));
    return wrap;
  }

  var lines = eatenLines(state.cookEvents);
  var matches = matchesByKey(state.ingredientMatches);
  var cov = coverage(lines, index, matches);
  var pending = pendingKeys(lines, index, matches);

  wrap.appendChild(el("p", { class: "reminder-lede", text: cov.total
    ? cov.matched + " of " + cov.total + " eaten ingredient lines matched."
    : "Nothing marked as cooked yet. Once it is, its ingredients show up here." }));
  if (pending.length) {
    wrap.appendChild(el("button", {
      class: "btn btn-primary btn-block", attrs: m.matching ? { type: "button", disabled: "" } : { type: "button" },
      text: m.matching ? "Matching…" : "Match " + pending.length + " with AI",
      on: { click: function(){ matchRemaining(m, lines); } }
    }));
  }
  if (m.error) wrap.appendChild(el("div", { class: "form-error", style: "margin:10px 0 0;", text: m.error }));

  var ul = el("ul", { class: "ingr-list" });
  reviewRows(lines, index, matches).forEach(function(row){ ul.appendChild(renderRow(m, index, row)); });
  wrap.appendChild(ul);

  wrap.appendChild(renderTraits(m));

  wrap.appendChild(el("p", { class: "ingr-credit", text: "Ingredient dictionary: Open Food Facts, under the Open Database License." }));
  return wrap;
}

function renderRow(m, index, row) {
  var li = el("li", { class: "ingr-row" + (row.resolved ? "" : " open") });
  var target = row.id ? displayName(index, row.id) : (row.source === "manual" ? "Not an ingredient" : "Not matched");
  li.appendChild(el("button", { class: "ingr-head", attrs: { type: "button", "aria-expanded": String(m.editKey === row.key) }, on: { click: function(){
    m.editKey = m.editKey === row.key ? "" : row.key;
    m.search = row.key;
    m.error = "";
    renderModalInPlace();
  } } }, [
    el("span", { class: "ingr-key", text: row.key }),
    el("span", { class: "ingr-arrow", attrs: { "aria-hidden": "true" }, text: "→" }),
    el("span", { class: "ingr-target", text: target }),
    row.source ? el("span", { class: "ingr-source", text: SOURCE_LABEL[row.source] }) : null
  ]));

  var meta = row.id ? ancestors(row.id, index).slice(0, 3).map(function(id){ return displayName(index, id); }) : [];
  li.appendChild(el("div", { class: "ingr-meta", text:
    (meta.length ? meta.join(" › ") + " · " : "") + "eaten " + row.count + "× · e.g. “" + row.example + "”" }));

  if (m.editKey === row.key) li.appendChild(renderEditor(m, index, row));
  return li;
}

// Search the dictionary; picking an entry (or "Not an ingredient") saves it.
function renderEditor(m, index, row) {
  var box = el("div", { class: "ingr-edit" });
  var input = el("input", { attrs: { type: "text", "aria-label": "Search the ingredient dictionary", autocomplete: "off" } });
  input.value = m.search || "";
  var results = el("div", { class: "ingr-results" });
  function fill() {
    results.innerHTML = "";
    candidates((m.search || "").toLowerCase(), index, RESULTS).forEach(function(c){
      results.appendChild(el("button", { class: "btn btn-sm", attrs: { type: "button" }, text: c.name, on: { click: function(){ save(m, row.key, c.id); } } }));
    });
    results.appendChild(el("button", { class: "btn btn-ghost btn-sm", attrs: { type: "button" }, text: "Not an ingredient", on: { click: function(){ save(m, row.key, null); } } }));
  }
  // Only the results are redrawn while typing, so the field keeps its focus.
  input.addEventListener("input", function(e){ m.search = e.target.value; fill(); });
  fill();
  box.appendChild(input);
  box.appendChild(results);
  return box;
}

function save(m, key, offId) {
  m.error = "";
  Backend.saveIngredientMatches([{ key: key, offId: offId, source: "manual" }], state.uid).then(function(){
    m.editKey = "";
    if (state.modal === m) renderModalInPlace();
  }).catch(function(){
    m.error = "Couldn't save — check your connection and try again.";
    if (state.modal === m) renderModalInPlace();
  });
}

function matchRemaining(m, lines) {
  m.matching = true;
  m.error = "";
  renderModalInPlace();
  matchInBackground(lines).catch(function(){
    m.error = "The AI couldn't match them right now — try again later.";
  }).then(function(){
    m.matching = false;
    if (state.modal === m) renderModalInPlace();
  });
}


// ---------- dish traits ----------

function cookedRecipes() {
  var seen = {};
  return state.cookEvents.map(function(c){ return c.recipeId; })
    .filter(function(id){ if (seen[id]) return false; seen[id] = true; return true; })
    .map(function(id){ return state.recipes.find(function(r){ return r.id === id; }); })
    .filter(Boolean)
    .sort(function(a, b){ return a.title.localeCompare(b.title); });
}

function renderTraits(m) {
  var box = el("section", { class: "trait-section" });
  box.appendChild(el("h3", { class: "trait-title", text: "Dish traits" }));
  var recipes = cookedRecipes();
  var missing = recipes.filter(function(r){ return !currentTraits(r, state.recipeTraits); });
  box.appendChild(el("p", { class: "reminder-lede", text: recipes.length
    ? "What the AI thinks each cooked dish is like. Tap to correct; a correction stays even when the recipe changes."
    : "Dishes show up here once they were marked as cooked." }));
  if (missing.length) {
    box.appendChild(el("button", {
      class: "btn btn-primary btn-block", attrs: m.traiting ? { type: "button", disabled: "" } : { type: "button" },
      text: m.traiting ? "Estimating…" : "Estimate " + missing.length + " with AI",
      on: { click: function(){ estimateTraits(m, missing); } }
    }));
  }
  if (m.traitError) box.appendChild(el("div", { class: "form-error", style: "margin:10px 0 0;", text: m.traitError }));
  var ul = el("ul", { class: "ingr-list" });
  recipes.forEach(function(r){
    var now = currentTraits(r, state.recipeTraits);
    var row = (state.recipeTraits || []).find(function(t){ return t.recipeId === r.id; });
    var li = el("li", { class: "ingr-row" + (now ? "" : " open") });
    li.appendChild(el("div", { class: "ingr-head" }, [
      el("span", { class: "ingr-key", text: r.title }),
      el("span", { class: "ingr-source", text: !now ? "Not estimated" : row && row.source === "manual" ? "Checked" : "AI" })
    ]));
    var chips = el("div", { class: "trait-chips" });
    DISH_TRAITS.forEach(function(t){
      var on = !!now && now.indexOf(t.id) >= 0;
      chips.appendChild(el("button", {
        class: "btn btn-sm trait-chip" + (on ? " on" : ""),
        attrs: { type: "button", "aria-pressed": String(on), title: t.hint },
        text: t.label,
        on: { click: function(){
          m.traitError = "";
          toggleTrait(r, t.id).catch(function(){
            m.traitError = "Couldn't save — check your connection and try again.";
            if (state.modal === m) renderModalInPlace();
          });
        } }
      }));
    });
    li.appendChild(chips);
    ul.appendChild(li);
  });
  box.appendChild(ul);
  return box;
}

function estimateTraits(m, recipes) {
  m.traiting = true;
  m.traitError = "";
  renderModalInPlace();
  traitsInBackground(recipes).catch(function(){
    m.traitError = "The AI couldn't estimate them right now — try again later.";
  }).then(function(){
    m.traiting = false;
    if (state.modal === m) renderModalInPlace();
  });
}
