// "Patterns" page of the account panel (patients only): what went before the
// patient's days getting worse or better — the suspicions from
// lib/patterns.js. Computed here, on the patient's own device, from their
// own check-ins; nobody else can see them.
//
//   m.version   "short" | "medium" | "long" — one version at a time
//   m.openKey   the card whose numbers are shown, or ""
//   m.result    the last analysis, kept while m.resultKey still matches

import { state } from "../state.js";
import { el } from "../lib/dom.js";
import { analyse, describeWindow, groupHits, VERSIONS, WINDOWS } from "../lib/patterns.js";
import { matchesByKey } from "../lib/ingredients.js";
import { loadVocab, vocabIndex } from "../lib/ingredient-sync.js";
import { traitsByRecipe } from "../lib/trait-sync.js";
import { renderModalInPlace } from "./modal.js";

var VERSION_TEXT = {
  short: "Compares each day with the 2 days before. Reacts to single days.",
  medium: "Compares each day with the 3 days before.",
  long: "Compares today and tomorrow with the week before. Looks for changes that last; timings can show up a day earlier."
};

var KIND_LABEL = { group: "Group", combo: "Combination", trait: "Dish", time: "Time of day", weekend: "Weekend", ingredient: "Ingredient" };

var DIRECTIONS = [
  { id: "worse", title: "Went before worse days", empty: "days that got worse" },
  { id: "better", title: "Went before better days", empty: "days that got better" }
];

// Recomputed only when the data behind it changed.
function dataKey() {
  var lastCheckin = 0, lastCooked = 0;
  state.checkins.forEach(function (c) { lastCheckin = Math.max(lastCheckin, c.createdAt || 0); });
  state.cookEvents.forEach(function (c) { lastCooked = Math.max(lastCooked, c.cookedAt || 0, c.createdAt || 0); });
  return [state.checkins.length, lastCheckin, state.cookEvents.length, lastCooked,
    state.ingredientMatches.length, (state.recipeTraits || []).length].join(":");
}

function result(m, index) {
  var key = dataKey();
  if (m.result && m.resultKey === key) return m.result;
  m.result = analyse({
    checkins: state.checkins.filter(function (c) { return c.uid === state.uid; }),
    cookEvents: state.cookEvents,
    index: index,
    matches: matchesByKey(state.ingredientMatches),
    recipeTraits: traitsByRecipe(state.recipes, state.recipeTraits)
  });
  m.resultKey = key;
  return m.result;
}

export function renderPatterns(m) {
  var wrap = el("div", { class: "patterns" });
  var index = vocabIndex();
  if (!index) {
    if (!m.vocabLoading) {
      m.vocabLoading = true;
      loadVocab().catch(function(){ m.error = "Couldn't load the ingredient dictionary — check your connection."; })
        .then(function(){ m.vocabLoading = false; if (state.modal === m) renderModalInPlace(); });
    }
    wrap.appendChild(el("p", { class: "reminder-note", text: m.error || "Looking for patterns…" }));
    return wrap;
  }

  var res = result(m, index);
  var version = m.version || "medium";

  wrap.appendChild(el("div", { class: "pattern-tabs", attrs: { role: "group", "aria-label": "Version" } },
    VERSIONS.map(function (v) {
      var on = v.id === version;
      return el("button", {
        class: "pattern-tab" + (on ? " on" : ""), attrs: { type: "button", "aria-pressed": String(on) }, text: v.label,
        on: { click: function(){ m.version = v.id; m.openKey = ""; renderModalInPlace(); } }
      });
    })));
  wrap.appendChild(el("p", { class: "pattern-version-note", text: VERSION_TEXT[version] }));

  DIRECTIONS.forEach(function (d) {
    var entry = res.results.filter(function (r) { return r.version === version && r.direction === d.id; })[0];
    wrap.appendChild(renderSection(m, d, entry));
  });

  wrap.appendChild(el("p", { class: "pattern-foot" }, [
    el("strong", { text: "A suspicion, not a diagnosis. " }),
    document.createTextNode("To check one, leave it out for 2–3 weeks, then bring it back — ideally with your doctor.")
  ]));
  wrap.appendChild(el("p", { class: "pattern-basis", text:
    "Based on " + res.days + " check-in" + (res.days === 1 ? "" : "s") + " and " + res.meals +
    " meal" + (res.meals === 1 ? "" : "s") + " marked as cooked. Only you can see this." }));
  return wrap;
}

function renderSection(m, d, entry) {
  var sec = el("section", { class: "pattern-section" });
  sec.appendChild(el("h3", { class: "pattern-title", text: d.title }));
  if (!entry || !entry.enough) {
    var have = entry ? entry.cases : 0, need = entry ? entry.casesNeeded : 10;
    var bar = el("div", { class: "pattern-progress", attrs: { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(need), "aria-valuenow": String(Math.min(have, need)) } }, [
      el("span", { style: "width:" + Math.round(Math.min(have, need) / need * 100) + "%" })
    ]);
    sec.appendChild(bar);
    sec.appendChild(el("p", { class: "pattern-note", text: have + " of " + need + " " + d.empty + " so far. " +
      "Patterns show up once there are enough — usually after a few months of daily check-ins." }));
    return sec;
  }
  var cards = groupHits(entry);
  if (!cards.length) {
    sec.appendChild(el("p", { class: "pattern-note", text: "Nothing stands out (from " + entry.cases + " " + d.empty + ")." }));
    return sec;
  }
  var ul = el("ul", { class: "pattern-list" });
  cards.forEach(function (c) { ul.appendChild(renderCard(m, d, c)); });
  sec.appendChild(ul);
  return sec;
}

function renderCard(m, d, c) {
  var key = d.id + "|" + c.feature;
  var open = m.openKey === key;
  var li = el("li", { class: "pattern-card" });
  li.appendChild(el("button", {
    class: "pattern-head", attrs: { type: "button", "aria-expanded": String(open) },
    on: { click: function(){ m.openKey = open ? "" : key; renderModalInPlace(); } }
  }, [
    el("span", { class: "pattern-name", text: c.label }),
    el("span", { class: "pattern-kind", text: KIND_LABEL[c.kind] || c.kind })
  ]));
  c.windows.forEach(function (h) {
    li.appendChild(el("p", { class: "pattern-line", text: describeWindow(h, d.id) }));
  });
  var notes = [];
  if (c.combo) notes.push("Usually eaten together: " + c.combo);
  if (c.otherVersions) notes.push("Also in " + c.otherVersions + " other version" + (c.otherVersions === 1 ? "" : "s"));
  if (notes.length) li.appendChild(el("p", { class: "pattern-meta", text: notes.join(" · ") }));
  if (open) li.appendChild(renderNumbers(c));
  return li;
}

function num(x) {
  return x === null || x === undefined ? "—" : (Math.round(x * 10) / 10).toLocaleString("en", { maximumFractionDigits: 1 });
}

function renderNumbers(c) {
  var box = el("div", { class: "pattern-numbers" });
  c.windows.forEach(function (h) {
    var w = WINDOWS.filter(function (x) { return x.id === h.window; })[0];
    box.appendChild(el("h4", { text: w.label.charAt(0).toUpperCase() + w.label.slice(1) }));
    box.appendChild(el("dl", {}, [
      el("dt", { text: "Before" }), el("dd", { text: h.exposed + " of " + h.cases + " days" }),
      el("dt", { text: "Expected" }), el("dd", { text: h.expected < 0.05 ? "almost none" : "about " + num(h.expected) }),
      el("dt", { text: "Ratio" }), el("dd", { text: (h.ratio === null || h.expected < 0.05 ? "very high" : num(h.ratio) + "×") + " (adjusted " + num(h.shrunk) + "×)" }),
      el("dt", { text: "Likely range" }), el("dd", { text: num(h.lower) + "× – " + num(h.upper) + "×" }),
      el("dt", { text: "Eaten on" }), el("dd", { text: h.eatenDays + " stable days" })
    ]));
  });
  return box;
}
