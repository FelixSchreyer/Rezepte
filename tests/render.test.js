// Smoke tests for the rendering layer.
//
// These are deliberately shallow — they assert that render() produces the
// right *kind* of DOM for a given state, not what it looks like. Their main
// value is that importing ui/app.js pulls in the entire UI module graph, so a
// broken import or a renamed export fails here rather than in the browser.

import { describe, it, expect } from "./harness.js";
import { state, root } from "../src/state.js";
import { render } from "../src/ui/app.js";
import { goBack } from "../src/ui/navigation.js";
import { SEED_RECIPES } from "../src/backend/seed.js";
import { openCheckin } from "../src/ui/modal.js";
import { Backend } from "../src/backend/index.js";
import { tourSteps, startTour, goToStep, endTour, maybeStartTour } from "../src/ui/tour.js";
import { dayKey, shiftDay } from "../src/lib/checkins.js";

var TODAY = dayKey(Date.now());

function setState(patch) {
  state.ready = true;
  state.capsMissing = false;
  state.slowLoad = false;
  state.uid = "mock-user-alex";
  state.myProfile = { id: "mock-user-alex", email: "alex@example.com", name: "Alex Moreau", role: "patient", status: "approved", isAdmin: false, joinedAt: 1 };
  state.auth = { mode: "signin", email: "", password: "", error: "", busy: false };
  state.members = {};
  state.recipes = [];
  state.ratings = [];
  state.shopping = [];
  state.shoppingTidy = null;
  state.planned = [];
  state.cookEvents = [];
  state.ingredientMatches = [];
  // Checked in already, so whether the reminder is due doesn't depend on
  // the time the tests run at.
  state.checkins = [{ id: "k-today", uid: "mock-user-alex", day: TODAY, state: "good", phase: null }];
  state.activePhase = null;
  state.phaseChoice = null;
  state.activeTags = {};
  state.tagMenuOpen = false;
  state.photoUrls = {};
  state.search = "";
  state.modal = null;
  state.tour = null;
  Object.keys(patch || {}).forEach(function (k) { state[k] = patch[k]; });
}

describe("render — screens", function () {
  it("shows the loading screen before it is ready", function () {
    setState({ ready: false });
    render();
    expect(root.querySelectorAll(".center-screen")).toHaveLength(1);
    expect(root.querySelectorAll(".app")).toHaveLength(0);
  });

  it("shows the connection-failure screen when capsMissing", function () {
    setState({ capsMissing: true });
    render();
    expect(root.textContent).toContain("Couldn't connect");
  });

  it("shows the sign-in screen when nobody is signed in", function () {
    setState({ uid: null });
    render();
    expect(root.querySelectorAll("input[type=email]")).toHaveLength(1);
    expect(root.querySelectorAll("input[type=password]")).toHaveLength(1);
    expect(root.querySelectorAll(".app")).toHaveLength(0);
  });

  it("switches the sign-in screen to account creation", function () {
    setState({ uid: null, auth: { mode: "signup", email: "", password: "", error: "", busy: false } });
    render();
    expect(root.textContent).toContain("Create account");
    expect(root.querySelector("input[type=password]").getAttribute("autocomplete")).toBe("new-password");
  });

  it("offers a retry button on the slow-load path", function () {
    setState({ ready: false, slowLoad: true });
    render();
    expect(root.textContent).toContain("taking longer than expected");
  });
});

describe("render — the recipe shelves", function () {
  function allShelfCards() {
    return root.querySelectorAll(".shelf")[0].querySelectorAll(".card");
  }

  it("opens with an \"All recipes\" shelf holding one card per recipe", function () {
    setState({ recipes: SEED_RECIPES });
    render();
    expect(root.querySelector(".shelf h2").textContent).toBe("All recipes");
    expect(allShelfCards()).toHaveLength(SEED_RECIPES.length);
  });

  it("adds a shelf per tag that has recipes, and none for empty tags", function () {
    var a = { id: "a", title: "Porridge", phases: ["severe"], tags: ["Breakfast", "Gluten-free"], ingredients: ["oats"], createdAt: 1 };
    var b = { id: "b", title: "Soup", phases: ["severe"], tags: ["Gluten-free"], ingredients: ["leek"], createdAt: 2 };
    setState({ recipes: [a, b] });
    render();
    var titles = Array.from(root.querySelectorAll(".shelf h2")).map(function (h) { return h.textContent; });
    expect(titles).toEqual(["All recipes", "Gluten-free", "Breakfast"]);
    expect(root.querySelectorAll(".shelf")[1].querySelectorAll(".card")).toHaveLength(2);
    expect(root.querySelectorAll(".shelf")[2].querySelectorAll(".card")).toHaveLength(1);
  });

  it("switches to a plain results grid while searching or filtering by tag", function () {
    setState({ recipes: SEED_RECIPES, search: "rice" });
    render();
    expect(root.querySelectorAll(".shelf")).toHaveLength(0);
    expect(root.querySelectorAll(".recipes > .grid")).toHaveLength(1);

    setState({ recipes: SEED_RECIPES, activeTags: { "Gluten-free": true } });
    render();
    expect(root.querySelectorAll(".shelf")).toHaveLength(0);
    expect(root.querySelectorAll(".recipes > .grid")).toHaveLength(1);
  });

  it("opens a tag's results grid from its shelf's \"See all\"", function () {
    setState({ recipes: SEED_RECIPES });
    render();
    root.querySelectorAll(".shelf")[1].querySelector(".shelf-more").click();
    var tag = Object.keys(state.activeTags)[0];
    expect(state.activeTags[tag]).toBe(true);
    expect(root.querySelector(".tag-dropdown-label").textContent).toBe(tag);
    expect(root.querySelectorAll(".shelf")).toHaveLength(0);
  });

  it("renders the empty state when there are no recipes", function () {
    setState({ recipes: [] });
    render();
    expect(root.querySelectorAll(".card")).toHaveLength(0);
    expect(root.textContent).toContain("The recipe box is empty");
  });

  it("narrows the shelves to the active phase", function () {
    setState({ recipes: SEED_RECIPES, activePhase: "severe" });
    render();
    var expected = SEED_RECIPES.filter(function (r) { return r.phases.indexOf("severe") !== -1; });
    expect(allShelfCards()).toHaveLength(expected.length);
  });

  it("shows every recipe under the last phase, since earlier phases carry over", function () {
    setState({ recipes: SEED_RECIPES, activePhase: "remission" });
    render();
    expect(allShelfCards()).toHaveLength(SEED_RECIPES.length);
  });

  it("uses the phase-specific empty copy when a filter excludes everything", function () {
    setState({ recipes: SEED_RECIPES, activePhase: "severe", search: "zzzznothing" });
    render();
    expect(root.textContent).toContain("Nothing filed under Severe yet");
  });

  it("puts a \"To cook\" shelf first for recipes on it, with a remove button", function () {
    var r = SEED_RECIPES[0];
    setState({ recipes: SEED_RECIPES, planned: [{ recipeId: r.id, addedBy: "x", addedAt: 100 }] });
    render();
    var first = root.querySelectorAll(".shelf")[0];
    expect(first.querySelector("h2").textContent).toBe("To cook");
    expect(first.querySelectorAll(".card")).toHaveLength(1);
    expect(first.querySelectorAll(".card-remove")).toHaveLength(1);
  });

  it("leaves out the \"To cook\" shelf when nothing is on it or it was cooked since", function () {
    var r = SEED_RECIPES[0];
    setState({ recipes: SEED_RECIPES, planned: [] });
    render();
    expect(root.querySelector(".shelf h2").textContent).toBe("All recipes");

    setState({ recipes: SEED_RECIPES, planned: [{ recipeId: r.id, addedBy: "x", addedAt: 100 }],
      cookEvents: [{ id: "c", recipeId: r.id, cookedAt: 200, cookedBy: "x" }] });
    render();
    expect(root.querySelector(".shelf h2").textContent).toBe("All recipes");
  });

  it("renders the header and the filter controls alongside the grid", function () {
    setState({ recipes: SEED_RECIPES });
    render();
    expect(root.querySelectorAll("header.top")).toHaveLength(1);
    expect(root.querySelectorAll(".phase-dropdown select")).toHaveLength(1);
    expect(root.querySelectorAll(".search-wrap input")).toHaveLength(1);
  });
});

describe("render — phase status", function () {
  var ALEX = "mock-user-alex";
  function sam() { return { id: "mock-user-sam", name: "Sam Moreau", role: "member", status: "approved", isAdmin: false, joinedAt: 2 }; }
  function patientWithStatus(phase) {
    return { id: ALEX, name: "Alex Moreau", role: "patient", status: "approved", isAdmin: false, joinedAt: 1, currentPhase: phase, currentPhaseAt: Date.now() - 1000 };
  }
  function asSam(statusPhase, activePhase) {
    var me = sam();
    var members = {};
    members[me.id] = me;
    if (statusPhase) members[ALEX] = patientWithStatus(statusPhase);
    setState({ recipes: SEED_RECIPES, uid: me.id, myProfile: me, members: members, activePhase: activePhase || null });
  }
  function select(node, value) { node.value = value; node.dispatchEvent(new Event("change")); }

  it("shows a member nothing while no status is set", function () {
    asSam(null);
    render();
    expect(root.querySelectorAll(".phase-status")).toHaveLength(0);
  });

  it("offers a member the way back when their filter differs from the status", function () {
    asSam("moderate", "remission");
    render();
    expect(root.querySelector(".phase-status-hint").textContent).toContain("Alex: Moderate");
    var show = root.querySelector(".phase-status-hint button");
    expect(show.textContent).toBe("Show");
    show.click();
    expect(state.activePhase).toBe("moderate");
    expect(root.querySelectorAll(".phase-status-hint button")).toHaveLength(0);
  });

  it("keeps the status picker off the main page, even for a patient", function () {
    setState({ recipes: SEED_RECIPES });   // Alex, a patient, no status set
    render();
    expect(root.querySelectorAll(".phase-status")).toHaveLength(0);
  });

  it("offers the patient the way back to their own status once the filter moves off it", function () {
    setState({ recipes: SEED_RECIPES, activePhase: "remission" });
    state.myProfile.currentPhase = "moderate";
    state.myProfile.currentPhaseAt = Date.now() - 1000;
    state.members[ALEX] = state.myProfile;
    render();
    expect(root.querySelector(".phase-status-hint").textContent).toContain("Your phase: Moderate");
  });

  it("moves the patient's own filter with their status, and not the other way round", function () {
    setState({ recipes: SEED_RECIPES, activePhase: "remission", modal: { type: "account", view: "phase", name: "Alex Moreau", role: "patient", error: "" } });
    state.members[ALEX] = state.myProfile;
    render();
    var options = root.querySelectorAll("[role=radio]");
    expect(options).toHaveLength(5);
    options[0].click();   // Acute — Severe
    expect(state.myProfile.currentPhase).toBe("severe");
    expect(state.activePhase).toBe("severe");
    expect(root.querySelector("[aria-checked=true]").textContent).toContain("Severe");
    state.modal = null;
    render();
    select(root.querySelector(".phase-dropdown select"), "transition");
    expect(state.activePhase).toBe("transition");
    expect(state.myProfile.currentPhase).toBe("severe");
  });
});

describe("render — filters and photos", function () {
  it("puts search, phase and tag filter in one bar above the recipes", function () {
    setState({ recipes: SEED_RECIPES });
    state.myProfile.role = "member";   // no status row: no patient status set
    render();
    var app = root.querySelector(".app");
    var order = Array.from(app.children).map(function (n) { return n.className.split(" ")[0]; });
    expect(order).toEqual(["top", "filter-bar", "recipes"]);
    var bar = Array.from(app.children[1].children).map(function (n) { return n.className.split(" ")[0]; });
    expect(bar).toEqual(["search-wrap", "phase-dropdown", "tag-filter"]);
  });

  it("puts the status hint above the filter bar", function () {
    setState({ recipes: SEED_RECIPES, activePhase: "remission" });
    state.myProfile.currentPhase = "moderate";
    state.myProfile.currentPhaseAt = Date.now() - 1000;
    state.members["mock-user-alex"] = state.myProfile;
    render();
    var order = Array.from(root.querySelector(".app").children).map(function (n) { return n.className.split(" ")[0]; });
    expect(order).toEqual(["top", "phase-status", "filter-bar", "recipes"]);
  });

  it("keeps the tag checklist closed until opened", function () {
    setState({ recipes: SEED_RECIPES });
    render();
    expect(root.querySelectorAll(".tag-menu")).toHaveLength(0);
  });

  it("lists every tag as a checkbox when open, ticking the active ones", function () {
    setState({ recipes: SEED_RECIPES, tagMenuOpen: true, activeTags: { "Keto": true } });
    render();
    var boxes = root.querySelectorAll(".tag-menu input[type=checkbox]");
    expect(boxes.length > 0).toBe(true);
    var keto = Array.from(root.querySelectorAll(".tag-option")).filter(function (l) { return l.textContent === "Keto"; })[0];
    expect(keto.querySelector("input").checked).toBe(true);
  });

  it("names the active tag on the closed dropdown", function () {
    setState({ recipes: SEED_RECIPES, activeTags: { "Keto": true } });
    render();
    expect(root.querySelector(".tag-dropdown-label").textContent).toBe("Keto");
  });

  it("shows a recipe's photo on its card once its URL is known", function () {
    var withPhoto = SEED_RECIPES.map(function (r, i) {
      var copy = JSON.parse(JSON.stringify(r));
      if (i === 0) copy.photoPath = "u/p.jpg";
      return copy;
    });
    setState({ recipes: withPhoto, photoUrls: { "u/p.jpg": "data:image/gif;base64,R0lGODlhAQABAAAAACw=" } });
    render();
    expect(root.querySelectorAll(".shelf")[0].querySelectorAll(".card .card-photo")).toHaveLength(1);
  });

  it("offers to add a photo in the detail view of a recipe without one", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    expect(root.querySelector(".detail-footer .photo-pick").textContent).toBe("Add a photo");
  });
});

describe("render — recipe detail layout", function () {
  function detail() { return { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" }; }

  it("splits the instructions into numbered steps", function () {
    setState({ recipes: SEED_RECIPES, modal: detail() });
    render();
    expect(root.querySelectorAll(".step-list li")).toHaveLength(3);
  });

  it("switches between ingredients and steps, starting on ingredients", function () {
    setState({ recipes: SEED_RECIPES, modal: detail() });
    render();
    var body = root.querySelector(".detail-body");
    expect(body.dataset.tab).toBe("ingredients");
    var tabs = root.querySelectorAll(".detail-tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[1].textContent).toBe("Steps (3)");
    tabs[1].click();
    expect(state.modal.tab).toBe("steps");
    expect(root.querySelector(".detail-body").dataset.tab).toBe("steps");
    expect(root.querySelector(".detail-tab[aria-selected=true]").textContent).toBe("Steps (3)");
  });

  it("keeps ticked-off ingredients ticked across a switch", function () {
    setState({ recipes: SEED_RECIPES, modal: detail() });
    render();
    var box = root.querySelector(".ingredient-list input");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    root.querySelectorAll(".detail-tab")[1].click();
    root.querySelectorAll(".detail-tab")[0].click();
    expect(root.querySelector(".ingredient-list input").checked).toBe(true);
    expect(root.querySelectorAll(".ingredient-list li.done")).toHaveLength(1);
  });

  it("adds the recipe without the ingredients ticked off", function () {
    setState({ recipes: SEED_RECIPES, modal: detail() });
    render();
    var box = root.querySelector(".ingredient-list input");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    var add = root.querySelector(".detail-shop .btn");
    expect(add.textContent).toBe("+ Add to shopping list (without 1)");
    var sent = null;
    var real = Backend.setShoppingPeople;
    Backend.setShoppingPeople = function (id, people, uid, leftOut) { sent = leftOut; return Promise.resolve(); };
    try { add.click(); } finally { Backend.setShoppingPeople = real; }
    expect(sent).toEqual(["200g white rice"]);
  });

  it("shows what was left out once the recipe is on the list", function () {
    setState({ recipes: SEED_RECIPES, shopping: [{ recipeId: "r-congee", people: 2, leftOut: ["1 tsp salt"] }], modal: detail() });
    render();
    expect(root.querySelector(".detail-shop-without").textContent).toBe("Without 1 tsp salt");
  });

  it("shows no switch for a recipe without instructions", function () {
    var r = { id: "x", title: "Toast", phases: ["remission"], tags: [], ingredients: ["bread"], createdAt: 1 };
    setState({ recipes: [r], modal: { type: "detail", recipeId: "x", ratingStars: 0, ratingComment: "" } });
    render();
    expect(root.querySelectorAll(".detail-tabs")).toHaveLength(0);
    expect(root.querySelectorAll(".pane-ingredients")).toHaveLength(1);
  });
});

describe("render — shopping list", function () {
  function detail() {
    return { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" };
  }

  it("shows the cart with the number of planned recipes", function () {
    setState({ recipes: SEED_RECIPES, shopping: [{ recipeId: "r-congee", people: 2 }, { recipeId: "r-oats", people: 2 }] });
    render();
    expect(root.querySelector(".cart-btn .cart-count").textContent).toBe("2");
  });

  it("shows the cart without a count when the list is empty", function () {
    setState({ recipes: SEED_RECIPES });
    render();
    expect(root.querySelectorAll(".cart-btn")).toHaveLength(1);
    expect(root.querySelectorAll(".cart-count")).toHaveLength(0);
  });

  it("offers \"Add to shopping list\" on a recipe that isn't on it", function () {
    setState({ recipes: SEED_RECIPES, modal: detail() });
    render();
    expect(root.querySelector(".detail-shop").textContent).toContain("Add to shopping list");
  });

  it("shows the people stepper on a recipe that is on the list", function () {
    setState({ recipes: SEED_RECIPES, shopping: [{ recipeId: "r-congee", people: 3 }], modal: detail() });
    render();
    expect(root.querySelector(".detail-shop .stepper-value").textContent).toBe("3 people");
  });

  it("lists recipes and the added-up ingredients in the panel", function () {
    var recipes = [
      { id: "a", title: "Pasta A", phases: ["remission"], tags: [], servings: 2, ingredients: ["200 g pasta"] },
      { id: "b", title: "Pasta B", phases: ["remission"], tags: [], servings: 2, ingredients: ["200 g pasta"] }
    ];
    setState({ recipes: recipes, shopping: [{ recipeId: "a", people: 2 }, { recipeId: "b", people: 2 }], modal: { type: "shopping", error: "", tidying: false, confirmClear: false } });
    render();
    expect(root.querySelectorAll(".shop-recipe")).toHaveLength(2);
    var lines = Array.from(root.querySelectorAll(".shop-lines li")).map(function (li) { return li.textContent; });
    expect(lines).toEqual(["400 g pasta"]);
    expect(root.textContent).toContain("Add to Reminders");
    expect(root.textContent).toContain("Clear list");
  });

  it("uses the AI-tidied list while it still matches the recipes", function () {
    var recipes = [{ id: "a", title: "A", phases: ["remission"], tags: [], servings: 2, ingredients: ["200 g rice", "100 g white rice"] }];
    setState({
      recipes: recipes, shopping: [{ recipeId: "a", people: 2 }],
      shoppingTidy: { source: JSON.stringify(["200 g rice", "100 g white rice"]), items: ["300 g rice"] },
      modal: { type: "shopping", error: "", tidying: false, confirmClear: false }
    });
    render();
    var lines = Array.from(root.querySelectorAll(".shop-lines li")).map(function (li) { return li.textContent; });
    expect(lines).toEqual(["300 g rice"]);
    expect(root.textContent).toContain("Tidied up with AI");
  });

  it("asks for a second tap before clearing", function () {
    setState({ recipes: SEED_RECIPES, shopping: [{ recipeId: "r-congee", people: 2 }], modal: { type: "shopping", error: "", tidying: false, confirmClear: true } });
    render();
    expect(root.textContent).toContain("Tap again to clear the whole list");
  });

  it("explains how to fill the list when it's empty", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "shopping", error: "", tidying: false, confirmClear: false } });
    render();
    expect(root.textContent).toContain("Nothing planned yet");
  });
});

describe("back (swipe right / system back)", function () {
  it("closes a recipe back to the list", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    goBack();
    expect(state.modal).toBeNull();
    expect(root.querySelectorAll(".overlay")).toHaveLength(0);
  });

  it("goes from an account sub-page to the account menu first", function () {
    setState({ modal: { type: "account", view: "details", name: "Alex Moreau", role: "patient", error: "" } });
    render();
    goBack();
    expect(state.modal.view).toBe("menu");
    goBack();
    expect(state.modal).toBeNull();
  });

  it("does nothing on the first-run onboarding, which can't be left", function () {
    setState({ myProfile: null });
    render();
    goBack();
    expect(state.modal.type).toBe("onboarding");
  });

  it("does nothing on the recipe list", function () {
    setState({ recipes: SEED_RECIPES });
    render();
    goBack();
    expect(state.modal).toBeNull();
    expect(root.querySelectorAll(".card").length > 0).toBe(true);
  });
});

describe("render — access", function () {
  function profile(over) {
    var p = { id: "mock-user-alex", email: "alex@example.com", name: "Alex Moreau", role: "patient", status: "approved", isAdmin: false, joinedAt: 1 };
    Object.keys(over || {}).forEach(function (k) { p[k] = over[k]; });
    return p;
  }

  it("shows the waiting screen, and no recipes, while pending", function () {
    setState({ recipes: SEED_RECIPES, myProfile: profile({ status: "pending" }) });
    render();
    expect(root.textContent).toContain("Waiting for approval");
    expect(root.querySelectorAll(".app")).toHaveLength(0);
    expect(root.querySelectorAll(".card")).toHaveLength(0);
  });

  it("shows the no-access screen when declined", function () {
    setState({ recipes: SEED_RECIPES, myProfile: profile({ status: "rejected" }) });
    render();
    expect(root.textContent).toContain("No access");
    expect(root.querySelectorAll(".card")).toHaveLength(0);
  });

});

describe("render — account panel", function () {
  var fresh = { id: "fresh", title: "New soup", phases: ["remission"], tags: [], ingredients: [], addedBy: "mock-user-sam", addedByName: "Sam", createdAt: 10 };
  var newcomer = { id: "u-new", email: "n@x.org", name: "New Person", role: "member", status: "pending", isAdmin: false, joinedAt: 5 };

  function profile(over) {
    var p = { id: "mock-user-alex", email: "alex@example.com", name: "Alex Moreau", role: "patient", status: "approved", isAdmin: false, joinedAt: 1 };
    Object.keys(over || {}).forEach(function (k) { p[k] = over[k]; });
    return p;
  }
  function account(view) {
    return { type: "account", view: view, name: "Alex Moreau", role: "patient", error: "" };
  }
  function rowLabels() {
    return Array.from(root.querySelectorAll(".settings-row .settings-label")).map(function (n) { return n.textContent; });
  }

  it("keeps the header to the add button, the cart and the avatar", function () {
    setState({ recipes: [fresh] });
    render();
    expect(root.querySelectorAll(".top-actions > *")).toHaveLength(3);
  });

  it("badges the avatar with recipes to rate plus open requests", function () {
    var admin = profile({ isAdmin: true });
    setState({ recipes: [fresh], myProfile: admin, members: { "mock-user-alex": admin, "u-new": newcomer } });
    render();
    expect(root.querySelector(".profile-chip .icon-badge").textContent).toBe("2");
  });

  it("shows no badge when nothing is waiting", function () {
    setState({ recipes: [fresh], ratings: [{ id: "rt", recipeId: "fresh", uid: "mock-user-alex", stars: 4 }] });
    render();
    expect(root.querySelectorAll(".profile-chip .icon-badge")).toHaveLength(0);
  });

  it("does not count requests for non-admins or ratings for members", function () {
    setState({ recipes: [fresh], myProfile: profile({ role: "member" }), members: { "u-new": newcomer } });
    render();
    expect(root.querySelectorAll(".profile-chip .icon-badge")).toHaveLength(0);
  });

  it("offers a patient admin every row, with sign-out last", function () {
    var admin = profile({ isAdmin: true });
    setState({ myProfile: admin, members: { "mock-user-alex": admin }, modal: account("menu") });
    render();
    expect(rowLabels()).toEqual(["How are you today?", "Patterns", "Recipes to rate", "Bears & requests", "Ingredients", "Current phase", "Your details", "Appearance", "Daily reminder", "Replay the tour", "Sign out"]);
  });

  it("opens the patients' Patterns page inside the panel", function () {
    setState({ modal: account("patterns") });
    render();
    expect(root.querySelector(".panel-head h2").textContent).toBe("Patterns");
    expect(root.querySelectorAll(".back-btn")).toHaveLength(1);
  });

  it("offers a plain member only their details and sign-out", function () {
    setState({ myProfile: profile({ role: "member" }), modal: account("menu") });
    render();
    expect(rowLabels()).toEqual(["Your details", "Appearance", "Sign out"]);
  });

  it("shows the count on the row it belongs to", function () {
    setState({ recipes: [fresh], modal: account("menu") });
    render();
    expect(root.querySelector(".settings-count").textContent).toBe("1");
  });

  it("lists pending recipes on the ratings page, with a way back", function () {
    setState({ recipes: [fresh], modal: account("ratings") });
    render();
    expect(root.querySelectorAll(".notif-item")).toHaveLength(1);
    expect(root.textContent).toContain("New soup");
    expect(root.querySelectorAll(".back-btn")).toHaveLength(1);
  });

  it("lists pending people with approve and decline on the members page", function () {
    var admin = profile({ isAdmin: true });
    setState({ myProfile: admin, members: { "mock-user-alex": admin, "u-new": newcomer }, modal: account("members") });
    render();
    expect(root.textContent).toContain("New Person");
    expect(root.textContent).toContain("Let in");
    expect(root.textContent).toContain("Decline");
  });

  it("shows the name and role form on the details page", function () {
    setState({ modal: account("details") });
    render();
    expect(root.querySelector(".overlay input[type=text]").value).toBe("Alex Moreau");
    expect(root.textContent).toContain("Save changes");
  });
});

describe("render — modals", function () {
  it("renders the detail panel for an open recipe", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    expect(root.querySelectorAll(".overlay")).toHaveLength(1);
    expect(root.textContent).toContain("Soft rice congee");
  });

  it("renders the add-recipe form", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "add", title: "", phase: "", tags: {}, customTagInput: "", ingredients: "", instructions: "", prepMinutes: "", photoBlob: null, photoPreview: "", saving: false, error: "", freeText: "", scans: [], filling: false, filled: false, fillError: "" } });
    render();
    expect(root.textContent).toContain("Add a recipe");
  });

  it("shows only the earliest phase on a recipe's card and detail", function () {
    var r = { id: "x", title: "Soup", phases: ["moderate", "rebuilding", "transition", "remission"], tags: ["Lunch"], ingredients: ["leek"], createdAt: 1 };
    setState({ recipes: [r] });
    render();
    var card = root.querySelector(".card");
    expect(card.querySelectorAll(".phase-dots span[style]")).toHaveLength(1);
    expect(card.querySelector(".phase-name").textContent).toBe("Moderate");

    setState({ recipes: [r], modal: { type: "detail", recipeId: "x", ratingStars: 0, ratingComment: "" } });
    render();
    var chips = root.querySelectorAll(".detail-phase-dots span");
    expect(chips).toHaveLength(1);
    expect(chips[0].textContent).toBe("Acute — Moderate");
  });

  it("opens a recipe in the form, filled in, from \"Edit recipe\"", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    var edit = Array.from(root.querySelectorAll(".overlay button")).filter(function (b) { return b.textContent === "Edit recipe"; })[0];
    edit.click();
    var congee = SEED_RECIPES.filter(function (r) { return r.id === "r-congee"; })[0];
    expect(state.modal.editId).toBe("r-congee");
    expect(root.querySelector(".overlay h2").textContent).toBe("Edit recipe");
    expect(root.querySelector(".overlay input[type=text]").value).toBe(congee.title);
    expect(root.querySelector(".overlay select").value).toBe(congee.phases[0]);
    expect(root.querySelectorAll(".quick-fill")).toHaveLength(0);
    expect(root.querySelectorAll(".photo-pick-field")).toHaveLength(0);
  });

  it("offers \"Delete recipe\" only to whoever added it, or an admin", function () {
    function detail(id) { return { type: "detail", recipeId: id, ratingStars: 0, ratingComment: "" }; }
    setState({ recipes: SEED_RECIPES, modal: detail("r-eggs") });   // added by Alex, the signed-in user
    render();
    expect(root.querySelectorAll(".detail-delete-btn")).toHaveLength(1);

    setState({ recipes: SEED_RECIPES, modal: detail("r-congee") });   // added by Sam
    render();
    expect(root.querySelectorAll(".detail-delete-btn")).toHaveLength(0);

    setState({ recipes: SEED_RECIPES, modal: detail("r-congee") });
    state.myProfile.isAdmin = true;
    render();
    expect(root.querySelectorAll(".detail-delete-btn")).toHaveLength(1);
  });

  it("asks again before deleting, naming the ratings that go with it", function () {
    var ratings = [{ id: "rt", recipeId: "r-eggs", uid: "mock-user-alex", name: "Alex", stars: 4, comment: "", createdAt: 1 }];
    setState({ recipes: SEED_RECIPES, ratings: ratings, modal: { type: "detail", recipeId: "r-eggs", ratingStars: 0, ratingComment: "" } });
    render();
    root.querySelector(".detail-delete-btn").click();
    expect(state.modal.confirmDelete).toBe(true);
    expect(root.querySelector(".detail-delete-btn").textContent).toContain("its 1 rating will be lost too");
  });

  it("doesn't replay the panel's slide-in when a star is tapped", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    expect(root.querySelector(".panel").classList.contains("settled")).toBe(false);
    root.querySelectorAll(".star-picker button")[3].click();
    expect(state.modal.ratingStars).toBe(4);
    expect(root.querySelector(".panel").classList.contains("settled")).toBe(true);
    render();   // e.g. the saved rating syncing back
    expect(root.querySelector(".panel").classList.contains("settled")).toBe(true);
  });

  it("still slides a different panel in", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    state.modal = { type: "detail", recipeId: "r-eggs", ratingStars: 0, ratingComment: "" };
    render();
    expect(root.querySelector(".panel").classList.contains("settled")).toBe(false);
  });

  it("goes back to the recipe when editing is closed", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    Array.from(root.querySelectorAll(".overlay button")).filter(function (b) { return b.textContent === "Edit recipe"; })[0].click();
    root.querySelector(".overlay .close-x").click();
    expect(state.modal.type).toBe("detail");
    expect(state.modal.recipeId).toBe("r-congee");
  });

  it("asks for the earliest phase with a dropdown, not one pill per phase", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "add", title: "", phase: "", tags: {}, customTagInput: "", ingredients: "", instructions: "", prepMinutes: "", photoBlob: null, photoPreview: "", saving: false, error: "", freeText: "", scans: [], filling: false, filled: false, fillError: "" } });
    render();
    var select = root.querySelector(".overlay select");
    expect(select.options).toHaveLength(6);
    expect(select.value).toBe("");
    expect(root.textContent).toContain("Suitable from phase");
  });

  it("offers the free-text quick fill above the form", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "add", title: "", phase: "", tags: {}, customTagInput: "", ingredients: "", instructions: "", prepMinutes: "", photoBlob: null, photoPreview: "", saving: false, error: "", freeText: "", scans: [], filling: false, filled: false, fillError: "" } });
    render();
    expect(root.querySelectorAll(".quick-fill textarea")).toHaveLength(1);
    expect(root.textContent).toContain("Fill in the form");
    var camera = root.querySelector(".quick-fill-field .photo-pick-icon");
    expect(camera.getAttribute("aria-label")).toBe("Scan a recipe");
    expect(camera.textContent).toBe("");
  });

  it("puts \"Add a photo\" last, right before saving, styled as a field", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "add", title: "", phase: "", tags: {}, customTagInput: "", ingredients: "", instructions: "", prepMinutes: "", photoBlob: null, photoPreview: "", saving: false, error: "", freeText: "", scans: [], filling: false, filled: false, fillError: "" } });
    render();
    var save = Array.from(root.querySelectorAll(".overlay button")).filter(function (b) { return b.textContent === "Save recipe"; })[0];
    var before = save.previousElementSibling;
    expect(before.querySelector(".photo-pick-field").textContent).toBe("Add a photo");
    expect(before.querySelectorAll(".photo-pick-field .photo-pick-glyph svg")).toHaveLength(1);
    expect(before.querySelectorAll(".lbl")).toHaveLength(0);
  });

  it("shows scanned pages as thumbnails and stops offering more after three", function () {
    var page = { blob: null, preview: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" };
    setState({ recipes: SEED_RECIPES, modal: { type: "add", title: "", phase: "", tags: {}, customTagInput: "", ingredients: "", instructions: "", prepMinutes: "", photoBlob: null, photoPreview: "", saving: false, error: "", freeText: "", scans: [page, page, page], filling: false, filled: false, fillError: "" } });
    render();
    expect(root.querySelectorAll(".scan-thumb")).toHaveLength(3);
    expect(root.querySelectorAll(".quick-fill .photo-pick")).toHaveLength(0);
  });

  it("edits a recipe's instructions one field per step", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" } });
    render();
    Array.from(root.querySelectorAll(".overlay button")).filter(function (b) { return b.textContent === "Edit recipe"; })[0].click();
    var fields = root.querySelectorAll(".step-field textarea");
    expect(fields).toHaveLength(3);
    expect(fields[0].value).toBe("Rinse the rice until the water runs clear.");
  });

  it("starts the next step on Enter, and drops an emptied one on Backspace", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "add", title: "", phase: "", tags: {}, customTagInput: "", ingredients: "", steps: ["Rinse."], prepMinutes: "", photoBlob: null, photoPreview: "", saving: false, error: "", freeText: "", scans: [], filling: false, filled: false, fillError: "" } });
    render();
    root.querySelector(".step-field textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(state.modal.steps).toEqual(["Rinse.", ""]);
    expect(root.querySelectorAll(".step-field textarea")).toHaveLength(2);
    root.querySelectorAll(".step-field textarea")[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    expect(state.modal.steps).toEqual(["Rinse."]);
  });

  it("fills the steps from the quick fill — new answer or an older function's numbered text", async function () {
    var real = Backend.structureRecipe;
    function fillWith(res) {
      Backend.structureRecipe = function () { return Promise.resolve(res); };
      var m = { type: "add", title: "", phase: "", tags: {}, customTagInput: "", ingredients: "", steps: [""], prepMinutes: "", photoBlob: null, photoPreview: "", saving: false, error: "", freeText: "Soup", scans: [], filling: false, filled: false, fillError: "" };
      setState({ recipes: SEED_RECIPES, modal: m });
      render();
      Array.from(root.querySelectorAll(".overlay button")).filter(function (b) { return b.textContent === "Fill in the form"; })[0].click();
      return new Promise(function (resolve) { setTimeout(function () { resolve(m); }, 0); });
    }
    try {
      var a = await fillWith({ title: "Soup", ingredients: ["leek"], steps: ["Chop.", "Simmer."], tags: [] });
      expect(a.steps).toEqual(["Chop.", "Simmer."]);
      var b = await fillWith({ title: "Soup", ingredients: ["leek"], instructions: "1. Chop.\n2. Simmer.", tags: [] });
      expect(b.steps).toEqual(["Chop.", "Simmer."]);
    } finally { Backend.structureRecipe = real; }
  });

  it("opens onboarding, without recursing, when the profile is missing", function () {
    // render() opens onboarding when there is no profile. It used to do that
    // through a helper that called render() straight back. Guard against that pair
    // becoming an infinite loop: a new user hits this path on first visit.
    setState({ recipes: SEED_RECIPES, myProfile: null });
    render();
    expect(root.querySelectorAll(".overlay")).toHaveLength(1);
    expect(root.textContent).toContain("Welcome to Gut & Grain");
  });
});

describe("render — cooked and the daily check-in", function () {
  var congee = SEED_RECIPES[0];

  function patient(over) {
    var p = { id: "mock-user-alex", email: "alex@example.com", name: "Alex Moreau", role: "patient", status: "approved", isAdmin: false, joinedAt: 1 };
    Object.keys(over || {}).forEach(function (k) { p[k] = over[k]; });
    return p;
  }

  it("offers \"Cooked\" on a recipe, with the hold hint until it was cooked once", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: congee.id, ratingStars: 0, ratingComment: "" } });
    render();
    expect(root.querySelectorAll(".cook-btn")).toHaveLength(1);
    expect(root.querySelector(".detail-cook-last").textContent).toContain("Hold to pick a time");
  });

  it("says when a recipe was last cooked", function () {
    setState({
      recipes: SEED_RECIPES,
      cookEvents: [{ id: "c1", recipeId: congee.id, cookedAt: Date.now() - 60000, cookedBy: "mock-user-sam" }],
      modal: { type: "detail", recipeId: congee.id, ratingStars: 0, ratingComment: "" }
    });
    render();
    expect(root.querySelector(".detail-cook-last").textContent).toContain("Last cooked today");
  });

  it("shows Change time and Undo right after logging", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: congee.id, ratingStars: 0, ratingComment: "", cookNote: { id: "c1", at: Date.now() } } });
    render();
    expect(root.querySelector(".detail-cook-note").textContent).toContain("Change time");
    expect(root.querySelector(".detail-cook-note").textContent).toContain("Undo");
  });

  it("offers quick picks and a date-time field when picking a time", function () {
    setState({ recipes: SEED_RECIPES, modal: { type: "detail", recipeId: congee.id, ratingStars: 0, ratingComment: "", cookPicker: { id: null, value: "2026-11-09T19:00" } } });
    render();
    expect(root.querySelector(".cook-picker input[type=datetime-local]").value).toBe("2026-11-09T19:00");
    expect(root.textContent).toContain("Yesterday, dinner");
  });

  it("badges the avatar once the check-in is due", function () {
    setState({ myProfile: patient({ checkinTime: "00:00" }), checkins: [] });
    render();
    expect(root.querySelector(".profile-chip .icon-badge").textContent).toBe("1");
  });

  it("does not remind members", function () {
    setState({ myProfile: patient({ role: "member", checkinTime: "00:00" }), checkins: [] });
    render();
    expect(root.querySelectorAll(".profile-chip .icon-badge")).toHaveLength(0);
  });

  it("asks with three answers and marks the one given", function () {
    setState({ modal: { type: "checkin", day: TODAY, saving: "", error: "" } });
    render();
    expect(root.querySelector(".overlay h2").textContent).toBe("How are you today?");
    var on = Array.from(root.querySelectorAll(".checkin-choice")).map(function (b) { return b.dataset.on; });
    expect(on).toEqual(["true", "false", "false"]);
  });

  it("lists what was cooked that day, and offers yesterday when it's missing", function () {
    var noon = new Date(); noon.setHours(12, 0, 0, 0);
    setState({
      recipes: SEED_RECIPES,
      cookEvents: [{ id: "c1", recipeId: congee.id, cookedAt: noon.getTime(), cookedBy: "mock-user-sam" }],
      modal: { type: "checkin", day: TODAY, saving: "", error: "" }
    });
    render();
    expect(root.querySelector(".checkin-cooked").textContent).toContain(congee.title);
    expect(root.querySelectorAll(".checkin-other")).toHaveLength(1);
  });

  it("offers Back to the account menu only when opened from there", function () {
    setState({ modal: { type: "checkin", day: TODAY, saving: "", error: "" } });
    render();
    expect(root.querySelectorAll(".overlay .back-btn")).toHaveLength(0);
    setState({ modal: { type: "checkin", day: TODAY, from: "account", saving: "", error: "" } });
    render();
    root.querySelector(".overlay .back-btn").click();
    expect(state.modal.type).toBe("account");
    expect(state.modal.view).toBe("menu");
  });

  it("asks about yesterday when opened for yesterday", function () {
    setState({ modal: { type: "checkin", day: shiftDay(TODAY, -1), saving: "", error: "" } });
    render();
    expect(root.querySelector(".overlay h2").textContent).toBe("How were you yesterday?");
  });

  it("opens today's check-in for a future or malformed day", function () {
    setState({});
    openCheckin("2999-01-01");
    expect(state.modal.day).toBe(TODAY);
    openCheckin("tomorrow");
    expect(state.modal.day).toBe(TODAY);
  });

  it("shows the reminder time and a word on notifications", function () {
    setState({ myProfile: patient({ checkinTime: "21:15" }), modal: { type: "account", view: "reminder", name: "", role: "", error: "" } });
    render();
    expect(root.querySelector(".overlay input[type=time]").value).toBe("21:15");
    expect(root.querySelectorAll(".reminder-note")).toHaveLength(1);
  });
});

describe("render — ratings are for everyone", function () {
  it("shows a member the rating form with stars and comment only", function () {
    setState({
      myProfile: { id: "mock-user-sam", email: "sam@example.com", name: "Sam Moreau", role: "member", status: "approved", isAdmin: false, joinedAt: 1 },
      uid: "mock-user-sam",
      recipes: SEED_RECIPES,
      modal: { type: "detail", recipeId: "r-congee", ratingStars: 0, ratingComment: "" }
    });
    render();
    expect(root.querySelectorAll(".star-picker")).toHaveLength(1);
    expect(root.querySelectorAll(".overlay textarea")).toHaveLength(1);
    expect(root.textContent.indexOf("tolerated")).toBe(-1);
  });
});

describe("render — guided tour", function () {
  // endTour() saves "seen" through the Backend; keep that off the network.
  function withTourDone(fn) {
    var real = Backend.setTourDone, calls = [];
    Backend.setTourDone = function (uid, at) { calls.push([uid, at]); return Promise.resolve(); };
    try { fn(calls); } finally { Backend.setTourDone = real; }
  }
  function clearLocal() {
    try { localStorage.removeItem("gg-tour-done-mock-user-alex"); } catch (e) { /* no storage */ }
  }

  it("starts at the welcome step, centred, over the app", function () {
    setState({ recipes: SEED_RECIPES });
    startTour();
    expect(root.querySelectorAll(".app")).toHaveLength(1);
    expect(root.querySelectorAll(".tour")).toHaveLength(1);
    expect(root.querySelector(".tour-title").textContent).toBe(tourSteps()[0].title);
    expect(root.querySelector(".tour-bubble").classList.contains("centered")).toBe(true);
    expect(root.querySelector(".tour-count").textContent).toBe("1 / " + tourSteps().length);
  });

  it("finds every target it points at on the page", function () {
    setState({ recipes: SEED_RECIPES });
    startTour();
    tourSteps().forEach(function (step, i) {
      goToStep(i);
      if (step.target) expect(!!root.querySelector(step.target)).toBe(true);
    });
  });

  it("opens the first recipe for the Cooked step and closes it again", function () {
    setState({ recipes: SEED_RECIPES });
    startTour();
    var cooked = tourSteps().findIndex(function (s) { return s.recipe; });
    goToStep(cooked);
    expect(state.modal.type).toBe("detail");
    expect(root.querySelectorAll('[data-tour="cooked"]')).toHaveLength(1);
    goToStep(cooked + 1);
    expect(state.modal).toBeNull();
  });

  it("falls back to a centred bubble when there are no recipes", function () {
    setState({ recipes: [] });
    startTour();
    goToStep(tourSteps().findIndex(function (s) { return s.recipe; }));
    expect(state.modal).toBeNull();
    expect(root.querySelector(".tour-bubble").classList.contains("centered")).toBe(true);
  });

  it("skipping ends it and saves it as seen", function () {
    clearLocal();
    setState({ recipes: SEED_RECIPES });
    withTourDone(function (calls) {
      startTour();
      goToStep(3);
      root.querySelector(".tour-skip").click();
      expect(state.tour).toBeNull();
      expect(root.querySelectorAll(".tour")).toHaveLength(0);
      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toBe("mock-user-alex");
      expect(state.myProfile.tourDoneAt > 0).toBe(true);
    });
    clearLocal();
  });

  it("the last step can open the daily reminder page", function () {
    clearLocal();
    setState({ recipes: SEED_RECIPES });
    withTourDone(function () {
      startTour();
      goToStep(tourSteps().length - 1);
      root.querySelector(".tour-next").click();
      expect(state.tour).toBeNull();
      expect(state.modal.type).toBe("account");
      expect(state.modal.view).toBe("reminder");
    });
    clearLocal();
  });

  it("doesn't start for a member or a patient who has seen it", function () {
    setState({ myProfile: { id: "mock-user-sam", name: "Sam", role: "member", status: "approved", joinedAt: 1 }, uid: "mock-user-sam" });
    maybeStartTour();
    expect(state.tour).toBeNull();
    setState({ myProfile: { id: "mock-user-alex", name: "Alex", role: "patient", status: "approved", joinedAt: 1, tourDoneAt: 5 } });
    maybeStartTour();
    expect(state.tour).toBeNull();
  });

  it("offers a replay in a patient's account panel", function () {
    setState({ modal: { type: "account", view: "menu", name: "", role: "", error: "" } });
    render();
    expect(root.querySelector(".overlay").textContent).toContain("Replay the tour");
    withTourDone(function () { endTour(); });
  });
});

describe("render — guided tour, Home Screen step", function () {
  it("explains adding the app to the Home Screen in a browser tab", function () {
    setState({ recipes: SEED_RECIPES });
    startTour();
    var i = tourSteps().findIndex(function (s) { return s.title === "Keep it on your Home Screen"; });
    expect(i > 0).toBe(true);
    goToStep(i);
    expect(root.querySelector(".tour-text").textContent).toContain("Home Screen");
    state.tour = null;
  });
});
