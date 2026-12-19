// The patient status line, and the filter bar below it: search field,
// phase dropdown and tag dropdown — everything that narrows down which
// recipes the grid shows.

import { PHASES, PHASE_MAP } from "../config.js";
import { state } from "../state.js";
import { el, sinceLabel } from "../lib/dom.js";
import { allTags, suitsPhase } from "../lib/recipes.js";
import { effectivePhase, phaseStatus } from "../lib/members.js";
import { Backend } from "../backend/index.js";
import { render, renderGridInPlace } from "./app.js";

// A pick of one's own: it holds until a patient sets a newer status (see
// effectivePhase() in lib/members.js), so it is saved with when it was made.
export function setActivePhase(id) {
  state.activePhase = id || null;
  state.phaseChoice = { phase: state.activePhase, at: Date.now() };
  if (state.uid) {
    Backend.saveFilterState(state.uid, { lastPhase: state.activePhase, lastPhaseAt: state.phaseChoice.at }).catch(function(){});
  }
  render();
}

var statusError = "";   // shown on the "Current phase" page (renderPhasePicker)

// A patient's current phase ("how I'm doing"): shared with everyone, and it
// moves every filter onto that phase, the patient's own included. Set in the
// account panel. Shown at once; put back if the save fails.
export function setPhaseStatus(id) {
  var me = state.myProfile;
  var before = { phase: me.currentPhase || null, at: me.currentPhaseAt || 0 };
  function apply(phase, at) {
    me.currentPhase = phase;
    me.currentPhaseAt = at;
    if (state.members[state.uid]) {
      state.members[state.uid].currentPhase = phase;
      state.members[state.uid].currentPhaseAt = at;
    }
    state.activePhase = effectivePhase();
  }
  var at = Date.now();
  statusError = "";
  apply(id, at);
  render();
  Backend.setPhaseStatus(state.uid, id, at).catch(function(){
    apply(before.phase, before.at);
    statusError = "Couldn't share your status — check your connection and try again.";
    render();
  });
}

// Above the filter bar, only while the phase filter has moved away from the
// current patient status: that status, and a way back to it. The status
// itself is set in the account panel ("Current phase").
export function renderPhaseStatus() {
  var status = phaseStatus();
  if (!status || state.activePhase === status.phase) return null;

  var mine = status.member.id === state.uid;
  var who = mine ? "Your phase" : status.member.name.split(" ")[0];
  return el("div", { class: "phase-status" }, [
    el("div", { class: "phase-status-row phase-status-hint" }, [
      el("span", { class: "phase-status-dot", style: "background:" + PHASE_MAP[status.phase].color }),
      el("span", { text: who + ": " + PHASE_MAP[status.phase].short + " · since " + sinceLabel(status.at) }),
      el("button", { class: "btn btn-ghost btn-sm", attrs: { type: "button" }, text: "Show", on: { click: function(){ setActivePhase(status.phase); } } })
    ])
  ]);
}

// Account panel page: the patient picks their current phase from the list.
export function renderPhasePicker() {
  var me = state.myProfile;
  var wrap = el("div");
  wrap.appendChild(el("p", { class: "phase-picker-help", text:
    "Shared with the family. Everyone's phase filter moves to it, so the recipes that suit you now come first." }));

  wrap.appendChild(el("ul", { class: "settings-group", attrs: { role: "radiogroup", "aria-label": "Current phase" } },
    PHASES.map(function(p){
      var on = me.currentPhase === p.id;
      return el("li", {}, [
        el("button", {
          class: "settings-row", attrs: { type: "button", role: "radio", "aria-checked": String(on) },
          on: { click: function(){ if (!on) setPhaseStatus(p.id); } }
        }, [
          el("span", { class: "phase-picker-dot", style: "background:" + p.color, attrs: { "aria-hidden": "true" } }),
          el("span", { class: "settings-label", text: p.label }),
          on ? el("span", { class: "phase-picker-check", attrs: { "aria-hidden": "true" }, text: "✓" }) : null
        ])
      ]);
    })
  ));

  if (me.currentPhase) {
    wrap.appendChild(el("p", { class: "phase-picker-since", text: "Since " + sinceLabel(me.currentPhaseAt) }));
  }
  if (statusError) wrap.appendChild(el("div", { class: "form-error", text: statusError }));
  return wrap;
}

export function renderPhaseDropdown() {
  var current = state.activePhase ? PHASE_MAP[state.activePhase] : null;
  var dropdown = el("div", { class: "phase-dropdown", attrs: { "data-tour": "phase" } });
  dropdown.appendChild(el("span", { class: "phase-dropdown-dot", style: "background:" + (current ? current.color : "var(--ink-faint)") }));

  var select = el("select", { attrs: { "aria-label": "Filter by phase" } });
  var allCount = state.recipes.length;
  select.appendChild(el("option", { text: "All phases (" + allCount + ")", attrs: { value: "" } }));
  PHASES.forEach(function(p){
    var count = state.recipes.filter(function(r){ return suitsPhase(r, p.id); }).length;
    select.appendChild(el("option", { text: p.label + " (" + count + ")", attrs: { value: p.id } }));
  });
  select.value = state.activePhase || "";
  select.addEventListener("change", function(e){ setActivePhase(e.target.value); });
  dropdown.appendChild(select);
  return dropdown;
}

function activeTagList() {
  return Object.keys(state.activeTags).filter(function(t){ return state.activeTags[t]; });
}

function tagSummary(active) {
  if (!active.length) return "All tags";
  if (active.length === 1) return active[0];
  return active[0] + " + " + (active.length - 1) + " more";
}

// Tag filter as a dropdown with a checklist, styled like the phase dropdown.
// Whether it is open lives in `state.tagMenuOpen`, so it survives the full
// re-render every tick of a checkbox triggers.
export function renderTagFilter() {
  var active = activeTagList();
  var open = !!state.tagMenuOpen;

  var toggle = el("button", {
    class: "phase-dropdown tag-dropdown",
    attrs: { type: "button", "aria-haspopup": "true", "aria-expanded": String(open), "aria-label": "Filter by tag" },
    on: { click: function(){ state.tagMenuOpen = !open; render(); } }
  }, [
    el("span", { class: "tag-dropdown-count", text: active.length ? String(active.length) : "" }),
    el("span", { class: "tag-dropdown-label", text: tagSummary(active) })
  ]);
  toggle.dataset.active = String(active.length > 0);

  var wrap = el("div", { class: "tag-filter" }, [toggle]);

  if (open) {
    var list = el("div", { class: "tag-menu", attrs: { role: "group", "aria-label": "Tags" } });
    allTags().forEach(function(tag){
      var box = el("input", { attrs: { type: "checkbox" } });
      box.checked = !!state.activeTags[tag];
      box.addEventListener("change", function(){
        state.activeTags[tag] = box.checked;
        render();
      });
      list.appendChild(el("label", { class: "tag-option" }, [ box, document.createTextNode(tag) ]));
    });
    list.appendChild(el("div", { class: "tag-menu-actions" }, [
      el("button", { class: "btn btn-ghost btn-sm", attrs: { type: "button" }, text: "Clear", on: { click: function(){
        state.activeTags = {};
        render();
      } } }),
      el("button", { class: "btn btn-primary btn-sm", attrs: { type: "button" }, text: "Done", on: { click: function(){
        state.tagMenuOpen = false;
        render();
      } } })
    ]));
    wrap.appendChild(list);
  }
  return wrap;
}

// Close the tag menu on a click anywhere outside it, or on Escape.
// composedPath() rather than target.closest(): a checkbox click re-renders
// before this runs, so the target is already detached from the page.
document.addEventListener("click", function(e){
  if (!state.tagMenuOpen) return;
  var inside = e.composedPath().some(function(n){ return n.classList && n.classList.contains("tag-filter"); });
  if (!inside) { state.tagMenuOpen = false; render(); }
});
document.addEventListener("keydown", function(e){
  if (e.key === "Escape" && state.tagMenuOpen) { state.tagMenuOpen = false; render(); }
});

export function renderSearch() {
  var wrap = el("div", { class: "search-wrap", attrs: { "data-tour": "search" } });
  var input = el("input", { attrs: { type: "text", placeholder: "Search recipes or ingredients…", value: state.search, "aria-label": "Search recipes" } });
  input.value = state.search;
  input.addEventListener("input", function(e){
    state.search = e.target.value;
    renderGridInPlace();
  });
  wrap.appendChild(input);
  return wrap;
}

// Search, phase and tags in one bar: a single row on wide screens; on a
// phone the search takes the first line and the two dropdowns share the
// second. No visible labels — "All phases" / "All tags" say what they are,
// and each control carries an aria-label.
export function renderFilterBar() {
  return el("div", { class: "filter-bar" }, [
    renderSearch(),
    renderPhaseDropdown(),
    renderTagFilter()
  ]);
}
