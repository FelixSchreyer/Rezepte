// Step 3 of the pattern analysis: which features of what was eaten went
// before the patient's days getting worse — or better. Pure: everything is
// passed in, nothing is read from state, so it can be tested on made-up
// histories. It runs on the patient's own device; nobody else can read the
// check-ins (db/migrate-010).
//
// The method, in short (the full description is docs/pattern-analysis.pdf):
//
//   1. Each check-in becomes a score: good 0, so-so 1, bad 2.
//   2. A *case* is a day that departs from the patient's own recent level
//      (the baseline), in three versions:
//        short   mean of the 2 days before   vs today            >= 1
//        medium  mean of the 3 days before   vs today            >= 2/3
//        long    mean of the 7 days before   vs mean(today, tomorrow) >= 0.5
//      Above the baseline = worse, below = better. A flare that stays bad is
//      no case: its baseline is bad too.
//   3. Case-crossover: for each case, the features eaten 0–1, 2–3 and 4–7
//      days before are compared with the same windows before *control days*
//      of the same patient — every day within ±8 weeks that is not a case in
//      that direction, except right next to a case. For improvements, only
//      control days that started from the same bad level count.
//   4. Only meals from stable times count: not in an acute phase (severe,
//      moderate), and for worsening not after a bad day — so the bland food
//      of a flare is never blamed.
//   5. Observed vs expected: how many cases had the feature before them, and
//      how many the control days predict. The ratio is shrunk towards 1
//      (Gamma–Poisson, 2 pseudo-cases), and a feature is a *suspicion* only
//      when the lower end of its 99.9% interval is above 1 — strict, because
//      hundreds of features are tested at once.
//
// Features: each matched ingredient, its groups in the Open Food Facts
// hierarchy, combinations usually eaten together (clustered from the meals,
// without looking at how the patient was doing), the time of day, the
// weekend, and the dish's traits (fatty, spicy, …).

import { dayKey, shiftDay } from "./checkins.js";
import { matchLine, ancestors, displayName } from "./ingredients.js";
import { DISH_TRAITS } from "../config.js";

export var SCORE = { good: 0, medium: 1, poor: 2 };

export var VERSIONS = [
  { id: "short",  label: "Short",  days: 2, minDays: 2, threshold: 1,     twoDay: false },
  { id: "medium", label: "Medium", days: 3, minDays: 2, threshold: 2 / 3, twoDay: false },
  { id: "long",   label: "Long",   days: 7, minDays: 5, threshold: 0.5,   twoDay: true }
];

// How long before a case the meal was: days from..to before it (0 = that day).
export var WINDOWS = [
  { id: "0-1", label: "same or previous day", from: 0, to: 1 },
  { id: "2-3", label: "2–3 days before",      from: 2, to: 3 },
  { id: "4-7", label: "4–7 days before",      from: 4, to: 7 }
];

// Hours of the "eating day": a meal before 04:00 belongs to the day before.
export var TIME_SLOTS = [
  { id: "morning",   label: "Morning meals (before 11:00)", from: 4,  to: 11 },
  { id: "midday",    label: "Midday meals (11–15)",         from: 11, to: 15 },
  { id: "afternoon", label: "Afternoon meals (15–18)",      from: 15, to: 18 },
  { id: "evening",   label: "Evening meals (18–21)",        from: 18, to: 21 },
  { id: "late",      label: "Late meals (after 21:00)",     from: 21, to: 28 }
];

var ACUTE = { severe: true, moderate: true };

export var SETTINGS = {
  dayStartHour: 4,      // a meal before this hour counts for the day before
  phaseCarryDays: 7,    // a day without check-in keeps the phase of the last one this recent
  controlRange: 56,     // control days within ±8 weeks of a case
  buffer: 1,            // ... but not right next to a case (see the PDF for why not 7)
  minControls: 5,       // a case with fewer usable control days is skipped
  minCases: 10,         // fewer cases in a version and direction: "too little data yet"
  minEatenDays: 5,      // a feature eaten on fewer stable days is not judged
  minExposedCases: 3,   // ... nor one that went before fewer than 3 cases
  prior: 2,             // shrinkage: 2 pseudo-cases at ratio 1
  z: 3.09,              // one-sided 99.9%: with hundreds of tests, 95% raised false alarms in most made-up histories without any effect
  comboMinMeals: 5,     // only ingredients in at least 5 meals are clustered
  comboSimilarity: 0.5, // merge while the average Jaccard similarity is at least this
  comboMaxSize: 6
};

var EPS = 1e-9;

// ---------- days ----------

function mealDay(ts) {
  return dayKey(ts - SETTINGS.dayStartHour * 3600 * 1000);
}

export function timeSlot(ts) {
  var h = new Date(ts).getHours();
  if (h < SETTINGS.dayStartHour) h += 24;
  for (var i = 0; i < TIME_SLOTS.length; i++) {
    if (h >= TIME_SLOTS[i].from && h < TIME_SLOTS[i].to) return TIME_SLOTS[i].id;
  }
  return "late";
}

function isWeekend(day) {
  var p = day.split("-").map(Number);
  var wd = new Date(p[0], p[1] - 1, p[2], 12).getDay();
  return wd === 0 || wd === 6;
}

// Every calendar day from `first` to `last`, in order.
function dayRange(first, last) {
  var out = [];
  for (var d = first; d <= last; d = shiftDay(d, 1)) out.push(d);
  return out;
}

// ---------- features of a meal ----------

// The ingredient ids of a cook event's snapshot, each once.
function mealIngredients(ev, ctx) {
  var ids = {};
  (ev.ingredients || []).forEach(function (t) {
    var m = matchLine(t, ctx.index, ctx.matches);
    if (m.id && ctx.index.items[m.id]) ids[m.id] = true;
  });
  return Object.keys(ids);
}

// The traits at the time of cooking (the snapshot), or — for events from
// before traits existed — the recipe's current ones.
function mealTraits(ev, ctx) {
  if (Array.isArray(ev.traits)) return ev.traits;
  return ctx.recipeTraits[ev.recipeId] || [];
}

// ---------- combinations: ingredients usually eaten together ----------

// Average-linkage agglomerative clustering on how often ingredients share a
// meal (Jaccard: meals with both / meals with either). Unsupervised — it
// never looks at how the patient was doing; it only finds the combinations
// the comparison then tests like a group.
export function findCombos(meals) {
  var mealsOf = {};
  meals.forEach(function (ids, m) {
    ids.forEach(function (id) { (mealsOf[id] = mealsOf[id] || []).push(m); });
  });
  var ids = Object.keys(mealsOf).filter(function (id) { return mealsOf[id].length >= SETTINGS.comboMinMeals; }).sort();
  var sets = {};
  ids.forEach(function (id) {
    sets[id] = {};
    mealsOf[id].forEach(function (m) { sets[id][m] = true; });
  });
  var simCache = {};
  function sim(a, b) {
    var k = a < b ? a + "|" + b : b + "|" + a;
    if (simCache[k] === undefined) {
      var both = 0;
      mealsOf[a].forEach(function (m) { if (sets[b][m]) both++; });
      simCache[k] = both / (mealsOf[a].length + mealsOf[b].length - both);
    }
    return simCache[k];
  }
  function linkage(x, y) {
    var s = 0;
    x.forEach(function (a) { y.forEach(function (b) { s += sim(a, b); }); });
    return s / (x.length * y.length);
  }
  var clusters = ids.map(function (id) { return [id]; });
  for (;;) {
    var best = null;
    for (var i = 0; i < clusters.length; i++) {
      for (var j = i + 1; j < clusters.length; j++) {
        if (clusters[i].length + clusters[j].length > SETTINGS.comboMaxSize) continue;
        var l = linkage(clusters[i], clusters[j]);
        if (l >= SETTINGS.comboSimilarity - EPS && (!best || l > best.l)) best = { i: i, j: j, l: l };
      }
    }
    if (!best) break;
    var merged = clusters[best.i].concat(clusters[best.j]).sort();
    clusters = clusters.filter(function (_, k) { return k !== best.i && k !== best.j; });
    clusters.push(merged);
  }
  return clusters.filter(function (c) { return c.length >= 2; })
    .sort(function (a, b) { return a.join() < b.join() ? -1 : 1; });
}

// A meal "has" a combination when it holds at least two thirds of it
// (both, for a pair).
function hasCombo(ids, combo) {
  var n = 0;
  combo.forEach(function (id) { if (ids.indexOf(id) >= 0) n++; });
  return n >= Math.max(2, Math.ceil(combo.length * 2 / 3));
}

// ---------- statistics ----------

// The p-quantile of a Gamma(shape, rate) distribution, Wilson–Hilferty
// approximation (good to a few percent from shape 1 up, which the prior
// guarantees).
export function gammaQuantile(shape, rate, z) {
  var c = 1 - 1 / (9 * shape) + z / (3 * Math.sqrt(shape));
  return shape * Math.max(c, 0) * Math.max(c, 0) * Math.max(c, 0) / rate;
}

// observed, expected -> { ratio, shrunk, lower, upper }
export function judge(observed, expected) {
  var a = observed + SETTINGS.prior, b = expected + SETTINGS.prior;
  return {
    ratio: expected > 0 ? observed / expected : null,
    shrunk: a / b,
    lower: gammaQuantile(a, b, -SETTINGS.z),
    upper: gammaQuantile(a, b, SETTINGS.z)
  };
}

// ---------- the analysis ----------

// input:
//   checkins      [{day, state, phase}]  — the patient's own
//   cookEvents    [{recipeId, cookedAt, ingredients, traits}]
//   index         buildIndex(vocab)
//   matches       matchesByKey(state.ingredientMatches)
//   recipeTraits  { recipeId: [trait] }  — fallback for events without a snapshot
//
// Returns { days, meals, combos, features, results }, results being one
// entry per version and direction: { version, direction, cases, enough, hits }.
export function analyse(input) {
  var ctx = {
    index: input.index,
    matches: input.matches || {},
    recipeTraits: input.recipeTraits || {}
  };
  var checkins = (input.checkins || []).filter(function (c) { return SCORE[c.state] !== undefined; });
  var events = (input.cookEvents || []).slice().sort(function (a, b) { return a.cookedAt - b.cookedAt; });
  var empty = { days: checkins.length, meals: events.length, combos: [], features: {}, results: [] };
  if (!checkins.length) {
    VERSIONS.forEach(function (v) {
      ["worse", "better"].forEach(function (dir) {
        empty.results.push({ version: v.id, direction: dir, cases: 0, enough: false, hits: [] });
      });
    });
    return empty;
  }

  // --- 1. days, scores, phases ---
  var ckDays = checkins.map(function (c) { return c.day; }).sort();
  var first = ckDays[0], last = ckDays[ckDays.length - 1];
  if (events.length) {
    var firstMeal = mealDay(events[0].cookedAt);
    if (firstMeal < first) first = firstMeal;
  }
  first = shiftDay(first, -WINDOWS[WINDOWS.length - 1].to);
  var days = dayRange(first, shiftDay(last, 1));
  var at = {};
  days.forEach(function (d, i) { at[d] = i; });
  var n = days.length;
  var score = new Array(n).fill(null);
  var phase = new Array(n).fill(undefined);
  checkins.forEach(function (c) {
    var i = at[c.day];
    if (i === undefined) return;
    score[i] = SCORE[c.state];
    phase[i] = c.phase || null;
  });
  // A day without a check-in keeps the phase of the last one, for a while.
  var acute = new Array(n).fill(false);
  var lastPhase = null, lastAt = -Infinity;
  for (var i = 0; i < n; i++) {
    if (phase[i] !== undefined) { lastPhase = phase[i]; lastAt = i; }
    acute[i] = i - lastAt <= SETTINGS.phaseCarryDays && !!ACUTE[lastPhase];
  }

  // --- 2. features per eating day ---
  var meals = events.map(function (ev) { return mealIngredients(ev, ctx); });
  var combos = findCombos(meals);
  var features = {};   // key -> { kind, label, id? }
  function feature(key, kind, label, extra) {
    if (!features[key]) {
      features[key] = { key: key, kind: kind, label: label };
      if (extra) Object.keys(extra).forEach(function (k) { features[key][k] = extra[k]; });
    }
    return key;
  }
  var comboOf = {};    // ingredient id -> combo label
  combos.forEach(function (c, ci) {
    var label = c.map(function (id) { return displayName(ctx.index, id); }).join(" + ");
    c.forEach(function (id) { comboOf[id] = label; });
    feature("combo:" + ci, "combo", label, { members: c });
  });
  var traitLabel = {};
  DISH_TRAITS.forEach(function (t) { traitLabel[t.id] = t.label; });
  var slotLabel = {};
  TIME_SLOTS.forEach(function (s) { slotLabel[s.id] = s.label; });

  var onDay = days.map(function () { return {}; });
  events.forEach(function (ev, m) {
    var i = at[mealDay(ev.cookedAt)];
    if (i === undefined) return;
    var set = onDay[i];
    meals[m].forEach(function (id) {
      set[feature("ing:" + id, "ingredient", displayName(ctx.index, id), { id: id, combo: comboOf[id] || null })] = true;
      ancestors(id, ctx.index).forEach(function (g) {
        set[feature("grp:" + g, "group", displayName(ctx.index, g), { id: g })] = true;
      });
    });
    combos.forEach(function (c, ci) { if (hasCombo(meals[m], c)) set["combo:" + ci] = true; });
    mealTraits(ev, ctx).forEach(function (t) {
      if (traitLabel[t]) set[feature("trait:" + t, "trait", traitLabel[t])] = true;
    });
    var s = timeSlot(ev.cookedAt);
    set[feature("time:" + s, "time", slotLabel[s])] = true;
  });
  days.forEach(function (d, i) {
    if (isWeekend(d)) onDay[i][feature("weekend", "weekend", "Weekend")] = true;
  });

  // Meals of day i count for direction dir only from stable times: not in
  // an acute phase, and — for worsening — not right after a bad day.
  function eligible(i, dir) {
    if (acute[i]) return false;
    if (dir === "worse" && i > 0 && score[i - 1] === 2) return false;
    return true;
  }

  // How many stable eating days each feature has, per direction.
  var eatenDays = { worse: {}, better: {} };
  ["worse", "better"].forEach(function (dir) {
    for (var i = 0; i < n; i++) {
      if (!eligible(i, dir)) continue;
      Object.keys(onDay[i]).forEach(function (f) { eatenDays[dir][f] = (eatenDays[dir][f] || 0) + 1; });
    }
  });

  // The features in window w before day t, cached — or null when any day of
  // the window is not stable. Cases and control days are measured with the
  // same rule: if only unstable *days* were skipped, windows before a case
  // (usually preceded by good days) would keep more eating days than those
  // before control days, and every frequent food would look suspicious.
  var windowCache = {};
  function exposure(t, w, dir) {
    var k = dir + t + ":" + w.id;
    if (windowCache[k] !== undefined) return windowCache[k];
    var set = {};
    for (var d = t - w.to; d <= t - w.from; d++) {
      if (d < 0 || !eligible(d, dir)) { set = null; break; }
      Object.keys(onDay[d]).forEach(function (f) { set[f] = true; });
    }
    windowCache[k] = set;
    return set;
  }

  // --- 3.–5. per version and direction ---
  var results = [];
  VERSIONS.forEach(function (v) {
    // baseline, outcome and difference for every day where they exist
    var diff = new Array(n).fill(null);
    var base = new Array(n).fill(null);
    var baseAcute = new Array(n).fill(false);
    for (var t = 0; t < n; t++) {
      var sum = 0, cnt = 0, anyAcute = false;
      for (var k = 1; k <= v.days; k++) {
        if (t - k < 0) continue;
        if (score[t - k] !== null) { sum += score[t - k]; cnt++; }
        if (acute[t - k]) anyAcute = true;
      }
      if (cnt < v.minDays) continue;
      var out;
      if (v.twoDay) {
        if (t + 1 >= n || score[t] === null || score[t + 1] === null) continue;
        out = (score[t] + score[t + 1]) / 2;
      } else {
        if (score[t] === null) continue;
        out = score[t];
      }
      base[t] = sum / cnt;
      diff[t] = out - base[t];
      baseAcute[t] = anyAcute;
    }
    function outcomeAcute(t) { return acute[t] || (v.twoDay && t + 1 < n && acute[t + 1]); }

    ["worse", "better"].forEach(function (dir) {
      // cases
      var isCase = new Array(n).fill(false);
      var cases = [];
      for (var t = 0; t < n; t++) {
        if (diff[t] === null || baseAcute[t]) continue;
        var hit = dir === "worse" ? diff[t] >= v.threshold - EPS : diff[t] <= -v.threshold + EPS;
        // The end of a flare is no improvement: treatment, not food.
        if (hit && dir === "better" && outcomeAcute(t)) hit = false;
        if (!hit) continue;
        isCase[t] = true;
        // A two-day block counts once, at its first day.
        if (v.twoDay && t > 0 && isCase[t - 1]) continue;
        cases.push(t);
      }
      // control days: not a case in this direction (a day that got better
      // is a fine control for worsening — excluding it would also exclude
      // the days right after a real trigger's effect, and the trigger could
      // then never show up before controls); for improvements, the same
      // bad starting level
      var nearCase = new Array(n).fill(false);
      for (var c = 0; c < n; c++) {
        if (!isCase[c]) continue;
        for (var b = Math.max(0, c - SETTINGS.buffer); b <= Math.min(n - 1, c + SETTINGS.buffer); b++) nearCase[b] = true;
      }
      function control(t) {
        if (diff[t] === null || baseAcute[t] || outcomeAcute(t) || nearCase[t]) return false;
        if (dir === "worse" ? diff[t] >= v.threshold - EPS : diff[t] <= -v.threshold + EPS) return false;
        if (dir === "better" && base[t] < v.threshold - EPS) return false;
        return true;
      }
      var isControl = [];
      for (var t2 = 0; t2 < n; t2++) isControl.push(control(t2));

      var strata = [];   // [{ t, controls: [t] }]
      cases.forEach(function (t) {
        var ctl = [];
        for (var d = Math.max(0, t - SETTINGS.controlRange); d <= Math.min(n - 1, t + SETTINGS.controlRange); d++) {
          if (isControl[d]) ctl.push(d);
        }
        if (ctl.length >= SETTINGS.minControls) strata.push({ t: t, controls: ctl });
      });

      var entry = {
        version: v.id,
        direction: dir,
        cases: strata.length,
        casesNeeded: SETTINGS.minCases,
        enough: strata.length >= SETTINGS.minCases,
        hits: []
      };
      results.push(entry);
      if (!entry.enough) return;

      WINDOWS.forEach(function (w) {
        var observed = {}, expected = {}, used = 0;
        strata.forEach(function (s) {
          var caseSet = exposure(s.t, w, dir);
          if (!caseSet) return;
          var ctl = s.controls.map(function (c) { return exposure(c, w, dir); }).filter(Boolean);
          if (ctl.length < SETTINGS.minControls) return;
          used++;
          Object.keys(caseSet).forEach(function (f) { observed[f] = (observed[f] || 0) + 1; });
          var share = 1 / ctl.length;
          ctl.forEach(function (set) {
            Object.keys(set).forEach(function (f) { expected[f] = (expected[f] || 0) + share; });
          });
        });
        Object.keys(observed).forEach(function (f) {
          var o = observed[f], e = expected[f] || 0;
          if (o < SETTINGS.minExposedCases || (eatenDays[dir][f] || 0) < SETTINGS.minEatenDays) return;
          var j = judge(o, e);
          if (j.lower <= 1) return;
          entry.hits.push({
            feature: f,
            kind: features[f].kind,
            label: features[f].label,
            combo: features[f].combo || null,
            window: w.id,
            exposed: o,
            cases: used,
            expected: e,
            ratio: j.ratio,
            shrunk: j.shrunk,
            lower: j.lower,
            upper: j.upper,
            eatenDays: eatenDays[dir][f]
          });
        });
      });
    });
  });

  // How many versions agree on each (direction, window, feature).
  var agree = {};
  results.forEach(function (r) {
    r.hits.forEach(function (h) {
      var k = r.direction + "|" + h.window + "|" + h.feature;
      agree[k] = (agree[k] || 0) + 1;
    });
  });
  var KIND_ORDER = { group: 0, combo: 1, trait: 2, time: 3, weekend: 4, ingredient: 5 };
  results.forEach(function (r) {
    r.hits.forEach(function (h) { h.versionsAgreeing = agree[r.direction + "|" + h.window + "|" + h.feature]; });
    r.hits.sort(function (a, b) {
      return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.lower - a.lower || (a.label < b.label ? -1 : 1);
    });
  });

  return {
    days: checkins.length,
    meals: events.length,
    combos: combos.map(function (c, ci) { return { key: "combo:" + ci, members: c, label: features["combo:" + ci].label }; }),
    features: features,
    results: results
  };
}

// Plain-language sentence for a hit — careful wording: a suspicion.
export function describeHit(h, direction) {
  var w = WINDOWS.filter(function (x) { return x.id === h.window; })[0];
  var what = direction === "worse" ? "got worse" : "got better";
  return h.label + ": eaten " + w.label + " in " + h.exposed + " of " + h.cases +
    " days that " + what + " (about " + (Math.round(h.expected * 10) / 10) + " expected).";
}

// One entry per feature for a version and direction, its windows in order:
// what the Patterns page shows as one card each. Keeps the order of
// entry.hits (groups first, strongest first).
export function groupHits(entry) {
  var byFeature = {};
  var order = [];
  (entry.hits || []).forEach(function (h) {
    if (!byFeature[h.feature]) {
      byFeature[h.feature] = { feature: h.feature, kind: h.kind, label: h.label, combo: h.combo, otherVersions: 0, windows: [] };
      order.push(h.feature);
    }
    var g = byFeature[h.feature];
    g.windows.push(h);
    g.otherVersions = Math.max(g.otherVersions, (h.versionsAgreeing || 1) - 1);
  });
  var rank = {};
  WINDOWS.forEach(function (w, i) { rank[w.id] = i; });
  return order.map(function (f) {
    byFeature[f].windows.sort(function (a, b) { return rank[a.window] - rank[b.window]; });
    return byFeature[f];
  });
}

// The same as describeHit() without the feature's name, for a card that
// already shows it: "2–3 days before: 9 of 14 days that got worse (about 3.1 expected)."
export function describeWindow(h, direction) {
  var w = WINDOWS.filter(function (x) { return x.id === h.window; })[0];
  var label = w.label.charAt(0).toUpperCase() + w.label.slice(1);
  var expected = h.expected < 0.05 ? "almost none" : "about " + (Math.round(h.expected * 10) / 10);
  return label + ": " + h.exposed + " of " + h.cases + " days that got " + (direction === "worse" ? "worse" : "better") +
    " (" + expected + " expected).";
}
