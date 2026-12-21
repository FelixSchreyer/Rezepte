// Recipe detail panel and the rating form inside it. Ratings are about
// taste; how well the patient tolerated a meal comes from the daily check-in.

import { PHASE_MAP } from "../config.js";
import { state } from "../state.js";
import { el, sinceLabel } from "../lib/dom.js";
import { ratingsFor, ratingSummary, starString, recipePhases, instructionSteps } from "../lib/recipes.js";
import { Backend } from "../backend/index.js";
import { closeModal, openEditRecipe, renderModalInPlace } from "./modal.js";
import { photoPicker } from "./photo-picker.js";
import { peopleStepper, setPeople, shoppingItemFor } from "./shopping.js";
import { DEFAULT_SERVINGS, leftOutLines } from "../lib/shopping.js";
import { fromLocalInput, lastCooked, quickCookTimes, toLocalInput } from "../lib/checkins.js";
import { matchInBackground } from "../lib/ingredient-sync.js";
import { currentTraits, traitsInBackground } from "../lib/trait-sync.js";

// Layout, top to bottom:
//
//   head      phase, title, close · photo · facts (time, serves, rating)
//             · tag chips
//   quick     the two things done while cooking: shopping list, Cooked
//   body      ingredients and steps — side by side on a wide screen; on a
//             phone a sticky "Ingredients | Steps" switch shows one at a time
//             (m.tab), so nobody scrolls between them mid-recipe.
//             Ingredients can be ticked off (m.have), kept while the panel
//             is open.
//   ratings   summary, one card per rating, your own rating form
//   footer    who added it, and the rarely used: photo, edit, delete
var ICON = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'
};

function fact(iconName, text) {
  var i = el("span", { class: "detail-fact-icon", attrs: { "aria-hidden": "true" } });
  i.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICON[iconName] + '</svg>';
  return el("span", { class: "detail-fact" }, [ i, document.createTextNode(text) ]);
}

export function renderDetail(m) {
  var r = state.recipes.find(function(x){ return x.id === m.recipeId; });
  var wrap = el("div", { class: "detail" });
  if (!r) {
    wrap.appendChild(el("div", { class: "panel-head" }, [
      el("h2", { text: "Recipe removed" }),
      el("button", { class: "close-x", text: "✕", on: { click: closeModal } })
    ]));
    return wrap;
  }
  var servings = r.servings || DEFAULT_SERVINGS;
  var summary = ratingSummary(r.id);
  var rs = ratingsFor(r.id).sort(function(a,b){ return (b.createdAt||0) - (a.createdAt||0); });

  // --- head
  // Only the earliest phase: every later one is implied.
  var earliest = PHASE_MAP[recipePhases(r)[0]];
  var dots = el("div", { class: "detail-phase-dots" });
  if (earliest) dots.appendChild(el("span", { style: "background:" + earliest.color, text: earliest.label, attrs: { title: "Suitable from this phase on" } }));
  wrap.appendChild(el("div", { class: "panel-head" }, [
    el("div", { class: "detail-titleblock" }, [ dots, el("h2", { text: r.title }) ]),
    el("button", { class: "close-x", attrs: { "aria-label": "Close" }, text: "✕", on: { click: closeModal } })
  ]));

  var hero = renderDetailHero(m, r);
  if (hero) wrap.appendChild(hero);

  wrap.appendChild(el("div", { class: "detail-facts" }, [
    r.prepMinutes ? fact("clock", r.prepMinutes + " min") : null,
    fact("people", "Serves " + servings),
    summary ? fact("star", summary.avg.toFixed(1) + " (" + summary.count + ")") : null
  ]));
  if ((r.tags||[]).length) {
    wrap.appendChild(el("div", { class: "detail-tags" },
      r.tags.map(function(t){ return el("span", { class: "detail-tag", text: t }); })));
  }

  // --- quick actions
  wrap.appendChild(el("div", { class: "detail-quick" }, [
    renderShoppingControl(m, r, servings),
    renderCookControl(m, r)
  ]));

  // --- ingredients + steps
  wrap.appendChild(renderRecipeBody(m, r));

  // --- ratings
  var ratingSection = el("section", { class: "detail-ratings" }, [
    el("div", { class: "detail-h-row" }, [
      el("h3", { class: "detail-h", text: "Ratings" }),
      summary ? el("span", { class: "detail-h-aside" }, [
        el("span", { class: "stars", text: starString(summary.avg) }),
        document.createTextNode(" " + summary.avg.toFixed(1) + " · " + summary.count + " rating" + (summary.count > 1 ? "s" : ""))
      ]) : null
    ])
  ]);
  if (!rs.length) ratingSection.appendChild(el("p", { class: "detail-empty", text: "No ratings yet." }));
  if (rs.length) {
    ratingSection.appendChild(el("div", { class: "rating-list" }, rs.map(function(rt){
      return el("div", { class: "rating-item" }, [
        el("div", { class: "rhead" }, [
          el("span", { class: "who", text: rt.name }),
          el("span", { class: "stars", text: starString(rt.stars) })
        ]),
        rt.comment ? el("div", { class: "comment", text: rt.comment }) : null
      ]);
    })));
  }
  ratingSection.appendChild(renderRatingForm(m, r));
  wrap.appendChild(ratingSection);

  // --- footer
  wrap.appendChild(renderRecipeFooter(m, r, rs.length));
  return wrap;
}

function renderRecipeBody(m, r) {
  var steps = instructionSteps(r.instructions);
  var ings = r.ingredients || [];
  m.have = m.have || {};
  var tab = m.tab === "steps" && steps.length ? "steps" : "ingredients";

  var list = el("ul", { class: "ingredient-list" });
  ings.forEach(function(line, i){
    var box = el("input", { attrs: { type: "checkbox" } });
    box.checked = !!m.have[i];
    box.addEventListener("change", function(){ m.have[i] = box.checked; renderModalInPlace(); });
    var item = el("li", {}, [ el("label", { class: "ingredient" }, [ box, el("span", { text: line }) ]) ]);
    if (box.checked) item.classList.add("done");
    list.appendChild(item);
  });
  var ingPane = el("section", { class: "detail-pane pane-ingredients" }, [
    el("h3", { class: "detail-h", text: "Ingredients" }),
    ings.length ? list : el("p", { class: "detail-empty", text: "No ingredients listed." })
  ]);

  var body = el("div", { class: "detail-body" + (steps.length ? "" : " no-steps") });
  body.dataset.tab = tab;

  function tabBtn(id, label) {
    return el("button", {
      class: "detail-tab", attrs: { type: "button", role: "tab", "aria-selected": String(tab === id) },
      text: label,
      on: { click: function(){ if (tab !== id) { m.tab = id; renderModalInPlace(); } } }
    });
  }
  if (steps.length) {
    body.appendChild(el("div", { class: "detail-tabs", attrs: { role: "tablist" } }, [
      tabBtn("ingredients", "Ingredients (" + ings.length + ")"),
      tabBtn("steps", "Steps (" + steps.length + ")")
    ]));
  }
  body.appendChild(ingPane);

  if (steps.length) {
    var stepsEl = steps.length > 1
      ? el("ol", { class: "step-list" }, steps.map(function(s){ return el("li", { text: s }); }))
      : el("p", { class: "instructions", text: steps[0] });
    body.appendChild(el("section", { class: "detail-pane pane-steps" }, [
      el("h3", { class: "detail-h", text: "Steps" }),
      stepsEl
    ]));
  }
  return body;
}

// Last, set apart by a rule: who added it, and the rarely used actions —
// photo for every member, editing for every member, deleting for those
// allowed to.
function renderRecipeFooter(m, r, ratingCount) {
  var box = el("div", { class: "detail-footer" });
  box.appendChild(el("p", { class: "meta-line", text: "Added by " + (r.addedByName || "someone") }));
  var buttons = el("div", { class: "detail-footer-actions" }, [
    renderPhotoPick(m, r),
    el("button", { class: "btn btn-sm", attrs: { type: "button" }, text: "Edit recipe", on: { click: function(){ openEditRecipe(r.id); } } })
  ]);
  if (canDelete(r)) buttons.appendChild(renderDeleteControl(m, r, ratingCount));
  box.appendChild(buttons);
  if (m.photoError) box.appendChild(el("div", { class: "form-error", text: m.photoError }));
  if (m.deleteError) box.appendChild(el("div", { class: "form-error", text: m.deleteError }));
  return box;
}

// Whoever added a recipe, or an admin — the same rule db/schema.sql enforces.
export function canDelete(r) {
  var me = state.myProfile;
  return !!me && (r.addedBy === state.uid || !!me.isAdmin);
}

// Deleting is for everyone and takes the ratings with it, so it takes two
// taps, and the second one says what will be lost.
function renderDeleteControl(m, r, ratingCount) {
  var confirmText = "Tap again to delete for everyone" +
    (ratingCount ? " — its " + ratingCount + " rating" + (ratingCount > 1 ? "s" : "") + " will be lost too" : "");
  return el("button", {
    class: "btn btn-ghost btn-sm detail-delete-btn" + (m.confirmDelete ? " confirming" : ""),
    attrs: m.deleting ? { type: "button", disabled: "" } : { type: "button" },
    text: m.deleting ? "Deleting…" : (m.confirmDelete ? confirmText : "Delete recipe"),
    on: { click: function(){ if (!m.deleting) deleteRecipe(m, r); } }
  });
}

function deleteRecipe(m, r) {
  if (!m.confirmDelete) { m.confirmDelete = true; m.deleteError = ""; renderModalInPlace(); return; }
  m.confirmDelete = false;
  m.deleting = true;
  renderModalInPlace();
  Backend.deleteRecipe(r.id).then(function(){
    closeModal();
  }).catch(function(){
    m.deleting = false;
    m.deleteError = "Couldn't delete — check your connection and try again.";
    renderModalInPlace();
  });
}

// "Add to shopping list", or — once it's on — for how many people, and a
// way to take it off again. The list is the family's, shared live.
// Ingredients ticked off in the recipe at the moment of adding count as
// "have that already" and stay off the list (stored with the entry; the
// ticks themselves are forgotten when the recipe closes).
function tickedLines(m, r) {
  var have = m.have || {};
  return (r.ingredients || []).filter(function(_, i){ return have[i]; });
}

function renderShoppingControl(m, r, servings) {
  var item = shoppingItemFor(r.id);
  function fail() { m.shopError = "Couldn't update the shopping list — check your connection."; renderModalInPlace(); }
  var box = el("div", { class: "detail-shop" });
  if (!item) {
    var ticked = tickedLines(m, r);
    box.appendChild(el("button", {
      class: "btn", attrs: { type: "button" },
      text: "+ Add to shopping list" + (ticked.length ? " (without " + ticked.length + ")" : ""),
      on: { click: function(){
        m.shopError = "";
        setPeople(r.id, servings, tickedLines(m, r)).catch(fail);
      } }
    }));
  } else {
    box.appendChild(el("span", { class: "detail-shop-label", text: "On the shopping list for" }));
    box.appendChild(peopleStepper(item.people || servings, function(n){ setPeople(r.id, n).catch(fail); }));
    box.appendChild(el("button", { class: "btn btn-ghost btn-sm", attrs: { type: "button" }, text: "Remove", on: { click: function(){
      Backend.removeFromShopping(r.id).catch(fail);
    } } }));
    var without = leftOutLines(item, r);
    if (without.length) box.appendChild(el("div", { class: "detail-shop-without", text: "Without " + without.join(", ") }));
  }
  if (m.shopError) box.appendChild(el("div", { class: "form-error", style: "margin:6px 0 0; flex-basis:100%;", text: m.shopError }));
  return box;
}

// "Cooked", for everyone: it counts as eaten by the patient. A tap logs it
// for now, then says so with "Change time" and "Undo"; holding the button
// goes straight to picking a time (yesterday's leftovers, a late entry).
// The event keeps the ingredient lines as they are now, and their matching
// to the ingredient dictionary starts in the background.
//
//   m.cookNote    { id, at }       the event just logged, while its note shows
//   m.cookPicker  { id, value }    picking a time; id = the event to move, or
//                                  null to log a new one
var COOK_NOTE_MS = 8000;

function renderCookControl(m, r) {
  var box = el("div", { class: "detail-cook" });
  var btn = el("button", { class: "btn cook-btn", attrs: { type: "button", "data-tour": "cooked", title: "Tap when it's cooked · hold to pick a time" }, text: "✓ Cooked" });
  if (m.cookBusy) btn.setAttribute("disabled", "");
  attachLongPress(btn, function(){ logCooked(m, r, Date.now()); }, function(){ openCookPicker(m, null, Date.now()); });
  box.appendChild(btn);

  var note = m.cookNote;
  if (note && !m.cookPicker) {
    box.appendChild(el("span", { class: "detail-cook-note" }, [
      document.createTextNode("Cooked · " + sinceLabel(note.at) + " — "),
      el("button", { class: "link-btn", attrs: { type: "button" }, text: "Change time", on: { click: function(){ openCookPicker(m, note.id, note.at); } } }),
      document.createTextNode(" · "),
      el("button", { class: "link-btn", attrs: { type: "button" }, text: "Undo", on: { click: function(){ undoCooked(m, note); } } })
    ]));
  } else if (!m.cookPicker) {
    var last = lastCooked(r.id);
    box.appendChild(el("span", { class: "detail-cook-last", text: last
      ? "Last cooked " + sinceLabel(last.cookedAt)
      : "Hold to pick a time" }));
  }
  if (m.cookPicker) box.appendChild(renderCookPicker(m, r));
  if (m.cookError) box.appendChild(el("div", { class: "form-error", style: "margin:6px 0 0; flex-basis:100%;", text: m.cookError }));
  return box;
}

function renderCookPicker(m, r) {
  var picker = m.cookPicker;
  var box = el("div", { class: "cook-picker" }, [ el("div", { class: "cook-picker-q", text: "When was it cooked?" }) ]);
  var chips = el("div", { class: "cook-picker-chips" });
  quickCookTimes(Date.now()).forEach(function(q){
    chips.appendChild(el("button", { class: "btn btn-sm", attrs: { type: "button" }, text: q.label, on: { click: function(){ saveCookTime(m, r, q.at); } } }));
  });
  box.appendChild(chips);

  var input = el("input", { attrs: { type: "datetime-local", max: toLocalInput(Date.now()), "aria-label": "Date and time cooked" } });
  input.value = picker.value;
  input.addEventListener("input", function(e){ picker.value = e.target.value; });
  box.appendChild(el("div", { class: "cook-picker-row" }, [
    input,
    el("button", { class: "btn btn-primary btn-sm", attrs: { type: "button" }, text: "Save", on: { click: function(){
      var at = fromLocalInput(picker.value);
      if (at === null) { m.cookError = "Pick a date and time."; renderModalInPlace(); return; }
      saveCookTime(m, r, at);
    } } }),
    el("button", { class: "btn btn-ghost btn-sm", attrs: { type: "button" }, text: "Cancel", on: { click: function(){
      m.cookPicker = null; m.cookError = ""; renderModalInPlace();
    } } })
  ]));
  return box;
}

function openCookPicker(m, id, at) {
  m.cookPicker = { id: id, value: toLocalInput(at) };
  m.cookError = "";
  renderModalInPlace();
}

function cookFailed(m) {
  m.cookBusy = false;
  m.cookError = "Couldn't save — check your connection and try again.";
  if (state.modal === m) renderModalInPlace();
}

// The note goes away by itself after a while, unless it was replaced.
function showCookNote(m, note) {
  m.cookBusy = false;
  m.cookPicker = null;
  m.cookNote = note;
  if (state.modal === m) renderModalInPlace();
  setTimeout(function(){
    if (m.cookNote !== note || m.cookPicker) return;
    m.cookNote = null;
    if (state.modal === m) renderModalInPlace();
  }, COOK_NOTE_MS);
}

function logCooked(m, r, at) {
  if (m.cookBusy) return;
  m.cookBusy = true;
  m.cookError = "";
  renderModalInPlace();
  var lines = (r.ingredients || []).slice();
  // Snapshot of the dish traits too; null while not estimated yet (the
  // analysis then uses the recipe's traits once they exist).
  var traits = currentTraits(r, state.recipeTraits);
  Backend.addCookEvent(r.id, state.uid, at, lines, traits).then(function(id){
    showCookNote(m, { id: id, at: at });
    matchInBackground(lines).catch(function(){ /* stays unmatched; see the Ingredients page */ });
    if (!traits) traitsInBackground([r]).catch(function(){ /* estimated later; see the Ingredients page */ });
  }).catch(function(){ cookFailed(m); });
}

function saveCookTime(m, r, at) {
  if (at > Date.now() + 60000) { m.cookError = "That's still in the future."; renderModalInPlace(); return; }
  var id = m.cookPicker && m.cookPicker.id;
  if (!id) { m.cookPicker = null; logCooked(m, r, at); return; }
  m.cookBusy = true;
  m.cookError = "";
  renderModalInPlace();
  Backend.moveCookEvent(id, at).then(function(){
    showCookNote(m, { id: id, at: at });
  }).catch(function(){ cookFailed(m); });
}

function undoCooked(m, note) {
  m.cookNote = null;
  renderModalInPlace();
  Backend.deleteCookEvent(note.id).catch(function(){
    m.cookNote = note;
    cookFailed(m);
  });
}

// Tap or hold. Holding shows a bar filling along the button (CSS
// .pressing) and fires after HOLD_MS; moving the finger past SLOP is a
// scroll and cancels. iOS's own long-press reactions (text selection, the
// callout) are switched off in CSS and through contextmenu. A keyboard
// "click" is always a tap.
//
// The click that follows a hold must not count as a tap. It may land on a
// fresh button — the hold re-renders the panel, and iOS sends the click to
// whatever is under the finger on release — so the "just held" mark lives
// here, outside any one button, and the next press clears it.
var HOLD_MS = 500;
var SLOP = 10;
var heldAt = 0;

function attachLongPress(node, onTap, onHold) {
  var timer = null, x = 0, y = 0;
  function cancel() {
    clearTimeout(timer);
    timer = null;
    node.classList.remove("pressing");
  }
  node.addEventListener("pointerdown", function(e){
    if (e.button !== 0 || node.disabled) return;
    heldAt = 0;
    x = e.clientX; y = e.clientY;
    node.classList.add("pressing");
    timer = setTimeout(function(){
      timer = null;
      heldAt = Date.now();
      node.classList.remove("pressing");
      if (navigator.vibrate) navigator.vibrate(10);
      onHold();
    }, HOLD_MS);
  });
  node.addEventListener("pointermove", function(e){
    if (timer && (Math.abs(e.clientX - x) > SLOP || Math.abs(e.clientY - y) > SLOP)) cancel();
  });
  node.addEventListener("pointerup", function(){ if (timer) cancel(); });
  node.addEventListener("pointercancel", cancel);
  node.addEventListener("pointerleave", cancel);
  node.addEventListener("contextmenu", function(e){ e.preventDefault(); });
  node.addEventListener("click", function(){
    if (heldAt && Date.now() - heldAt < 5000) { heldAt = 0; return; }
    onTap();
  });
}

// The photo under the title, when there is one (or one is on its way).
function renderDetailHero(m, r) {
  var url = r.photoPath && state.photoUrls[r.photoPath];
  if (url) return el("div", { class: "detail-photo" }, [ el("img", { attrs: { src: url, alt: "" } }) ]);
  if (r.photoPath) return el("div", { class: "detail-photo" }, [ el("div", { class: "photo-loading", text: "Loading photo…" }) ]);
  return null;
}

// Any approved member can add a photo to a recipe, or replace it. The rest
// of the recipe is changed through "Edit" (see db/schema.sql). Lives in the
// footer; errors show there too (renderRecipeFooter).
function renderPhotoPick(m, r) {
  if (m.photoBusy) return el("span", { class: "photo-status", text: "Uploading…" });
  return photoPicker(r.photoPath ? "Change photo" : "Add a photo", function(blob){
      m.photoBusy = true;
      m.photoError = "";
      renderModalInPlace();
      Backend.uploadPhoto(state.uid, blob).then(function(path){
        return Backend.setRecipePhoto(r.id, path);
      }).then(function(){
        m.photoBusy = false;
        renderModalInPlace();
      }).catch(function(){
        m.photoBusy = false;
        m.photoError = "Couldn't upload the photo — check your connection and try again.";
        renderModalInPlace();
      });
  }, function(msg){ m.photoError = msg; renderModalInPlace(); });
}

export function renderRatingForm(m, r) {
  var existing = state.ratings.find(function(rt){ return rt.recipeId === r.id && rt.uid === state.uid; });
  if (m.ratingStars === 0 && existing) { m.ratingStars = existing.stars; m.ratingComment = existing.comment || ""; }

  var section = el("div", { class: "rating-form" }, [ el("h4", { text: existing ? "Update your rating" : "Rate this recipe" }) ]);

  var picker = el("div", { class: "star-picker", attrs: { role: "radiogroup", "aria-label": "Star rating" } });
  for (var i = 1; i <= 5; i++) {
    (function(val){
      var b = el("button", { attrs: { type: "button", "aria-label": val + " stars" }, text: "★" });
      b.dataset.on = String(val <= m.ratingStars);
      b.addEventListener("click", function(){ m.ratingStars = val; renderModalInPlace(); });
      picker.appendChild(b);
    })(i);
  }
  section.appendChild(picker);


  var commentArea = el("textarea", { attrs: { placeholder: "Anything worth noting? (optional)" }, style: "margin-top:10px;" });
  commentArea.value = m.ratingComment;
  commentArea.addEventListener("input", function(e){ m.ratingComment = e.target.value; });
  section.appendChild(commentArea);

  if (m.ratingError) section.appendChild(el("div", { class: "form-error", text: m.ratingError }));

  section.appendChild(el("button", {
    class: "btn btn-primary btn-block", style: "margin-top:12px;",
    attrs: { type: "button" }, text: existing ? "Update rating" : "Save rating",
    on: { click: function(){ submitRating(m, r); } }
  }));
  return section;
}

export function submitRating(m, r) {
  if (!m.ratingStars) { m.ratingError = "Pick a star rating."; renderModalInPlace(); return; }
  m.ratingError = "";
  var data = {
    recipeId: r.id,
    uid: state.uid,
    name: state.myProfile.name,
    stars: m.ratingStars,
    comment: m.ratingComment.trim(),
    createdAt: Date.now()
  };
  Backend.upsertRating(r.id, state.uid, data).then(function(){
    renderModalInPlace();
  }).catch(function(){
    m.ratingError = "Couldn't save — check your connection and try again.";
    renderModalInPlace();
  });
}
