// The "To cook" shortlist: recipes added to the shopping list that nobody
// has cooked since. Pure: no state, no DOM.
//
// Cooking doesn't delete the entry; it is hidden here instead, by any
// "Cooked" at or after the moment the recipe went on the list. So Undo on
// the Cooked note brings it straight back, and a Cooked tapped on another
// device counts too.

export function plannedRecipes(planned, cookEvents, recipes) {
  var byId = {};
  (recipes || []).forEach(function (r) { byId[r.id] = r; });
  var lastCooked = {};
  (cookEvents || []).forEach(function (c) {
    if (!(c.cookedAt <= lastCooked[c.recipeId])) lastCooked[c.recipeId] = c.cookedAt;
  });
  return (planned || [])
    .filter(function (p) {
      return byId[p.recipeId] && !(lastCooked[p.recipeId] >= p.addedAt);
    })
    .slice()
    .sort(function (a, b) { return a.addedAt - b.addedAt; })
    .map(function (p) { return byId[p.recipeId]; });
}
