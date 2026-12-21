// Dish traits (fatty, spicy, … — DISH_TRAITS in config.js): properties of a
// whole recipe, which the pattern analysis treats like ingredients. The AI
// estimates them once per recipe; admins correct them on the Ingredients
// page. Saved in recipe_traits for everyone.
//
// An estimate belongs to the recipe as it was: `basis` is a fingerprint of
// title, ingredients and steps. When the recipe is edited, the AI's estimate
// no longer counts and is made again. An admin's correction stays.

import { state } from "../state.js";
import { Backend } from "../backend/index.js";
import { DISH_TRAITS } from "../config.js";

var BATCH = 20;   // recipes per AI call, the Edge Function's limit

// FNV-1a, 32 bit: enough to notice that a recipe changed.
export function basisOf(recipe) {
  var text = [recipe.title || "", (recipe.ingredients || []).join("\n"), recipe.instructions || ""].join("\n--\n");
  var h = 0x811c9dc5;
  for (var i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ("0000000" + h.toString(16)).slice(-8);
}

// The recipe's traits as they stand, or null when there is no valid
// estimate (never made, or the recipe changed since).
export function currentTraits(recipe, rows) {
  var row = (rows || []).find(function (t) { return t.recipeId === recipe.id; });
  if (!row) return null;
  if (row.source === "manual" || row.basis === basisOf(recipe)) return row.traits.slice();
  return null;
}

// { recipeId: [trait] } for every recipe with valid traits — what the
// analysis falls back to for cook events from before traits were kept.
export function traitsByRecipe(recipes, rows) {
  var out = {};
  (recipes || []).forEach(function (r) {
    var t = currentTraits(r, rows);
    if (t) out[r.id] = t;
  });
  return out;
}

var inFlight = {};

// Asks the AI about every recipe in `recipes` without valid traits, and
// saves its answers. Resolves with how many recipes were answered.
export async function traitsInBackground(recipes) {
  var todo = (recipes || []).filter(function (r) {
    return r && !inFlight[r.id] && !currentTraits(r, state.recipeTraits);
  });
  if (!todo.length) return 0;
  todo.forEach(function (r) { inFlight[r.id] = true; });
  var answered = 0;
  try {
    for (var i = 0; i < todo.length; i += BATCH) {
      var batch = todo.slice(i, i + BATCH);
      var answers = await Backend.classifyDishes(batch.map(function (r) {
        return { id: r.id, title: r.title || "", ingredients: (r.ingredients || []).slice(0, 60), steps: (r.instructions || "").slice(0, 4000) };
      }), DISH_TRAITS.map(function (t) { return { id: t.id, hint: t.hint }; }));
      var rows = [];
      answers.forEach(function (a) {
        var r = batch.find(function (x) { return x.id === a.id; });
        if (r) rows.push({ recipeId: r.id, traits: a.traits || [], basis: basisOf(r), source: "llm" });
      });
      await Backend.saveRecipeTraits(rows, state.uid);
      answered += rows.length;
    }
  } finally {
    todo.forEach(function (r) { delete inFlight[r.id]; });
  }
  return answered;
}

// An admin's correction: one trait switched on or off.
export function toggleTrait(recipe, trait) {
  var now = currentTraits(recipe, state.recipeTraits) || [];
  var next = now.indexOf(trait) >= 0 ? now.filter(function (t) { return t !== trait; }) : now.concat([trait]);
  var order = DISH_TRAITS.map(function (t) { return t.id; });
  next.sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); });
  return Backend.saveRecipeTraits([{ recipeId: recipe.id, traits: next, basis: basisOf(recipe), source: "manual" }], state.uid);
}
