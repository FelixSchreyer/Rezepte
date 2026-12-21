// Application lifecycle: connect to the backend, restore the signed-in
// session, load this person's profile and preferences, then keep `state`
// in sync with the live tables — and tear all of that down on sign-out.
//
// This module is the only place that talks to Backend for reasons other
// than a direct user action.

import { state } from "./state.js";
import { Backend } from "./backend/index.js";
import { effectivePhase, isApproved } from "./lib/members.js";
import { render } from "./ui/app.js";
import { openCheckin } from "./ui/modal.js";
import { isPatient } from "./lib/checkins.js";
import { onReminderTap } from "./lib/push.js";
import { maybeStartTour } from "./ui/tour.js";

// Members are subscribed as soon as someone is signed in: a pending member
// can see their own row, and that is how they notice being approved.
// Recipes and ratings only once approved — the database returns nothing
// before that, and a subscription made earlier would never load them.
var unsubscribers = [];
var membersSubscribed = false;
var contentSubscribed = false;

export function syncSubscriptions() {
  if (!state.uid) return;
  if (!membersSubscribed) {
    membersSubscribed = true;
    unsubscribers.push(Backend.onMembers(function (members) {
      var map = {};
      members.forEach(function (d) { map[d.id] = d; });
      state.members = map;
      if (state.uid && map[state.uid]) state.myProfile = map[state.uid];
      // A patient's new status moves this filter (the newer pick wins).
      state.activePhase = effectivePhase();
      syncSubscriptions();
      render();
    }));
  }
  if (!contentSubscribed && isApproved()) {
    contentSubscribed = true;
    unsubscribers.push(Backend.onRecipes(function (recipes) {
      state.recipes = recipes;
      render();
      loadPhotoUrls();
      // A new patient's first look at the app: the guided tour, once the
      // recipes it points at are there (see ui/tour.js).
      maybeStartTour();
    }));
    unsubscribers.push(Backend.onRatings(function (ratings) {
      state.ratings = ratings;
      render();
    }));
    unsubscribers.push(Backend.onShopping(function (items) {
      state.shopping = items;
      render();
    }));
    unsubscribers.push(Backend.onPlanned(function (planned) {
      state.planned = planned;
      render();
    }));
    unsubscribers.push(Backend.onCookEvents(function (events) {
      state.cookEvents = events;
      render();
    }));
    unsubscribers.push(Backend.onCheckins(function (checkins) {
      state.checkins = checkins;
      render();
    }));
    unsubscribers.push(Backend.onIngredientMatches(function (matches) {
      state.ingredientMatches = matches;
      render();
    }));
    unsubscribers.push(Backend.onRecipeTraits(function (rows) {
      state.recipeTraits = rows;
      render();
    }));
  }
}

// Photos live in a private bucket, so each one needs a signed URL that
// expires after about a day. Fetch URLs for photos we have none for yet, and
// start over once the batch we hold is getting old (an app left open
// overnight, then woken up).
var PHOTO_URL_MAX_AGE = 20 * 60 * 60 * 1000;

export async function loadPhotoUrls() {
  if (Date.now() - state.photoUrlsAt > PHOTO_URL_MAX_AGE) {
    state.photoUrls = {};
    state.photoUrlsAt = Date.now();
  }
  var missing = state.recipes
    .map(function (r) { return r.photoPath; })
    .filter(function (p) { return p && !state.photoUrls[p]; });
  if (!missing.length) return;
  try {
    var urls = await Backend.photoUrls(missing);
    Object.keys(urls).forEach(function (p) { state.photoUrls[p] = urls[p]; });
    render();
  } catch (e) {
    // Photos stay hidden; the next recipes update tries again.
  }
}

// Realtime does not replay what happened while the phone slept or was
// offline, so coming back reloads every live table (see supabase.js).
// Photo URLs are checked too, in case they have expired meanwhile.
export function refreshNow() {
  if (!state.uid) return Promise.resolve();
  return Backend.refresh().catch(function () {
    // state.syncFailed is set through onSyncState; the notice offers a retry.
  });
}

Backend.onSyncState(function (ok) {
  if (state.syncFailed === !ok) return;
  state.syncFailed = !ok;
  render();
});

document.addEventListener("visibilitychange", function () {
  if (document.visibilityState !== "visible" || !state.uid) return;
  refreshNow();
  if (state.recipes.length) loadPhotoUrls();
});
window.addEventListener("online", refreshNow);

// Tapping the daily reminder opens the app at ?checkin=<day> — or, when the
// app is already open, the service worker sends the day over (see sw.js).
// The parameter is dropped from the address straight away, so a reload
// doesn't ask again.
function takeCheckinParam() {
  var params = new URLSearchParams(window.location.search);
  var day = params.get("checkin");
  if (day === null) return null;
  params.delete("checkin");
  var qs = params.toString();
  history.replaceState(history.state, "", window.location.pathname + (qs ? "?" + qs : "") + window.location.hash);
  return day;
}

onReminderTap(function (day) {
  if (isPatient()) openCheckin(day);
});

function clearSubscriptions() {
  unsubscribers.forEach(function (off) { off(); });
  unsubscribers = [];
  membersSubscribed = false;
  contentSubscribed = false;
}

export async function afterSignedIn(uid) {
  state.uid = uid;
  state.myProfile = await Backend.fetchProfile(uid);

  state.activePhase = effectivePhase();   // refined once the members arrive

  syncSubscriptions();
  var checkinDay = takeCheckinParam();
  if (checkinDay !== null && isPatient()) openCheckin(checkinDay);
  else render();
}

export async function signOut() {
  clearSubscriptions();
  try { await Backend.signOut(); } catch (e) { /* signed out locally either way */ }
  state.uid = null;
  state.myProfile = null;
  state.members = {};
  state.recipes = [];
  state.ratings = [];
  state.shopping = [];
  state.shoppingTidy = null;
  state.planned = [];
  state.cookEvents = [];
  state.checkins = [];
  state.ingredientMatches = [];
  state.recipeTraits = [];
  state.photoUrls = {};
  state.photoUrlsAt = 0;
  state.syncFailed = false;
  state.activePhase = null;
  state.phaseChoice = null;
  state.activeTags = {};
  state.search = "";
  state.modal = null;
  state.tour = null;
  state.auth = { mode: "signin", email: "", password: "", error: "", busy: false };
  render();
}

export async function init() {
  var watchdog = setTimeout(function(){
    if (!state.ready && !state.capsMissing) { state.slowLoad = true; render(); }
  }, 12000);

  try {
    var conn = await Backend.connect();
    if (!conn.ok) { clearTimeout(watchdog); state.capsMissing = true; render(); return; }

    var uid = await Backend.getUid(); // null = signed out → sign-in screen
    clearTimeout(watchdog);
    state.ready = true;

    if (uid) {
      await afterSignedIn(uid);
    } else {
      state.uid = null;
      render();
    }
  } catch (e) {
    clearTimeout(watchdog);
    state.capsMissing = true;
    render();
  }
}

// Restart the whole connect/sign-in sequence — wired to the "Try again"
// buttons on the failure screens.
export function retryInit() {
  state.capsMissing = false;
  state.ready = false;
  state.slowLoad = false;
  render();
  init();
}
