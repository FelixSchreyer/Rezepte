// Supabase Edge Function: the app's four LLM features, using Google Gemini.
//
// Why a server function: the Gemini API key must never reach the browser.
// It lives in the function's secrets (GEMINI_API_KEY), and only approved
// members may call this, so nobody else can spend the free quota.
//
// 1. Recipe quick fill (default task)
//   POST { text?: string, images?: [{ mimeType, data (base64) }], tags: string[] }
//        text, photos of a printed or handwritten recipe (up to 3 pages), or both
//   200  { title, ingredients: string[], steps: string[], instructions, prepMinutes, servings, tags: string[] }
//        (instructions = the steps as one text, for app versions from before steps)
//
//   The input may be in any language (typed, dictated or photographed); the
//   fields always come back in English, the language the recipe box is kept
//   in. Phases are deliberately not produced: which illness phase a dish
//   suits is a medical judgement the family makes, not the model.
//
// 2. Shopping list tidy-up
//   POST { task: "tidy-list", items: string[] }
//   200  { items: string[] }
//
//   Merges what the app's own rules could not: synonyms ("rice" and "white
//   rice"), units that need converting. The app shows the result for review.
//
// 3. Ingredient matching
//   POST { task: "match-ingredients", items: [{ key: string, candidates: string[] }] }
//   200  { items: [{ key, choice }] }   choice = index into that item's candidates, or -1
//
//   Picks, for each cleaned-up recipe line ("spring onion"), which entry of
//   the app's ingredient dictionary (Open Food Facts) is the same food. The
//   app sends a short candidate list per line; the model can only choose
//   from it, never name something new.
//
// 4. Dish traits
//   POST { task: "dish-traits", items: [{ id, title, ingredients: string[], steps: string }],
//          traits: [{ id, hint }] }
//   200  { items: [{ id, traits: string[] }] }   traits = ids from the given list only
//
//   Estimates which properties (fatty, spicy, …) a whole dish has, for the
//   pattern analysis. The app defines the traits; the model only says yes
//   or no to each.
//
// Errors: 4xx/5xx { error: string }   (429 = quota used up, 503 = Gemini busy)
//
// Deploy: Supabase Dashboard -> Edge Functions -> Deploy a new function ->
// Via Editor, name it "structure-recipe", paste this file. Then add the
// secret GEMINI_API_KEY under Edge Functions -> Secrets.
//
// Models: the secret GEMINI_MODELS holds a comma-separated list, tried in
// order — when one is overloaded, out of free quota or retired, the next one
// answers. Editable any time without a redeploy. (GEMINI_MODEL, a single
// name, still works; with neither set, DEFAULT_MODEL is used.)

import { createClient } from "jsr:@supabase/supabase-js@2";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MODELS = (Deno.env.get("GEMINI_MODELS") ?? Deno.env.get("GEMINI_MODEL") ?? DEFAULT_MODEL)
  .split(/[,;\s]+/)
  .map((m) => m.trim().replace(/^models\//, ""))
  .filter(Boolean);
const MAX_INPUT = 8000;
const MAX_IMAGES = 3;
const MAX_IMAGE_BASE64 = 6_000_000; // ~4.5 MB per photo; the app sends ~1 MB
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_LIST_ITEMS = 300;
const MAX_LIST_ITEM = 200;
const MAX_MATCH_ITEMS = 100;
const MAX_CANDIDATES = 30;
const MAX_DISHES = 20;
const MAX_TRAITS = 12;
const MAX_STEPS = 4000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : [];

// ---------------- task 1: recipe quick fill ----------------

// The shape Gemini must answer in (its OpenAPI-style schema subset).
const RECIPE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    ingredients: { type: "ARRAY", items: { type: "STRING" } },
    steps: { type: "ARRAY", items: { type: "STRING" } },
    prepMinutes: { type: "INTEGER", nullable: true },
    servings: { type: "INTEGER", nullable: true },
    tags: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["title", "ingredients", "steps", "tags"],
};

function recipePrompt(text: string, imageCount: number, tags: string[]) {
  return [
    "You turn a home cook's recipe into structured fields. It comes as free text (typed or dictated), as photos of a printed or handwritten recipe, or both.",
    "Rules:",
    "- The recipe may be in any language. Always write every field in English, translating as needed.",
    "- Translate units and cooking terms to their usual English form (e.g. \"EL\" -> \"tbsp\", \"TL\" -> \"tsp\", \"Prise\" -> \"pinch\"), but keep the amounts and metric units as given; do not convert grams to cups.",
    "- Keep names of dishes or ingredients that have no good English equivalent, with a short English hint in brackets if helpful.",
    "- title: short and descriptive.",
    "- ingredients: one entry per ingredient, amount first, then unit, then the ingredient (e.g. \"200 g white rice\", \"2 eggs\"). Do not invent amounts.",
    "- steps: one entry per step, in order — a step is one thing to do (\"Rinse the rice until the water runs clear.\"). Split long paragraphs into their separate actions. No numbering or bullets; the app numbers them. Keep the cook's own tips, in the step they belong to.",
    "- prepMinutes: total time in minutes if stated or clearly implied, otherwise null.",
    "- servings: how many people the amounts are for, if stated (\"serves 4\", \"für 4 Personen\"), otherwise null.",
    "- tags: only from this list, and only when the recipe clearly fits: " + JSON.stringify(tags),
    "- Dictated text may contain filler words and self-corrections; use the corrected version.",
    ...(imageCount ? [
      "- Photos: read them carefully, including handwriting. Several photos are consecutive pages of the same recipe.",
      "- Ignore anything on the page that is not this recipe (other recipes, page numbers, ads, stains).",
      "- If an amount or word is illegible, leave it out rather than guess.",
      "- If free text is given too, it adds to or corrects the photos (e.g. \"half the amount\") — follow it.",
    ] : []),
    "",
    text ? "Recipe text:\n" + text : "The recipe is in the attached photo" + (imageCount > 1 ? "s." : "."),
  ].join("\n");
}

type Task = { request: string; shape: (out: Record<string, unknown>) => unknown } | Response;

function recipeTask(body: Record<string, unknown>): Task {
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (text.length > MAX_INPUT) return reply(400, { error: "text is too long" });
  const knownTags = strings(body.tags);

  const rawImages = Array.isArray(body.images) ? body.images : [];
  if (rawImages.length > MAX_IMAGES) return reply(400, { error: "too many photos" });
  const images: { mimeType: string; data: string }[] = [];
  for (const img of rawImages) {
    const mimeType = (img as { mimeType?: unknown })?.mimeType;
    const data = (img as { data?: unknown })?.data;
    if (typeof mimeType !== "string" || !IMAGE_TYPES.includes(mimeType) || typeof data !== "string" || !data) {
      return reply(400, { error: "invalid photo" });
    }
    if (data.length > MAX_IMAGE_BASE64) return reply(413, { error: "photo too large" });
    images.push({ mimeType, data });
  }
  if (!text && !images.length) return reply(400, { error: "nothing to read" });

  const positiveInt = (v: unknown, max: number) =>
    typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max ? v : null;

  return {
    request: JSON.stringify({
      contents: [{
        role: "user",
        parts: [
          ...images.map((img) => ({ inline_data: { mime_type: img.mimeType, data: img.data } })),
          { text: recipePrompt(text, images.length, knownTags) },
        ],
      }],
      generationConfig: { responseMimeType: "application/json", responseSchema: RECIPE_SCHEMA, temperature: 0.2 },
    }),
    // Never trust the model's shape blindly.
    // `instructions` (the steps as one text, a step per paragraph — how the
    // app stores them) is kept for app versions from before `steps`.
    shape: (out) => {
      const steps = strings(out.steps);
      return {
        title: typeof out.title === "string" ? out.title.trim() : "",
        ingredients: strings(out.ingredients),
        steps,
        instructions: steps.join("\n\n"),
        prepMinutes: positiveInt(out.prepMinutes, 24 * 60),
        servings: positiveInt(out.servings, 50),
        tags: strings(out.tags).filter((t) => knownTags.includes(t)),
      };
    },
  };
}

// ---------------- task 2: shopping list tidy-up ----------------

const LIST_SCHEMA = {
  type: "OBJECT",
  properties: { items: { type: "ARRAY", items: { type: "STRING" } } },
  required: ["items"],
};

function listPrompt(items: string[]) {
  return [
    "You tidy up a family's shopping list, built from several recipes. Each line is one item.",
    "Rules:",
    "- Merge lines that are the same thing to buy, adding up the amounts (e.g. \"200 g rice\" + \"150 g white rice\" -> \"350 g rice\").",
    "- Convert units only where needed to add up, and prefer metric (g, kg, ml, l). Spoon amounts of the same item may be added up as spoons.",
    "- If amounts can't sensibly be added (e.g. \"1 cup\" and \"200 g\"), keep them in one line like \"rice: 200 g + 1 cup\".",
    "- Never drop an item and never invent one. Keep items that appear only once as they are.",
    "- Drop preparation notes (\"finely chopped\"), keep what to buy.",
    "- English, amount first. Sort by where you'd find them in a supermarket (produce, dairy, dry goods, spices, other).",
    "",
    "List:",
    ...items.map((i) => "- " + i),
  ].join("\n");
}

function listTask(body: Record<string, unknown>): Task {
  const items = strings(body.items);
  if (!items.length) return reply(400, { error: "list is empty" });
  if (items.length > MAX_LIST_ITEMS || items.some((i) => i.length > MAX_LIST_ITEM)) {
    return reply(400, { error: "list is too long" });
  }
  return {
    request: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: listPrompt(items) }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: LIST_SCHEMA, temperature: 0.1 },
    }),
    shape: (out) => {
      const tidied = strings(out.items);
      // An empty answer for a non-empty list is a failure, not a result.
      return tidied.length ? { items: tidied } : null;
    },
  };
}

// ---------------- task 3: ingredient matching ----------------

const MATCH_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { key: { type: "STRING" }, choice: { type: "INTEGER" } },
        required: ["key", "choice"],
      },
    },
  },
  required: ["items"],
};

type MatchItem = { key: string; candidates: string[] };

function matchPrompt(items: MatchItem[]) {
  return [
    "You match ingredients from home recipes to entries of a food dictionary.",
    "For each ingredient below, choose the numbered candidate that is the same food.",
    "Rules:",
    "- Pick the most specific candidate that is really the same food (\"white rice\" over \"rice\" when the line says white rice; plain \"rice\" when it just says rice).",
    "- Never pick a different food because the words overlap: \"oat milk\" is not \"milk\", \"coconut cream\" is not \"cream\".",
    "- A product made from the food (powder, juice, extract) only matches when the line says so.",
    "- If no candidate is the same food, or the line is not a food at all (\"to serve\", \"optional garnish\"), answer -1.",
    "- Answer every ingredient, using its key exactly as given.",
    "",
    ...items.flatMap((it) => [
      "Ingredient: " + it.key,
      ...it.candidates.map((c, i) => "  " + i + ": " + c),
    ]),
  ].join("\n");
}

function matchTask(body: Record<string, unknown>): Task {
  const raw = Array.isArray(body.items) ? body.items : [];
  const items: MatchItem[] = raw.map((it) => ({
    key: typeof it?.key === "string" ? it.key.trim() : "",
    candidates: strings(it?.candidates),
  })).filter((it) => it.key && it.candidates.length);
  if (!items.length) return reply(400, { error: "nothing to match" });
  if (items.length > MAX_MATCH_ITEMS || items.some((it) =>
    it.key.length > MAX_LIST_ITEM || it.candidates.length > MAX_CANDIDATES ||
    it.candidates.some((c) => c.length > MAX_LIST_ITEM))) {
    return reply(400, { error: "too many items" });
  }
  return {
    request: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: matchPrompt(items) }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: MATCH_SCHEMA, temperature: 0 },
    }),
    // Only keys that were asked about, and only choices that exist.
    shape: (out) => {
      const byKey = new Map(items.map((it) => [it.key, it.candidates.length]));
      const answers = (Array.isArray(out.items) ? out.items : []).flatMap((a: { key?: unknown; choice?: unknown }) => {
        const key = typeof a?.key === "string" ? a.key.trim() : "";
        const n = byKey.get(key);
        if (n === undefined || typeof a.choice !== "number" || !Number.isInteger(a.choice)) return [];
        return [{ key, choice: a.choice >= 0 && a.choice < n ? a.choice : -1 }];
      });
      return answers.length ? { items: answers } : null;
    },
  };
}

// ---------------- task 4: dish traits ----------------

const TRAITS_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { id: { type: "STRING" }, traits: { type: "ARRAY", items: { type: "STRING" } } },
        required: ["id", "traits"],
      },
    },
  },
  required: ["items"],
};

type Dish = { id: string; title: string; ingredients: string[]; steps: string };
type Trait = { id: string; hint: string };

function traitsPrompt(dishes: Dish[], traits: Trait[]) {
  return [
    "You describe home-cooked dishes for a food diary of someone with a bowel disease.",
    "For each dish, list which of these traits clearly apply to the dish as served:",
    ...traits.map((t) => "- " + t.id + ": " + t.hint),
    "Rules:",
    "- Judge the whole dish by its ingredients, amounts and cooking method, not by single small additions (a teaspoon of oil does not make a dish fatty; a pinch of chili does not make it spicy).",
    "- When in doubt, leave the trait out.",
    "- Use only the trait ids above, exactly as written. An empty list is a valid answer.",
    "- Answer every dish, using its id exactly as given.",
    "",
    ...dishes.flatMap((d) => [
      "Dish id: " + d.id,
      "Title: " + d.title,
      "Ingredients: " + d.ingredients.join("; "),
      ...(d.steps ? ["Steps: " + d.steps] : []),
      "",
    ]),
  ].join("\n");
}

function traitsTask(body: Record<string, unknown>): Task {
  const traits: Trait[] = (Array.isArray(body.traits) ? body.traits : []).map((t) => ({
    id: typeof t?.id === "string" ? t.id.trim() : "",
    hint: typeof t?.hint === "string" ? t.hint.trim() : "",
  })).filter((t) => t.id);
  const dishes: Dish[] = (Array.isArray(body.items) ? body.items : []).map((d) => ({
    id: typeof d?.id === "string" ? d.id.trim() : "",
    title: typeof d?.title === "string" ? d.title.trim() : "",
    ingredients: strings(d?.ingredients),
    steps: typeof d?.steps === "string" ? d.steps.trim() : "",
  })).filter((d) => d.id && (d.title || d.ingredients.length));
  if (!dishes.length || !traits.length) return reply(400, { error: "nothing to describe" });
  if (dishes.length > MAX_DISHES || traits.length > MAX_TRAITS ||
    traits.some((t) => t.id.length > 40 || t.hint.length > MAX_LIST_ITEM) ||
    dishes.some((d) => d.id.length > 64 || d.title.length > MAX_LIST_ITEM || d.ingredients.length > 60 ||
      d.ingredients.some((i) => i.length > MAX_LIST_ITEM) || d.steps.length > MAX_STEPS)) {
    return reply(400, { error: "too many items" });
  }
  return {
    request: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: traitsPrompt(dishes, traits) }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: TRAITS_SCHEMA, temperature: 0 },
    }),
    // Only dishes that were asked about, and only traits from the list.
    shape: (out) => {
      const ids = new Set(dishes.map((d) => d.id));
      const known = new Set(traits.map((t) => t.id));
      const answers = (Array.isArray(out.items) ? out.items : []).flatMap((a: { id?: unknown; traits?: unknown }) => {
        const id = typeof a?.id === "string" ? a.id.trim() : "";
        if (!ids.has(id)) return [];
        return [{ id, traits: [...new Set(strings(a.traits).filter((t) => known.has(t)))] }];
      });
      return answers.length ? { items: answers } : null;
    },
  };
}

// ---------------- the request ----------------

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "method not allowed" });

  // Only approved members. is_approved() reads the caller's own members row
  // (db/schema.sql), so the check runs with the caller's own session.
  // The client key is the project's public one; projects on the newer
  // publishable keys may not expose SUPABASE_ANON_KEY, so fall back to the
  // key the app sent along.
  const clientKey = Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "";
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    clientKey,
    { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } },
  );
  const { data: approved, error: authError } = await supabase.rpc("is_approved");
  if (authError || approved !== true) return reply(403, { error: "not approved" });

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) return reply(500, { error: "GEMINI_API_KEY is not set" });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { error: "invalid JSON" }); }
  if (!body || typeof body !== "object") return reply(400, { error: "invalid JSON" });

  const task = body.task === "tidy-list" ? listTask(body)
    : body.task === "match-ingredients" ? matchTask(body)
    : body.task === "dish-traits" ? traitsTask(body)
    : recipeTask(body);
  if (task instanceof Response) return task;

  // Ask one model. "next" means: this model can't help right now, try the
  // following one — overloaded (503/500), out of its own free quota (429),
  // or retired / unknown (404). Anything else is a real error.
  type Attempt = { ok: true; result: unknown } | { ok: false; status: number; next: boolean };
  async function ask(model: string, t: Exclude<Task, Response>): Promise<Attempt> {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey! },
        body: t.request,
      },
    );
    if (!res.ok) {
      console.error("Gemini error", model, res.status, await res.text());
      return { ok: false, status: res.status, next: [404, 429, 500, 503].includes(res.status) };
    }
    const data = await res.json();
    try {
      const out = JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text);
      const result = out && typeof out === "object" ? t.shape(out) : null;
      if (result) return { ok: true, result };
    } catch { /* fall through */ }
    console.error("Gemini gave no usable JSON", model, JSON.stringify(data).slice(0, 500));
    return { ok: false, status: 502, next: true };
  }

  // Go down the list; if every model was merely busy, wait a moment and go
  // down it once more. Overload is usually over within seconds.
  let result: unknown = null;
  let statuses: number[] = [];
  for (let pass = 0; pass < 2 && !result; pass++) {
    if (pass > 0) {
      if (!statuses.every((st) => st === 503 || st === 500)) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    statuses = [];
    for (const model of MODELS) {
      const attempt = await ask(model, task);
      if (attempt.ok) { result = attempt.result; break; }
      statuses.push(attempt.status);
      if (!attempt.next) break;
    }
  }

  if (!result) {
    // Tell the app the most useful reason: busy beats quota beats the rest.
    if (statuses.some((st) => st === 503 || st === 500)) return reply(503, { error: "model busy" });
    if (statuses.includes(429)) return reply(429, { error: "rate limited" });
    return reply(502, { error: "model request failed" });
  }
  return reply(200, result);
});
