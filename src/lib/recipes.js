// Derived views over `state` — filtering, tag collection and rating maths.
// Pure read-only helpers: nothing here mutates state or touches the DOM.

import { BASE_TAGS, PHASES } from "../config.js";
import { state } from "../state.js";

// Instructions are stored as one text, a step per paragraph (joinSteps).
// Reading them back: split on blank lines; a text without blank lines but
// with several lines (e.g. an older AI answer, "1. …\n2. …") is split on
// those. A leading "1.", "2)", "Step 3:" or bullet is dropped — the detail
// view numbers the steps itself. A single paragraph stays one step. The
// prefix must be followed by a space, so "1.5 l water" or "2-3 minutes"
// keep their numbers.
var STEP_PREFIX = /^\s*(?:step\s*\d+\s*[.):]?|\d+\s*[.)]|[-•*])\s+/i;

export function instructionSteps(text) {
  var t = (text || "").trim();
  if (!t) return [];
  var parts = t.split(/\n\s*\n/);
  if (parts.length === 1) parts = t.split(/\n/);
  return parts.map(function(s){ return s.trim().replace(STEP_PREFIX, "").trim(); }).filter(Boolean);
}

export function joinSteps(steps) {
  return (steps || []).map(function(s){ return (s || "").trim(); }).filter(Boolean).join("\n\n");
}

// Phases are ordered strictest → most relaxed, so a recipe that works in one
// phase also works in every later one. A recipe's effective phases are its
// earliest stored phase and everything after it — this also covers older
// recipes saved before that rule, which may list only some later phases.
function phaseIndex(id) {
  for (var i = 0; i < PHASES.length; i++) if (PHASES[i].id === id) return i;
  return -1;
}

export function recipePhases(r) {
  var earliest = PHASES.length;
  (r.phases || []).forEach(function(pid){
    var i = phaseIndex(pid);
    if (i !== -1 && i < earliest) earliest = i;
  });
  return PHASES.slice(earliest).map(function(p){ return p.id; });
}

export function suitsPhase(r, phaseId) {
  return recipePhases(r).indexOf(phaseId) !== -1;
}

export function allTags() {
  var set = {};
  BASE_TAGS.forEach(function(t){ set[t] = true; });
  state.recipes.forEach(function(r){ (r.tags||[]).forEach(function(t){ set[t] = true; }); });
  return Object.keys(set);
}

export function ratingsFor(recipeId) {
  return state.ratings.filter(function(r){ return r.recipeId === recipeId; });
}

export function ratingSummary(recipeId) {
  var rs = ratingsFor(recipeId);
  if (!rs.length) return null;
  var sum = 0;
  rs.forEach(function(r){ sum += (r.stars||0); });
  return { avg: sum / rs.length, count: rs.length };
}

// Recipes waiting for the signed-in patient's rating — what the header bell
// counts. Only recipes added by someone else since the patient joined count:
// the recipe box that existed before they arrived is not "new", and they do
// not need telling about a recipe they added themselves. Non-patients never
// have pending ratings. Newest first.
export function pendingRatings() {
  var me = state.myProfile;
  if (!me || me.role !== "patient") return [];
  var since = me.joinedAt || 0;
  var rated = {};
  state.ratings.forEach(function(r){ if (r.uid === state.uid) rated[r.recipeId] = true; });
  return state.recipes.filter(function(r){
    return !rated[r.id] && r.addedBy !== state.uid && (r.createdAt||0) >= since;
  }).sort(function(a,b){ return (b.createdAt||0) - (a.createdAt||0); });
}

export function filteredRecipes() {
  var tagFilters = Object.keys(state.activeTags).filter(function(t){ return state.activeTags[t]; });
  var q = state.search.trim().toLowerCase();
  return state.recipes.filter(function(r){
    if (state.activePhase && !suitsPhase(r, state.activePhase)) return false;
    for (var i = 0; i < tagFilters.length; i++) {
      if ((r.tags||[]).indexOf(tagFilters[i]) === -1) return false;
    }
    if (q) {
      var hay = (r.title || "").toLowerCase() + " " + (r.ingredients||[]).join(" ").toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  }).sort(function(a,b){ return (b.createdAt||0) - (a.createdAt||0); });
}

export function starString(avg) {
  var full = Math.round(avg);
  var s = "";
  for (var i = 0; i < 5; i++) s += (i < full ? "★" : "☆");
  return s;
}
