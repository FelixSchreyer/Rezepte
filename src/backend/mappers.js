// Translation between Postgres rows (snake_case, nullable columns) and the
// camelCase objects the rest of the app works with.
//
// These live outside supabase.js so they can be unit-tested without a client,
// and so the shape of an app-side object is documented in exactly one place.

export function mapMember(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    isAdmin: !!row.is_admin,
    joinedAt: row.joined_at,
    lastPhase: row.last_phase,
    lastPhaseAt: row.last_phase_at || 0,
    currentPhase: row.current_phase || null,
    currentPhaseAt: row.current_phase_at || 0,
    checkinTime: row.checkin_time || null,
    tourDoneAt: row.tour_done_at || 0
  };
}

export function mapRecipe(row) {
  return {
    id: row.id,
    title: row.title,
    phases: row.phases || [],
    tags: row.tags || [],
    ingredients: row.ingredients || [],
    instructions: row.instructions || "",
    prepMinutes: row.prep_minutes,
    servings: row.servings || 2,
    addedBy: row.added_by,
    addedByName: row.added_by_name,
    photoPath: row.photo_path || null,
    createdAt: row.created_at
  };
}

export function mapShoppingItem(row) {
  return {
    recipeId: row.recipe_id,
    people: row.people,
    addedBy: row.added_by,
    addedAt: row.added_at,
    leftOut: row.left_out || []
  };
}

export function mapPlanned(row) {
  return {
    recipeId: row.recipe_id,
    addedBy: row.added_by,
    addedAt: row.added_at
  };
}

export function mapRating(row) {
  return {
    id: row.id,
    recipeId: row.recipe_id,
    uid: row.uid,
    name: row.name,
    stars: row.stars,
    comment: row.comment,
    createdAt: row.created_at
  };
}

export function mapCookEvent(row) {
  return {
    id: row.id,
    recipeId: row.recipe_id,
    cookedAt: row.cooked_at,
    cookedBy: row.cooked_by,
    ingredients: row.ingredients || [],
    // null = cooked before dish traits existed (the analysis then uses the
    // recipe's current ones); [] = none of the traits apply.
    traits: Array.isArray(row.traits) ? row.traits : null,
    createdAt: row.created_at
  };
}

export function mapRecipeTraits(row) {
  return {
    recipeId: row.recipe_id,
    traits: row.traits || [],
    basis: row.basis || "",
    source: row.source,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at
  };
}

export function mapIngredientMatch(row) {
  return {
    key: row.key,
    offId: row.off_id || null,
    source: row.source,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at
  };
}

export function mapCheckin(row) {
  return {
    id: row.id,
    uid: row.uid,
    day: row.day,
    state: row.state,
    phase: row.phase || null,
    createdAt: row.created_at
  };
}
