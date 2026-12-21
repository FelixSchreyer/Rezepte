// Static configuration: backend credentials and the domain vocabulary
// (illness phases, dietary tags, check-in answers) the whole app shares.
//
// The Supabase key below is the *publishable* key. It is safe in client
// source: every table is guarded by row-level security (see db/schema.sql).

export var SUPABASE_URL = "https://akuqozjsbrayrveflksy.supabase.co";
export var SUPABASE_KEY = "sb_publishable_YY-80QlzZlWeXxmdj4mqdw_v8HN2Z38";

export var PHASES = [
  { id: "severe",     label: "Acute — Severe",   short: "Severe",     color: "var(--phase-severe)" },
  { id: "moderate",   label: "Acute — Moderate", short: "Moderate",   color: "var(--phase-moderate)" },
  { id: "rebuilding", label: "Rebuilding",       short: "Rebuilding", color: "var(--phase-rebuilding)" },
  { id: "transition", label: "Transition",       short: "Transition", color: "var(--phase-transition)" },
  { id: "remission",  label: "Remission",        short: "Remission",  color: "var(--phase-remission)" }
];
export var PHASE_MAP = {};
PHASES.forEach(function(p){ PHASE_MAP[p.id] = p; });

export var BASE_TAGS = ["Low-Carb", "Gluten-free", "Lactose-free", "Breakfast", "Lunch", "Dinner"];

// The patient's daily check-in: how they were doing that day. This is where
// tolerance is recorded — ratings are about taste only.
export var CHECKIN_STATES = [
  { id: "good",   emoji: "😊", label: "Good" },
  { id: "medium", emoji: "😐", label: "So-so" },
  { id: "poor",   emoji: "😣", label: "Bad" }
];
export var DEFAULT_CHECKIN_TIME = "20:00";

// Properties of a whole dish (not of one ingredient), estimated once per
// recipe by the AI from its ingredients and steps (lib/trait-sync.js),
// correctable by admins. The pattern analysis treats each like an
// ingredient. `hint` is what the AI is told the word means.
export var DISH_TRAITS = [
  { id: "fatty",      label: "Fatty",      hint: "rich in fat: plenty of oil, butter, cream, cheese, fatty meat or sausage" },
  { id: "fried",      label: "Fried",      hint: "deep-fried or pan-fried in a lot of fat" },
  { id: "sour",       label: "Sour",       hint: "clearly sour or acidic: vinegar, citrus, tomato-heavy, pickled or fermented" },
  { id: "sweet",      label: "Sweet",      hint: "clearly sweet: sugar, honey, syrup, sweet fruit as a main part, desserts" },
  { id: "spicy",      label: "Spicy",      hint: "hot or pungent: chili, cayenne, hot curry paste, plenty of pepper or raw garlic" },
  { id: "high-fibre", label: "High-fibre", hint: "high in fibre: whole grains, legumes, nuts, seeds, lots of vegetables with skins" },
  { id: "raw",        label: "Raw",        hint: "mostly uncooked: salads, raw vegetables or raw fruit as the main part" }
];

// Public half of the VAPID key pair the daily-checkin Edge Function signs
// push messages with (the private half is its secret). Empty = push is not
// set up yet; the reminder then only shows inside the app. See README.
export var VAPID_PUBLIC_KEY = "BD5A6hDvfgQ7QnuJ1UpBcumqutQJ6UHLfa6ya2yqFvA-KYW7N5EI8uO9ASoAb52dlBI6ErZZOw7wQH4SP9Ggop4";

// The Apple Shortcut that "Add to Reminders" runs (see ui/shopping.js).
// Everyone who exports creates a shortcut with exactly this name once.
export var SHOPPING_SHORTCUT = "Gut & Grain Shopping";
