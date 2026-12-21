// The single source of truth for everything the UI draws, plus the DOM
// node it is drawn into. Modules mutate `state` directly and then call
// render() (see ui/app.js) to rebuild the view from it.

export var root = document.getElementById("root");

export var state = {
  ready: false,
  capsMissing: false,
  slowLoad: false,
  syncFailed: false,     // a live table failed to reload: what's shown may be stale
  uid: null,
  myProfile: null,       // {id, email, name, role, status, isAdmin, joinedAt}
  auth: { mode: "signin", email: "", password: "", error: "", busy: false },
  members: {},           // uid -> {name, role}
  recipes: [],           // [{id, ...data}]
  photoUrls: {},         // photoPath -> displayable URL (see boot.js)
  photoUrlsAt: 0,        // when photoUrls was last filled from scratch
  ratings: [],           // [{id, recipeId, uid, name, stars, comment}] — taste only
  shopping: [],          // [{recipeId, people, addedBy, addedAt}] — the family's list
  shoppingTidy: null,    // {source, items}: the AI-tidied list, while it still matches
  planned: [],           // [{recipeId, addedBy, addedAt}] — the "To cook" shortlist (see lib/planned.js)
  cookEvents: [],        // [{id, recipeId, cookedAt, cookedBy, ingredients, traits}] — "Cooked", counts as eaten by the patient; recipeId null once the recipe was deleted
  checkins: [],          // [{id, uid, day, state, phase}] — the patient's daily "How are you today?" (own rows only)
  ingredientMatches: [], // [{key, offId, source}] — ingredient lines the AI or an admin matched (see lib/ingredients.js)
  recipeTraits: [],      // [{recipeId, traits, basis, source}] — fatty, spicy, … per recipe (see lib/trait-sync.js)
  activePhase: null,
  phaseChoice: null,     // {phase, at}: this device's latest own phase pick (see effectivePhase)
  activeTags: {},        // tag -> true
  tagMenuOpen: false,    // tag filter dropdown
  search: "",
  modal: null,           // {type: 'onboarding'|'add'|'detail'|'account'|'shopping'|'checkin', ...}
  tour: null             // {step, recipeId}: the guided tour, while it runs (see ui/tour.js)
};
