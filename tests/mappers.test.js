// Tests for src/backend/mappers.js — the snake_case ↔ camelCase boundary.
//
// These matter more than they look: a Postgres column that is NULL arrives as
// null, and the UI assumes arrays are always arrays (it calls .indexOf and
// .join on them without guarding). The mappers are what make that assumption
// safe, so the null cases below are the point of this file.

import { describe, it, expect } from "./harness.js";
import { mapMember, mapRecipe, mapRating, mapShoppingItem, mapCookEvent, mapCheckin, mapIngredientMatch, mapRecipeTraits } from "../src/backend/mappers.js";

describe("mapMember", function () {
  it("renames the snake_case columns", function () {
    expect(mapMember({
      id: "u1", email: "a@x.org", name: "Alex", role: "patient", status: "approved", is_admin: true,
      joined_at: 1700000000000, last_phase: "moderate", last_phase_at: 5,
      current_phase: "severe", current_phase_at: 6, checkin_time: "21:30", tour_done_at: 7
    })).toEqual({
      id: "u1", email: "a@x.org", name: "Alex", role: "patient", status: "approved", isAdmin: true,
      joinedAt: 1700000000000, lastPhase: "moderate", lastPhaseAt: 5,
      currentPhase: "severe", currentPhaseAt: 6, checkinTime: "21:30", tourDoneAt: 7
    });
  });

  it("turns missing phase timestamps into 0 and a missing status into null", function () {
    var m = mapMember({ id: "u1", name: "Alex", role: "patient", last_phase_at: null, current_phase: null });
    expect(m.lastPhaseAt).toBe(0);
    expect(m.currentPhase).toBeNull();
    expect(m.currentPhaseAt).toBe(0);
    expect(m.checkinTime).toBeNull();
  });

  it("turns a missing is_admin into false", function () {
    expect(mapMember({ id: "u1", name: "Alex", role: "member", status: "pending" }).isAdmin).toBe(false);
  });

  it("passes a null last_phase through unchanged", function () {
    expect(mapMember({ id: "u1", name: "Alex", role: "member", joined_at: 1, last_phase: null }).lastPhase).toBeNull();
  });
});

describe("mapRecipe", function () {
  var row = {
    id: "r1",
    title: "Rice congee",
    phases: ["severe"],
    tags: ["Low-fiber"],
    ingredients: ["rice", "water"],
    instructions: "Simmer.",
    prep_minutes: 90,
    added_by: "u1",
    added_by_name: "Sam",
    photo_path: "u1/p.jpg",
    servings: 4,
    created_at: 1700000000000
  };

  it("maps every column to its app-side name", function () {
    expect(mapRecipe(row)).toEqual({
      id: "r1",
      title: "Rice congee",
      phases: ["severe"],
      tags: ["Low-fiber"],
      ingredients: ["rice", "water"],
      instructions: "Simmer.",
      prepMinutes: 90,
      servings: 4,
      addedBy: "u1",
      addedByName: "Sam",
      photoPath: "u1/p.jpg",
      createdAt: 1700000000000
    });
  });

  it("assumes 2 servings when the column is missing", function () {
    expect(mapRecipe({ id: "r3" }).servings).toBe(2);
  });

  it("turns a missing photo into null", function () {
    expect(mapRecipe({ id: "r2" }).photoPath).toBeNull();
  });

  it("substitutes an empty array for null phases", function () {
    expect(mapRecipe({ phases: null }).phases).toEqual([]);
  });

  it("substitutes an empty array for null tags", function () {
    expect(mapRecipe({ tags: null }).tags).toEqual([]);
  });

  it("substitutes an empty array for null ingredients", function () {
    expect(mapRecipe({ ingredients: null }).ingredients).toEqual([]);
  });

  it("substitutes an empty string for null instructions", function () {
    expect(mapRecipe({ instructions: null }).instructions).toBe("");
  });

  it("leaves a null prep time as null rather than coercing it to 0", function () {
    // The UI tests prepMinutes for truthiness to decide whether to show
    // "· 20 min", so 0 and null must not become each other.
    expect(mapRecipe({ prep_minutes: null }).prepMinutes).toBeNull();
  });
});

describe("mapRating", function () {
  it("maps recipe_id to recipeId and keeps the rest", function () {
    expect(mapRating({
      id: "rt1", recipe_id: "r1", uid: "u1", name: "Alex",
      stars: 4, comment: "ok", created_at: 1700000000000
    })).toEqual({
      id: "rt1", recipeId: "r1", uid: "u1", name: "Alex",
      stars: 4, comment: "ok", createdAt: 1700000000000
    });
  });
});

describe("mapShoppingItem", function () {
  it("renames the snake_case columns", function () {
    expect(mapShoppingItem({ recipe_id: "r1", people: 3, added_by: "u1", added_at: 5, left_out: ["salt"] }))
      .toEqual({ recipeId: "r1", people: 3, addedBy: "u1", addedAt: 5, leftOut: ["salt"] });
  });

  it("leaves nothing out on a row from before migrate-011", function () {
    expect(mapShoppingItem({ recipe_id: "r1", people: 3, added_by: "u1", added_at: 5 }).leftOut).toEqual([]);
  });
});

describe("mapCookEvent", function () {
  it("renames the snake_case columns", function () {
    expect(mapCookEvent({ id: "c1", recipe_id: "r1", cooked_at: 100, cooked_by: "u1", ingredients: ["1 onion"], traits: ["fatty"], created_at: 101 }))
      .toEqual({ id: "c1", recipeId: "r1", cookedAt: 100, cookedBy: "u1", ingredients: ["1 onion"], traits: ["fatty"], createdAt: 101 });
  });

  it("keeps \"traits not estimated yet\" (null) apart from \"no traits\" ([])", function () {
    expect(mapCookEvent({ id: "c1", recipe_id: "r1", cooked_at: 1, traits: null }).traits).toBe(null);
    expect(mapCookEvent({ id: "c1", recipe_id: "r1", cooked_at: 1 }).traits).toBe(null);
    expect(mapCookEvent({ id: "c1", recipe_id: "r1", cooked_at: 1, traits: [] }).traits).toEqual([]);
  });

  it("turns a missing ingredient snapshot into an empty list", function () {
    expect(mapCookEvent({ id: "c1", recipe_id: "r1", cooked_at: 1, ingredients: null }).ingredients).toEqual([]);
  });
});

describe("mapCheckin", function () {
  it("renames the snake_case columns and keeps a missing phase as null", function () {
    expect(mapCheckin({ id: "k1", uid: "u1", day: "2026-11-10", state: "poor", phase: null, created_at: 5 }))
      .toEqual({ id: "k1", uid: "u1", day: "2026-11-10", state: "poor", phase: null, createdAt: 5 });
  });
});

describe("mapRecipeTraits", function () {
  it("renames the snake_case columns", function () {
    expect(mapRecipeTraits({ recipe_id: "r1", traits: ["spicy"], basis: "abc", source: "llm", updated_by: "u1", updated_at: 5 }))
      .toEqual({ recipeId: "r1", traits: ["spicy"], basis: "abc", source: "llm", updatedBy: "u1", updatedAt: 5 });
  });
});

describe("mapIngredientMatch", function () {
  it("renames the snake_case columns and keeps \"no ingredient\" as null", function () {
    expect(mapIngredientMatch({ key: "to serve", off_id: null, source: "manual", updated_by: "u1", updated_at: 5 }))
      .toEqual({ key: "to serve", offId: null, source: "manual", updatedBy: "u1", updatedAt: 5 });
  });
});
