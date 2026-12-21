// Contract tests for src/backend/mock.js.
//
// The mock is only useful if it behaves like supabase.js, so these assert the
// contract rather than the implementation: promises everywhere, camelCase
// objects out, and the rules db/schema.sql enforces in Postgres but the mock
// has to enforce by hand — unique (recipe_id, uid), new members start
// pending, and only admins may change someone's status.
//
// The suite writes to the same localStorage key the mock uses, so it snapshots
// and restores it — running the tests will not wipe mock data you were
// working with in another tab.

import { describe, it, expect, beforeAll, afterAll } from "./harness.js";
import { MockBackend } from "../src/backend/mock.js";
import { SEED_RECIPES, SEED_PASSWORD } from "../src/backend/seed.js";

var STORE_KEY = "gut-and-grain-mock-v2";
var ALEX = "mock-user-alex";
var saved = null;

function reset() {
  window.localStorage.removeItem(STORE_KEY);
}

describe("MockBackend — session", function () {
  beforeAll(function () {
    saved = window.localStorage.getItem(STORE_KEY);
    reset();
  });

  it("connects successfully", async function () {
    var res = await MockBackend.connect();
    expect(res.ok).toBe(true);
  });

  it("starts signed out", async function () {
    expect(await MockBackend.getUid()).toBeNull();
  });

  it("signs in a seeded account with the right password", async function () {
    var res = await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
    expect(res.uid).toBe(ALEX);
    expect(await MockBackend.getUid()).toBe(ALEX);
  });

  it("ignores case and surrounding spaces in the email", async function () {
    var res = await MockBackend.signIn("  Alex@Example.com ", SEED_PASSWORD);
    expect(res.uid).toBe(ALEX);
  });

  it("refuses a wrong password", async function () {
    await MockBackend.signOut();
    var res = await MockBackend.signIn("alex@example.com", "nope");
    expect(res.error).toBe("invalid");
    expect(await MockBackend.getUid()).toBeNull();
  });

  it("signs out", async function () {
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
    await MockBackend.signOut();
    expect(await MockBackend.getUid()).toBeNull();
  });

  it("creates an account and signs straight into it", async function () {
    var res = await MockBackend.signUp("new@example.com", "secret1");
    expect(typeof res.uid).toBe("string");
    expect(await MockBackend.getUid()).toBe(res.uid);
  });

  it("refuses a second account for the same email", async function () {
    expect((await MockBackend.signUp("alex@example.com", "secret1")).error).toBe("exists");
  });

  it("refuses a password shorter than 6 characters", async function () {
    expect((await MockBackend.signUp("short@example.com", "12345")).error).toBe("weak");
  });
});

describe("MockBackend — profiles", function () {
  beforeAll(reset);

  it("creates a new member as pending, never admin, with the account's email", async function () {
    var uid = (await MockBackend.signUp("jo@example.com", "secret1")).uid;
    await MockBackend.createProfile(uid, { name: "Jo", role: "member", joinedAt: 42 });
    var p = await MockBackend.fetchProfile(uid);
    expect(p).toEqual({
      id: uid, email: "jo@example.com", name: "Jo", role: "member",
      status: "pending", isAdmin: false, joinedAt: 42, lastPhase: null,
      lastPhaseAt: 0, currentPhase: null, currentPhaseAt: 0, checkinTime: null, tourDoneAt: 0
    });
  });

  it("refuses to create a second row for the same person", async function () {
    var failed = false;
    try { await MockBackend.createProfile(ALEX, { name: "Alex", role: "patient", joinedAt: 1 }); }
    catch (e) { failed = true; }
    expect(failed).toBe(true);
  });

  it("updates name and role but nothing else", async function () {
    await MockBackend.saveFilterState(ALEX, { lastPhase: "rebuilding" });
    await MockBackend.saveProfile(ALEX, { name: "Alex M.", role: "member", status: "approved", isAdmin: false });
    var p = await MockBackend.fetchProfile(ALEX);
    expect(p.name).toBe("Alex M.");
    expect(p.role).toBe("member");
    expect(p.isAdmin).toBe(true);
    expect(p.lastPhase).toBe("rebuilding");
  });
});

describe("MockBackend — member status", function () {
  beforeAll(reset);

  var JORDAN = "mock-user-jordan";
  var SAM = "mock-user-sam";

  async function attempt(fn) {
    try { await fn(); return true; } catch (e) { return false; }
  }

  it("lets an admin approve a pending member", async function () {
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
    await MockBackend.setMemberStatus(JORDAN, "approved");
    expect((await MockBackend.fetchProfile(JORDAN)).status).toBe("approved");
  });

  it("lets an admin take access away again", async function () {
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
    await MockBackend.setMemberStatus(JORDAN, "rejected");
    expect((await MockBackend.fetchProfile(JORDAN)).status).toBe("rejected");
  });

  it("refuses a non-admin", async function () {
    await MockBackend.signIn("sam@example.com", SEED_PASSWORD);
    expect(await attempt(function () { return MockBackend.setMemberStatus(JORDAN, "approved"); })).toBe(false);
  });

  it("refuses an admin changing their own status", async function () {
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
    expect(await attempt(function () { return MockBackend.setMemberStatus(ALEX, "rejected"); })).toBe(false);
  });

  it("refuses an unknown status", async function () {
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
    expect(await attempt(function () { return MockBackend.setMemberStatus(SAM, "pending"); })).toBe(false);
  });

  it("refuses when signed out", async function () {
    await MockBackend.signOut();
    expect(await attempt(function () { return MockBackend.setMemberStatus(JORDAN, "approved"); })).toBe(false);
  });
});

describe("MockBackend — filter state and phase status", function () {
  beforeAll(reset);

  it("saves the last phase and when it was picked on the profile", async function () {
    await MockBackend.saveFilterState(ALEX, { lastPhase: "moderate", lastPhaseAt: 123 });
    var p = await MockBackend.fetchProfile(ALEX);
    expect(p.lastPhase).toBe("moderate");
    expect(p.lastPhaseAt).toBe(123);
  });

  it("goes back to null when the phase filter is cleared", async function () {
    await MockBackend.saveFilterState(ALEX, { lastPhase: null, lastPhaseAt: 124 });
    expect((await MockBackend.fetchProfile(ALEX)).lastPhase).toBeNull();
  });

  it("shares a patient's status with every members subscriber", async function () {
    var got = [];
    var off = MockBackend.onMembers(function (rows) { got = rows; });
    await MockBackend.setPhaseStatus(ALEX, "severe", 456);
    off();
    var alex = got.filter(function (m) { return m.id === ALEX; })[0];
    expect(alex.currentPhase).toBe("severe");
    expect(alex.currentPhaseAt).toBe(456);
  });

  it("leaves the filter alone when the status changes", async function () {
    await MockBackend.saveFilterState(ALEX, { lastPhase: "remission", lastPhaseAt: 500 });
    await MockBackend.setPhaseStatus(ALEX, "moderate", 600);
    expect((await MockBackend.fetchProfile(ALEX)).lastPhase).toBe("remission");
  });
});

describe("MockBackend — recipes", function () {
  beforeAll(reset);

  it("delivers the seed recipes to a subscriber", async function () {
    var got = null;
    var off = MockBackend.onRecipes(function (rows) { got = rows; });
    await MockBackend.addRecipe({
      title: "Probe", phases: ["remission"], tags: ["Keto"],
      ingredients: ["x"], instructions: "", prepMinutes: null,
      addedBy: ALEX, addedByName: "Alex", createdAt: 1
    });
    off();
    expect(got.length).toBe(SEED_RECIPES.length + 1);
  });

  it("gives a new recipe an id", async function () {
    var got = [];
    var off = MockBackend.onRecipes(function (rows) { got = rows; });
    await MockBackend.addRecipe({
      title: "Needs an id", phases: ["remission"], tags: ["Keto"],
      ingredients: ["x"], instructions: "", prepMinutes: null,
      addedBy: ALEX, addedByName: "Alex", createdAt: 2
    });
    off();
    var added = got.filter(function (r) { return r.title === "Needs an id"; })[0];
    expect(typeof added.id).toBe("string");
  });

  it("stops calling a subscriber after unsubscribe", async function () {
    var calls = 0;
    var off = MockBackend.onRecipes(function () { calls++; });
    await MockBackend.addRecipe({
      title: "Before", phases: ["remission"], tags: ["Keto"], ingredients: ["x"],
      instructions: "", prepMinutes: null, addedBy: ALEX, addedByName: "Alex", createdAt: 3
    });
    var seen = calls;
    off();
    await MockBackend.addRecipe({
      title: "After", phases: ["remission"], tags: ["Keto"], ingredients: ["x"],
      instructions: "", prepMinutes: null, addedBy: ALEX, addedByName: "Alex", createdAt: 4
    });
    expect(calls).toBe(seen);
  });

  it("delivers the current rows again on refresh()", async function () {
    var calls = 0;
    var off = MockBackend.onRecipes(function () { calls++; });
    await MockBackend.photoUrls([]);   // one mock round trip: the initial delivery
    var seen = calls;
    await MockBackend.refresh();
    off();
    expect(calls).toBe(seen + 1);
  });

  it("reports a healthy sync after refresh()", async function () {
    var reported = null;
    MockBackend.onSyncState(function (ok) { reported = ok; });
    await MockBackend.refresh();
    MockBackend.onSyncState(function () {});
    expect(reported).toBe(true);
  });
});

describe("MockBackend — photos", function () {
  beforeAll(reset);

  function jpeg() { return new Blob(["not really a jpeg"], { type: "image/jpeg" }); }

  it("stores an upload under the uploader's folder", async function () {
    var path = await MockBackend.uploadPhoto(ALEX, jpeg());
    expect(path.indexOf(ALEX + "/")).toBe(0);
  });

  it("returns a displayable URL for an uploaded path, and nothing for unknown ones", async function () {
    var path = await MockBackend.uploadPhoto(ALEX, jpeg());
    var urls = await MockBackend.photoUrls([path, "nobody/missing.jpg"]);
    expect(urls[path].indexOf("data:image/jpeg")).toBe(0);
    expect(urls["nobody/missing.jpg"]).toBe(undefined);
  });

  it("attaches a photo to an existing recipe", async function () {
    var got = [];
    var off = MockBackend.onRecipes(function (rows) { got = rows; });
    var path = await MockBackend.uploadPhoto(ALEX, jpeg());
    await MockBackend.setRecipePhoto("r-congee", path);
    off();
    expect(got.filter(function (r) { return r.id === "r-congee"; })[0].photoPath).toBe(path);
  });

  it("removes the photo a new one replaces", async function () {
    var first = await MockBackend.uploadPhoto(ALEX, jpeg());
    await MockBackend.setRecipePhoto("r-congee", first);
    var second = await MockBackend.uploadPhoto(ALEX, jpeg());
    await MockBackend.setRecipePhoto("r-congee", second);
    var urls = await MockBackend.photoUrls([first, second]);
    expect(urls[first]).toBe(undefined);
    expect(urls[second].indexOf("data:image/jpeg")).toBe(0);
  });

  it("keeps a replaced photo another recipe still uses", async function () {
    var shared = await MockBackend.uploadPhoto(ALEX, jpeg());
    await MockBackend.setRecipePhoto("r-congee", shared);
    await MockBackend.setRecipePhoto("r-oats", shared);
    await MockBackend.setRecipePhoto("r-congee", await MockBackend.uploadPhoto(ALEX, jpeg()));
    expect((await MockBackend.photoUrls([shared]))[shared].indexOf("data:image/jpeg")).toBe(0);
  });

  it("saves a photo path given with a new recipe", async function () {
    var got = [];
    var off = MockBackend.onRecipes(function (rows) { got = rows; });
    await MockBackend.addRecipe({
      title: "With photo", phases: ["remission"], tags: ["Keto"], ingredients: ["x"],
      instructions: "", prepMinutes: null, addedBy: ALEX, addedByName: "Alex",
      photoPath: ALEX + "/x.jpg", createdAt: 7
    });
    off();
    expect(got.filter(function (r) { return r.title === "With photo"; })[0].photoPath).toBe(ALEX + "/x.jpg");
  });

  it("edits a recipe but keeps who added it, when, and its photo", async function () {
    var got = [];
    var off = MockBackend.onRecipes(function (rows) { got = rows; });
    await MockBackend.photoUrls([]);   // one mock round trip, so `got` is filled
    var before = got.filter(function (r) { return r.id === "r-congee"; })[0];
    await MockBackend.updateRecipe("r-congee", {
      title: "Edited congee", phases: ["moderate", "rebuilding", "transition", "remission"], tags: ["Lunch"],
      ingredients: ["rice"], instructions: "Simmer.", prepMinutes: 30, servings: 4
    });
    off();
    var after = got.filter(function (r) { return r.id === "r-congee"; })[0];
    expect(after.title).toBe("Edited congee");
    expect(after.phases).toEqual(["moderate", "rebuilding", "transition", "remission"]);
    expect(after.tags).toEqual(["Lunch"]);
    expect(after.servings).toBe(4);
    expect(after.addedBy).toBe(before.addedBy);
    expect(after.createdAt).toBe(before.createdAt);
    expect(after.photoPath).toBe(before.photoPath);
  });

  it("rejects editing a recipe that doesn't exist", async function () {
    var failed = false;
    try { await MockBackend.updateRecipe("no-such-recipe", { title: "x", phases: ["remission"], tags: ["x"], ingredients: ["x"] }); }
    catch (e) { failed = true; }
    expect(failed).toBe(true);
  });
});

describe("MockBackend — quick fill", function () {
  it("answers in the shape the Edge Function returns", async function () {
    var res = await MockBackend.structureRecipe("Rice congee\n200 g rice\n1 chicken breast\nSimmer for 60 minutes.", ["Low-fiber"]);
    expect(res.title).toBe("Rice congee");
    expect(res.ingredients).toEqual(["200 g rice", "1 chicken breast"]);
    expect(res.steps).toEqual(["Simmer for 60 minutes."]);
    expect(res.instructions).toBe("Simmer for 60 minutes.");
    expect(res.prepMinutes).toBe(60);
    expect(res.tags).toEqual([]);
  });

  it("answers a photos-only request with a filled sample", async function () {
    var res = await MockBackend.structureRecipe("", [], [new Blob(["x"], { type: "image/jpeg" })]);
    expect(res.ingredients.length > 0).toBe(true);
    expect(res.steps.length > 0).toBe(true);
    expect(typeof res.instructions).toBe("string");
  });

  it("only suggests tags from the list it was given", async function () {
    var res = await MockBackend.structureRecipe("Keto bowl, gluten-free\n- 2 eggs", ["Keto", "Gluten-free", "Low-fiber"]);
    expect(res.tags).toEqual(["Keto", "Gluten-free"]);
  });
});

describe("MockBackend — shopping list", function () {
  beforeAll(reset);

  async function rows(fn) {
    var got = [];
    var off = MockBackend.onShopping(function (r) { got = r; });
    await fn();
    off();
    return got;
  }

  it("starts empty", async function () {
    expect(await rows(function () { return Promise.resolve(); })).toEqual([]);
  });

  it("adds a recipe once and updates its people on a second add", async function () {
    var got = await rows(async function () {
      await MockBackend.setShoppingPeople("r-congee", 2, ALEX);
      await MockBackend.setShoppingPeople("r-congee", 4, ALEX);
    });
    expect(got).toHaveLength(1);
    expect(got[0].people).toBe(4);
  });

  it("stores what was left out on adding, and keeps it when the people change", async function () {
    var got = await rows(async function () {
      await MockBackend.setShoppingPeople("r-oats", 2, ALEX, ["salt"]);
      await MockBackend.setShoppingPeople("r-oats", 3, ALEX);
    });
    var oats = got.filter(function (r) { return r.recipeId === "r-oats"; })[0];
    expect(oats.people).toBe(3);
    expect(oats.leftOut).toEqual(["salt"]);
  });

  it("removes one recipe", async function () {
    var got = await rows(async function () {
      await MockBackend.setShoppingPeople("r-oats", 2, ALEX);
      await MockBackend.removeFromShopping("r-congee");
    });
    expect(got.map(function (r) { return r.recipeId; })).toEqual(["r-oats"]);
  });

  it("clears the whole list", async function () {
    var got = await rows(function () { return MockBackend.clearShopping(); });
    expect(got).toEqual([]);
  });
});

describe("MockBackend — To cook shortlist", function () {
  beforeAll(reset);

  async function rows(fn) {
    var got = [];
    var off = MockBackend.onPlanned(function (r) { got = r; });
    await fn();
    off();
    return got;
  }

  it("adds a recipe once, restarting added_at on a second add", async function () {
    var first = await rows(function () { return MockBackend.addPlanned("r-congee", ALEX); });
    var got = await rows(async function () {
      await new Promise(function (r) { setTimeout(r, 5); });
      await MockBackend.addPlanned("r-congee", ALEX);
    });
    expect(got).toHaveLength(1);
    expect(got[0].recipeId).toBe("r-congee");
    expect(got[0].addedAt > first[0].addedAt).toBe(true);
  });

  it("is left alone when the shopping list is cleared", async function () {
    var got = await rows(function () { return MockBackend.clearShopping(); });
    expect(got.map(function (r) { return r.recipeId; })).toEqual(["r-congee"]);
  });

  it("removes one recipe", async function () {
    var got = await rows(function () { return MockBackend.removePlanned("r-congee"); });
    expect(got).toEqual([]);
  });
});

describe("MockBackend — deleting recipes", function () {
  beforeAll(reset);

  // Current rows of a table, after one mock round trip.
  async function current(subscribe) {
    var got = [];
    var off = subscribe(function (r) { got = r; });
    await MockBackend.photoUrls([]);
    off();
    return got;
  }
  function ids(rows, key) { return rows.map(function (r) { return r[key || "id"]; }); }
  function jpeg() { return new Blob(["not really a jpeg"], { type: "image/jpeg" }); }

  it("refuses a member who didn't add the recipe", async function () {
    await MockBackend.signIn("robin@example.com", SEED_PASSWORD);
    var failed = false;
    try { await MockBackend.deleteRecipe("r-congee"); } catch (e) { failed = true; }   // Sam's
    expect(failed).toBe(true);
    expect(ids(await current(MockBackend.onRecipes))).toContain("r-congee");
  });

  it("lets whoever added it delete it, with its ratings and shopping entry", async function () {
    await MockBackend.signIn("sam@example.com", SEED_PASSWORD);
    await MockBackend.setShoppingPeople("r-broth", 2, "mock-user-sam");
    await MockBackend.addPlanned("r-broth", "mock-user-sam");
    await MockBackend.deleteRecipe("r-broth");   // Sam's own
    expect(ids(await current(MockBackend.onRecipes)).indexOf("r-broth")).toBe(-1);
    expect(ids(await current(MockBackend.onRatings), "recipeId").indexOf("r-broth")).toBe(-1);
    expect(ids(await current(MockBackend.onShopping), "recipeId").indexOf("r-broth")).toBe(-1);
    expect(ids(await current(MockBackend.onPlanned), "recipeId").indexOf("r-broth")).toBe(-1);
  });

  it("lets an admin delete anyone's recipe", async function () {
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);   // admin in the seed
    await MockBackend.deleteRecipe("r-squash");   // Robin's
    expect(ids(await current(MockBackend.onRecipes)).indexOf("r-squash")).toBe(-1);
  });

  it("removes the deleted recipe's photo", async function () {
    var path = await MockBackend.uploadPhoto(ALEX, jpeg());
    await MockBackend.setRecipePhoto("r-oats", path);   // Alex's
    await MockBackend.deleteRecipe("r-oats");
    expect(await MockBackend.photoUrls([path])).toEqual({});
  });
});

describe("MockBackend — ratings", function () {
  beforeAll(reset);

  function ratingData(over) {
    var base = { name: "Alex Moreau", stars: 4, comment: "", createdAt: 10 };
    Object.keys(over || {}).forEach(function (k) { base[k] = over[k]; });
    return base;
  }

  it("adds a rating for a previously unrated recipe", async function () {
    var got = [];
    var off = MockBackend.onRatings(function (rows) { got = rows; });
    await MockBackend.upsertRating("r-stirfry", ALEX, ratingData({ stars: 5 }));
    off();
    var mine = got.filter(function (r) { return r.recipeId === "r-stirfry"; });
    expect(mine).toHaveLength(1);
  });

  it("updates in place on a second rating from the same person", async function () {
    var got = [];
    var off = MockBackend.onRatings(function (rows) { got = rows; });
    await MockBackend.upsertRating("r-stirfry", ALEX, ratingData({ stars: 5 }));
    await MockBackend.upsertRating("r-stirfry", ALEX, ratingData({ stars: 2, comment: "changed my mind" }));
    off();
    var mine = got.filter(function (r) { return r.recipeId === "r-stirfry" && r.uid === ALEX; });
    expect(mine).toHaveLength(1);
    expect(mine[0].stars).toBe(2);
    expect(mine[0].comment).toBe("changed my mind");
  });

  it("keeps ratings from different people on the same recipe separate", async function () {
    var got = [];
    var off = MockBackend.onRatings(function (rows) { got = rows; });
    await MockBackend.upsertRating("r-stirfry", ALEX, ratingData({ stars: 5 }));
    await MockBackend.upsertRating("r-stirfry", "mock-user-sam", ratingData({ name: "Sam", stars: 3 }));
    off();
    var mine = got.filter(function (r) { return r.recipeId === "r-stirfry"; });
    expect(mine).toHaveLength(2);
  });
});

describe("MockBackend — cooked and check-ins", function () {
  beforeAll(async function () {
    reset();
    await MockBackend.connect();
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
  });

  it("logs a cook event and hands back its id", async function () {
    var got = [];
    var off = MockBackend.onCookEvents(function (rows) { got = rows; });
    var id = await MockBackend.addCookEvent("r-congee", ALEX, 1000);
    off();
    var ev = got.filter(function (c) { return c.id === id; })[0];
    expect(ev.recipeId).toBe("r-congee");
    expect(ev.cookedAt).toBe(1000);
    expect(ev.cookedBy).toBe(ALEX);
  });

  it("keeps the ingredient lines as they were when cooked", async function () {
    var got = [];
    var off = MockBackend.onCookEvents(function (rows) { got = rows; });
    var id = await MockBackend.addCookEvent("r-congee", ALEX, 1000, ["1 onion", "200 g rice"]);
    var recipe = SEED_RECIPES.filter(function (r) { return r.id === "r-congee"; })[0];
    await MockBackend.updateRecipe("r-congee", Object.assign({}, recipe, { ingredients: ["200 g rice"] }));
    off();
    expect(got.filter(function (c) { return c.id === id; })[0].ingredients).toEqual(["1 onion", "200 g rice"]);
  });

  it("keeps one ingredient match per key, the latest winning", async function () {
    var got = [];
    var off = MockBackend.onIngredientMatches(function (rows) { got = rows; });
    await MockBackend.saveIngredientMatches([{ key: "scallion", offId: "en:onion", source: "llm" }], ALEX);
    await MockBackend.saveIngredientMatches([{ key: "scallion", offId: "en:spring-onion", source: "manual" }], ALEX);
    off();
    var mine = got.filter(function (m) { return m.key === "scallion"; });
    expect(mine).toHaveLength(1);
    expect(mine[0].offId).toBe("en:spring-onion");
    expect(mine[0].source).toBe("manual");
  });

  it("keeps the dish traits as they were when cooked, null when not known", async function () {
    var got = [];
    var off = MockBackend.onCookEvents(function (rows) { got = rows; });
    var a = await MockBackend.addCookEvent("r-congee", ALEX, 1000, ["200 g rice"], ["fatty"]);
    var b = await MockBackend.addCookEvent("r-congee", ALEX, 1000, ["200 g rice"]);
    off();
    expect(got.filter(function (c) { return c.id === a; })[0].traits).toEqual(["fatty"]);
    expect(got.filter(function (c) { return c.id === b; })[0].traits).toBe(null);
  });

  it("keeps one traits row per recipe, the latest winning", async function () {
    var got = [];
    var off = MockBackend.onRecipeTraits(function (rows) { got = rows; });
    await MockBackend.saveRecipeTraits([{ recipeId: "r-congee", traits: ["fatty"], basis: "x", source: "llm" }], ALEX);
    await MockBackend.saveRecipeTraits([{ recipeId: "r-congee", traits: [], basis: "x", source: "manual" }], ALEX);
    off();
    var mine = got.filter(function (t) { return t.recipeId === "r-congee"; });
    expect(mine).toHaveLength(1);
    expect(mine[0].traits).toEqual([]);
    expect(mine[0].source).toBe("manual");
  });

  it("estimates dish traits only from the given list", async function () {
    var res = await MockBackend.classifyDishes(
      [{ id: "r1", title: "Chili con carne", ingredients: ["1 chili", "200 g beans"], steps: "" }],
      [{ id: "spicy", hint: "" }]);
    expect(res).toEqual([{ id: "r1", traits: ["spicy"] }]);
  });

  it("answers an ingredient match with a candidate index", async function () {
    var res = await MockBackend.matchIngredients([{ key: "scallion", candidates: ["spring onion", "onion"] }, { key: "x", candidates: [] }]);
    expect(res).toEqual([{ key: "scallion", choice: 0 }, { key: "x", choice: -1 }]);
  });

  it("moves and removes your own cook event", async function () {
    var got = [];
    var off = MockBackend.onCookEvents(function (rows) { got = rows; });
    var id = await MockBackend.addCookEvent("r-congee", ALEX, 1000);
    await MockBackend.moveCookEvent(id, 2000);
    expect(got.filter(function (c) { return c.id === id; })[0].cookedAt).toBe(2000);
    await MockBackend.deleteCookEvent(id);
    off();
    expect(got.filter(function (c) { return c.id === id; })).toHaveLength(0);
  });

  it("refuses to move someone else's cook event", async function () {
    var id = await MockBackend.addCookEvent("r-congee", "mock-user-sam", 1000);
    var failed = false;
    try { await MockBackend.moveCookEvent(id, 5); } catch (e) { failed = true; }
    expect(failed).toBe(true);
  });

  it("keeps one check-in per person and day, the latest answer winning", async function () {
    var got = [];
    var off = MockBackend.onCheckins(function (rows) { got = rows; });
    await MockBackend.saveCheckin(ALEX, "2026-11-10", "good", "moderate");
    await MockBackend.saveCheckin(ALEX, "2026-11-10", "poor", "moderate");
    await MockBackend.saveCheckin(ALEX, "2026-11-09", "medium", null);
    off();
    var mine = got.filter(function (c) { return c.uid === ALEX; });
    expect(mine).toHaveLength(2);
    expect(mine.filter(function (c) { return c.day === "2026-11-10"; })[0].state).toBe("poor");
  });

  it("shows check-ins to their author only", async function () {
    await MockBackend.saveCheckin(ALEX, "2026-11-12", "good", null);
    await MockBackend.signIn("sam@example.com", SEED_PASSWORD);
    await MockBackend.saveCheckin("mock-user-sam", "2026-11-12", "medium", null);
    var got = [];
    var off = MockBackend.onCheckins(function (rows) { got = rows; });
    await MockBackend.refresh();
    off();
    expect(got.filter(function (c) { return c.uid === ALEX; })).toHaveLength(0);
    expect(got.filter(function (c) { return c.uid === "mock-user-sam"; })).toHaveLength(1);
    await MockBackend.signIn("alex@example.com", SEED_PASSWORD);
  });

  it("saves the reminder time on the member", async function () {
    await MockBackend.setCheckinTime(ALEX, "21:30");
    expect((await MockBackend.fetchProfile(ALEX)).checkinTime).toBe("21:30");
  });

  it("remembers when the guided tour was done", async function () {
    await MockBackend.setTourDone(ALEX, 4242);
    expect((await MockBackend.fetchProfile(ALEX)).tourDoneAt).toBe(4242);
  });

  it("keeps a deleted recipe's cook events, without the link to it", async function () {
    var got = [];
    var off = MockBackend.onCookEvents(function (rows) { got = rows; });
    var id = await MockBackend.addCookEvent("r-eggs", ALEX, 1000, ["2 eggs"], ["fatty"]);
    await MockBackend.deleteRecipe("r-eggs");
    off();
    var ev = got.filter(function (c) { return c.id === id; })[0];
    expect(ev.recipeId).toBe(null);
    expect(ev.ingredients).toEqual(["2 eggs"]);
    expect(ev.traits).toEqual(["fatty"]);
  });
});

describe("MockBackend — shape of returned rows", function () {
  beforeAll(reset);

  it("returns recipes in camelCase, like the Supabase mappers do", async function () {
    var got = [];
    var off = MockBackend.onRecipes(function (rows) { got = rows; });
    await MockBackend.addRecipe({
      title: "Shape check", phases: ["remission"], tags: ["Keto"], ingredients: ["x"],
      instructions: "", prepMinutes: 20, addedBy: ALEX, addedByName: "Alex", createdAt: 5
    });
    off();
    var r = got.filter(function (x) { return x.title === "Shape check"; })[0];
    expect(r.prepMinutes).toBe(20);
    expect(r.addedByName).toBe("Alex");
    expect(r.prep_minutes).toBe(undefined);
  });

  it("returns ratings with recipeId, not recipe_id", async function () {
    var got = [];
    var off = MockBackend.onRatings(function (rows) { got = rows; });
    await MockBackend.upsertRating("r-oats", ALEX, { name: "Alex", stars: 1, comment: "", createdAt: 6 });
    off();
    var rt = got.filter(function (r) { return r.recipeId === "r-oats" && r.uid === ALEX; })[0];
    expect(typeof rt.recipeId).toBe("string");
    expect(rt.recipe_id).toBe(undefined);
  });

  afterAll(function () {
    // Put back whatever the developer had before the suite ran.
    if (saved === null) window.localStorage.removeItem(STORE_KEY);
    else window.localStorage.setItem(STORE_KEY, saved);
  });
});
