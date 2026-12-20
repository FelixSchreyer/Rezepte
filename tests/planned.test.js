// Tests for src/lib/planned.js — which recipes the "To cook" shelf shows.

import { describe, it, expect } from "./harness.js";
import { plannedRecipes } from "../src/lib/planned.js";

var A = { id: "a", title: "A" };
var B = { id: "b", title: "B" };
function ids(list) { return list.map(function (r) { return r.id; }); }

describe("plannedRecipes", function () {
  it("lists planned recipes, oldest first", function () {
    var planned = [{ recipeId: "b", addedAt: 20 }, { recipeId: "a", addedAt: 10 }];
    expect(ids(plannedRecipes(planned, [], [A, B]))).toEqual(["a", "b"]);
  });

  it("hides a recipe cooked at or after it was planned", function () {
    var planned = [{ recipeId: "a", addedAt: 10 }, { recipeId: "b", addedAt: 10 }];
    var cooked = [{ recipeId: "a", cookedAt: 10 }, { recipeId: "b", cookedAt: 5 }];
    expect(ids(plannedRecipes(planned, cooked, [A, B]))).toEqual(["b"]);
  });

  it("shows it again once that Cooked is undone (the event is gone)", function () {
    var planned = [{ recipeId: "a", addedAt: 10 }];
    expect(ids(plannedRecipes(planned, [{ recipeId: "a", cookedAt: 30 }], [A]))).toEqual([]);
    expect(ids(plannedRecipes(planned, [], [A]))).toEqual(["a"]);
  });

  it("goes by the latest Cooked of a recipe", function () {
    var planned = [{ recipeId: "a", addedAt: 10 }];
    var cooked = [{ recipeId: "a", cookedAt: 30 }, { recipeId: "a", cookedAt: 2 }];
    expect(ids(plannedRecipes(planned, cooked, [A]))).toEqual([]);
  });

  it("skips entries whose recipe is gone", function () {
    expect(ids(plannedRecipes([{ recipeId: "x", addedAt: 1 }], [], [A]))).toEqual([]);
  });
});
