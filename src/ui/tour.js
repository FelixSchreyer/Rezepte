// The guided tour for a new patient: a dimmed page with one element cut out
// (the "spotlight") and a speech bubble that explains it. It starts once, on
// the first app load after an admin approved the patient (see boot.js), can
// be skipped at any step, and can be replayed from the account panel.
//
// The tour is part of `state` (state.tour = { step }) and drawn at the end of
// every render() pass (see app.js), so a live update that rebuilds the page
// underneath it doesn't lose it. After each draw the spotlight and bubble are
// measured against their target and placed; for a few frames afterwards too,
// because a panel that just opened is still sliding in.
//
// Whether the tour has been seen is kept on the members row (tour_done_at),
// so it doesn't come back on another device. localStorage is the fallback
// for a database that doesn't have that column yet.

import { root, state } from "../state.js";
import { el } from "../lib/dom.js";
import { isPatient } from "../lib/checkins.js";
import { filteredRecipes } from "../lib/recipes.js";
import { isIos, isStandalone } from "../lib/push.js";
import { Backend } from "../backend/index.js";
import { render } from "./app.js";
import { openAccount } from "./modal.js";

// target: a CSS selector for the element to point at; null = a centred
//         bubble with no spotlight. A target that isn't on the page (no
//         recipes yet, say) also falls back to the centred bubble.
// recipe: true = the step needs a recipe open (the first one in the list).
// finish: true = the last step, which offers to set up the daily reminder.
// skip:   a function; true = leave the step out (see tourSteps()).
// text:   a string, or a function for text that depends on the device.
// image:  the picture that "says" the step (path from the site root);
//         SPEAKER when left out.
export var STEPS = [
  // 1) The basic idea
  { target: null, title: "Hello Bug!",
    text: "This is our own app - Bug&Bear! It is mainly a shared recipe box, built specifically around us. We can save receipes, tag them by different characteristics and make sure we have good food no matter what. Also, after cooking, you can tell Bug&Bear once a day how you feel, and over time the app may guide us towards which foods (don't) agree with you." },

  // 2) Filters & recipes
  { target: '[data-tour="phase"]', image: "images/tour/bear-phase.png", title: "Your current phase",
    text: "Set how you're doing right now in your account under Current phase, and my recipe list switches to what suits you. Here you can also look at the recipes for any other phase." },
  { target: '[data-tour="search"]', image: "images/tour/bear-search.png", title: "Narrow it down",
    text: "Search by name or ingredient, or pick tags to find something specific." },
  { target: '[data-tour="add-recipe"]', title: "Add your own",
    text: "Found something that you like? Add it here so the whole family has it." },
  { target: '[data-tour="recipe-card"]', title: "Recipes",
    text: "The coloured mark shows from which phase on a recipe is suitable. Tap one to see its ingredients and steps." },

  // 3) Feedback & ingredient tracking
  { target: '[data-tour="cooked"]', recipe: true, image: "images/tour/bear-cooked.png", title: "Tap when you've eaten it",
    text: "This logs the meal together with its ingredients. Ate it earlier? Hold the button to pick a time." },
  { target: '[data-tour="account"]', image: "images/tour/bear-question.png", title: "One question a day",
    text: "Once per day Bug&Bear asks: How are you today? Good, so-so or bad — one tap. A dot on your avatar reminds you." },
  { target: null, image: "images/tour/bear-important.png", title: "Why this matters",
    text: "By tracing ingredient intake and your wellbeing, patterns emerge. This way we can identify which ingredients you tolerate well, and which ones to be careful with." },
  { target: '[data-tour="account"]', image: "images/tour/bear-rate.png", title: "Rate the taste",
    text: "Separately, rate how much you liked a recipe. New ones show up in your account under Recipes to rate." },

  // 4) Shopping list
  { target: '[data-tour="shopping"]', image: "images/tour/bear-shopping.png", title: "Plan & shop",
    text: "Add recipes to the shopping list, set how many people are eating, and the ingredients are added up for you — ready to send to our shopping list!" },

  // 5) The app on the Home Screen — left out when it already runs from there.
  { target: null, skip: isStandalone, image: "images/tour/bear-home.png", title: "Keep it on your Home Screen",
    text: installText },

  { target: null, finish: true, title: "You're all set, Bug!",
    text: "One last thing: choose when you'd like the daily question and turn on notifications, so you don't miss it. You can replay this tour anytime from your account." }
];

// How to add the app to the Home Screen, for the device in hand. On iPhone
// this is also what the daily reminder needs (see reminder.js).
function installText() {
  if (isIos()) {
    return "It works best as an app on your phone. In Safari, tap the Share button (the square with the arrow), then Add to Home Screen. From then on, open it from its icon — on iPhone, that's also what makes the daily reminder notifications work.";
  }
  if (/Android/i.test(navigator.userAgent)) {
    return "It works best as an app on your phone. In Chrome, tap the menu (⋮) at the top right, then Add to Home screen or Install app. From then on it opens from its icon, full-screen, like any other app.";
  }
  return "On your phone it works best as an app. Open this page there and add it to your Home Screen — on iPhone in Safari via Share → Add to Home Screen, on Android in Chrome via the ⋮ menu → Install app.";
}

// The steps for this device, in order (some are left out, see `skip`).
export function tourSteps() {
  return STEPS.filter(function(s){ return !(s.skip && s.skip()); });
}

// Every step is said by the bear for now; a step can bring its own picture.
var SPEAKER = "images/tour/bear.png";

var LOCAL_KEY = "gg-tour-done-";
var startedThisSession = false;   // the automatic start happens once per load

function doneLocally(uid) {
  try { return !!localStorage.getItem(LOCAL_KEY + uid); } catch (e) { return false; }
}

// Called by boot.js whenever profile or recipes arrive: starts the tour for
// an approved patient who hasn't seen it, once nothing else is in the way.
export function maybeStartTour() {
  if (startedThisSession || state.tour || state.modal) return;
  if (!isPatient()) return;
  var me = state.myProfile;
  if (me.tourDoneAt || doneLocally(me.id)) return;
  startedThisSession = true;
  startTour();
}

export function startTour() {
  state.tagMenuOpen = false;
  state.modal = null;
  state.tour = { step: 0, recipeId: null };
  lastScrolledStep = -1;
  render();
}

export function goToStep(i) {
  var t = state.tour;
  if (!t) return;
  t.step = Math.max(0, Math.min(tourSteps().length - 1, i));
  var step = tourSteps()[t.step];
  // Open the first recipe for the steps inside it, and close it again for
  // the others. Set directly rather than through openDetail(), which would
  // render once more on its own.
  if (step.recipe) {
    if (!t.recipeId) {
      var first = filteredRecipes()[0] || state.recipes[0];
      t.recipeId = first ? first.id : null;
    }
    if (t.recipeId && !(state.modal && state.modal.type === "detail" && state.modal.recipeId === t.recipeId)) {
      state.modal = { type: "detail", recipeId: t.recipeId, ratingStars: 0, ratingComment: "" };
    }
  } else if (state.modal && state.modal.type === "detail" && state.modal.recipeId === t.recipeId) {
    state.modal = null;
  }
  render();
}

// Skipping and finishing both count as seen.
export function endTour(then) {
  var t = state.tour;
  if (!t) return;
  if (state.modal && state.modal.type === "detail" && state.modal.recipeId === t.recipeId) state.modal = null;
  state.tour = null;
  markDone();
  if (then) then(); else render();
}

function markDone() {
  var me = state.myProfile;
  if (!me) return;
  var at = Date.now();
  me.tourDoneAt = at;
  try { localStorage.setItem(LOCAL_KEY + me.id, String(at)); } catch (e) { /* the database still has it */ }
  Backend.setTourDone(me.id, at).catch(function(){ /* localStorage has it on this device */ });
}

// ---------------- drawing ----------------

export function renderTour() {
  var t = state.tour;
  var step = tourSteps()[t.step];
  var last = t.step === tourSteps().length - 1;

  var layer = el("div", { class: "tour", attrs: { role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-title" } });
  layer.appendChild(el("div", { class: "tour-spot" }));

  var buttons = el("div", { class: "tour-actions" });
  if (step.finish) {
    buttons.appendChild(el("button", { class: "btn btn-ghost btn-sm", attrs: { type: "button" }, text: "Done", on: { click: function(){ endTour(); } } }));
    buttons.appendChild(el("button", { class: "btn btn-primary btn-sm tour-next", attrs: { type: "button" }, text: "Set up reminder", on: { click: function(){
      endTour(function(){ openAccount("menu"); openReminderPage(); });
    } } }));
  } else {
    buttons.appendChild(el("button", { class: "btn btn-ghost btn-sm tour-skip", attrs: { type: "button" }, text: "Skip tour", on: { click: function(){ endTour(); } } }));
    if (t.step > 0) {
      buttons.appendChild(el("button", { class: "btn btn-sm", attrs: { type: "button" }, text: "Back", on: { click: function(){ goToStep(t.step - 1); } } }));
    }
    buttons.appendChild(el("button", { class: "btn btn-primary btn-sm tour-next", attrs: { type: "button" }, text: last ? "Done" : "Next", on: { click: function(){ goToStep(t.step + 1); } } }));
  }

  var count = el("div", { class: "tour-count", text: (t.step + 1) + " / " + tourSteps().length });
  var title = el("h2", { class: "tour-title", attrs: { id: "tour-title" }, text: step.title });
  var text = el("p", { class: "tour-text", text: typeof step.text === "function" ? step.text() : step.text });

  // The picture is talking: title and text sit in a speech bubble whose
  // tail points up at it.
  var body = [
    el("div", { class: "tour-speaker" }, [
      count,
      el("img", { class: "tour-image", attrs: { src: step.image || SPEAKER, alt: "" } })
    ]),
    el("div", { class: "tour-says" }, [ title, text ]),
    buttons
  ];

  // A live update redraws the same step: no slide-in again.
  layer.appendChild(el("div", { class: "tour-bubble" + (t.step === lastScrolledStep ? " settled" : "") }, body));
  return layer;
}

// The reminder page, as the account panel's own row would open it.
function openReminderPage() {
  var m = state.modal;
  m.view = "reminder";
  m.pushOn = undefined; m.pushChecking = false; m.pushBusy = false;
  render();
}

var GAP = 8;        // spotlight padding around the target
var MARGIN = 16;    // bubble distance from the screen edges
var followUntil = 0;
var lastScrolledStep = -1;

// Called by app.js right after the tour layer is in the page.
export function afterTourDrawn() {
  var t = state.tour;
  var target = findTarget();
  // Bring the target into view once per step (not on every live update,
  // which would fight someone scrolling).
  if (target && lastScrolledStep !== t.step) {
    var r = target.getBoundingClientRect();
    if (r.top < 80 || r.bottom > window.innerHeight - 40) target.scrollIntoView({ block: "center" });
  }
  if (lastScrolledStep !== t.step) {
    lastScrolledStep = t.step;
    var next = root.querySelector(".tour-next");
    if (next) next.focus({ preventScroll: true });
  }
  place();
  // Keep placing while a just-opened panel slides in.
  followUntil = Date.now() + 500;
  requestAnimationFrame(follow);
}

function follow() {
  if (!state.tour) return;
  place();
  if (Date.now() < followUntil) requestAnimationFrame(follow);
}

function findTarget() {
  var step = state.tour && tourSteps()[state.tour.step];
  if (!step || !step.target) return null;
  var node = root.querySelector(step.target);
  if (!node) return null;
  var r = node.getBoundingClientRect();
  return r.width || r.height ? node : null;
}

function place() {
  var spot = root.querySelector(".tour-spot");
  var bubble = root.querySelector(".tour-bubble");
  if (!spot || !bubble) return;
  var target = findTarget();
  var vw = window.innerWidth, vh = window.innerHeight;

  if (!target) {
    spot.classList.add("none");
    bubble.classList.add("centered");
    bubble.style.left = ""; bubble.style.top = "";
    return;
  }
  spot.classList.remove("none");
  bubble.classList.remove("centered");

  var r = target.getBoundingClientRect();
  spot.style.left = (r.left - GAP) + "px";
  spot.style.top = (r.top - GAP) + "px";
  spot.style.width = (r.width + GAP * 2) + "px";
  spot.style.height = (r.height + GAP * 2) + "px";

  // Below the target if it fits, otherwise above, otherwise over the
  // bottom of the screen.
  var bw = bubble.offsetWidth, bh = bubble.offsetHeight;
  var top = r.bottom + GAP + 10;
  if (top + bh > vh - MARGIN) {
    top = r.top - GAP - 10 - bh;
    if (top < MARGIN) top = vh - MARGIN - bh;
  }
  var left = r.left + r.width / 2 - bw / 2;
  left = Math.max(MARGIN, Math.min(vw - MARGIN - bw, left));
  bubble.style.left = left + "px";
  bubble.style.top = top + "px";
}

window.addEventListener("resize", function(){ if (state.tour) place(); });
window.addEventListener("scroll", function(){ if (state.tour) place(); }, true);
document.addEventListener("keydown", function(e){
  if (!state.tour) return;
  if (e.key === "Escape") { e.preventDefault(); endTour(); }
  else if (e.key === "ArrowRight" && tourSteps()[state.tour.step] && !tourSteps()[state.tour.step].finish) goToStep(state.tour.step + 1);
  else if (e.key === "ArrowLeft") goToStep(state.tour.step - 1);
});
