// Scores (0 worst, 1 best), hard limits, the composite and the tiers. The only ranking in the tool.

import { clamp, hasPoint, isNum, metresBetween } from './geo.js';

export const TIER_SCORE = { 1: 1, 2: 0.65, 3: 0.3, 4: 0 };
export const TIER_CUTS = [0.1, 0.3, 0.6]; // Tier 1 is the top 10 percent, then the next 20, then the next 30.
const BUILDING_TRUST = 0.6; // Building-group photos show the building and model units, not your unit.
const FLOOR_LEVELS = [0, 3, 8, 18]; // Typical floor for each Jev floor_estimate level.
const ENOUGH_SAVED = 0.7; // Share of the highest rent. Below it, cheaper is no longer better: it is another kind of home.
export const ANY_RENT = 100; // limits.fair_max, in percent over similar homes: this much is no limit.
export const ODDLY_CHEAP = 0.3; // Share under similar homes: an income limit, a room in a shared home, or a false listing.
const PASS2 = ['views', 'light', 'windows', 'renovation', 'space'];

// Same ids, order and weights as criteria.py; a test holds them together.
export const DEFAULT_WEIGHTS = {
  price: 8, value: 5, neighborhood: 10, subway: 5, lines: 2, travel: 6, size: 6, bedrooms: 3, floor: 4,
  move_in: 3, deal: 2, sunlight: 7, views: 5, light: 7, windows: 4, renovation: 6, space: 4,
};
export const CRITERION_IDS = Object.keys(DEFAULT_WEIGHTS);

export const GROUPS = [
  { id: 'cost', label: 'Cost', criteria: ['price', 'value', 'deal'] },
  { id: 'location', label: 'Location', criteria: ['neighborhood', 'subway', 'lines', 'travel'] },
  { id: 'light', label: 'Light', criteria: ['sunlight', 'light', 'windows', 'views', 'floor'] },
  { id: 'space', label: 'Space', criteria: ['size', 'bedrooms', 'space'] },
  { id: 'ready', label: 'Move-in ready', criteria: ['renovation', 'move_in'] },
];

export const AMENITY_LABELS = {
  elevator: 'Elevator', doorman: 'Doorman', laundry_in_unit: 'Washer/dryer in unit',
  laundry_building: 'Laundry in building', dishwasher: 'Dishwasher', outdoor_space: 'Private outdoor space',
  pets: 'Pets allowed', gym: 'Gym',
};
const ZILLOW_CANNOT_FILTER = new Set(['doorman', 'laundry_building']);

// Where the rent starts until the renter says otherwise: homes at half the highest rent are another kind of home.
export const leastRent = (most) => Math.round(most / 200) * 100;

// The bedrooms a highest rent usually buys in the central areas, until the renter picks: [fewest, most], 4 means 4 or more.
export function usualBeds(most) {
  if (most < 3500) return [0, 1];
  if (most < 5000) return [1, 1];
  if (most < 7000) return [1, 2];
  return most < 9000 ? [2, 3] : [3, 4];
}

const groupById = (group) => GROUPS.find((g) => g.id === (group?.id ?? group));
const weightOf = (weights, id) => weights?.[id] ?? DEFAULT_WEIGHTS[id];

export function groupWeight(weights, group) {
  const ids = groupById(group).criteria;
  const sum = ids.reduce((total, id) => total + weightOf(weights, id), 0);
  return Math.round((sum / ids.length) * 10) / 10;
}

// Grow the members by one factor until they add up to target; a member stops at 10.
function fill(ids, shape, target, out) {
  let open = ids.filter((id) => shape[id] > 0);
  let left = target;
  while (open.length && left > 0) {
    const total = open.reduce((sum, id) => sum + shape[id], 0);
    const full = open.filter((id) => (shape[id] * left) / total >= 10);
    if (!full.length) {
      for (const id of open) out[id] = (shape[id] * left) / total;
      return 0;
    }
    for (const id of full) out[id] = 10;
    left -= 10 * full.length;
    open = open.filter((id) => !full.includes(id));
  }
  return left;
}

export function scaleGroup(weights, group, value) {
  const ids = groupById(group).criteria;
  const target = Math.round(clamp(value, 0, 10) * ids.length); // The closest mean that whole numbers can make.
  const now = Object.fromEntries(ids.map((id) => [id, clamp(weightOf(weights, id), 0, 10)]));
  const shape = ids.some((id) => now[id] > 0) ? now : DEFAULT_WEIGHTS;
  const exact = Object.fromEntries(ids.map((id) => [id, 0]));
  const left = fill(ids, shape, target, exact);
  // Members at zero join only when the others are all full.
  if (left > 0) fill(ids.filter((id) => !(shape[id] > 0)), DEFAULT_WEIGHTS, left, exact);
  const out = Object.fromEntries(ids.map((id) => [id, Math.floor(exact[id] + 1e-9)]));
  let spare = target - ids.reduce((sum, id) => sum + out[id], 0);
  for (const id of [...ids].sort((a, b) => exact[b] - out[b] - (exact[a] - out[a]))) {
    if (spare <= 0) break;
    if (out[id] < 10) {
      out[id] += 1;
      spare -= 1;
    }
  }
  return { ...weights, ...out };
}

// Python's sum() of floats (compensated), or a score near a rounding tie comes out one step off.
function total(values) {
  let sum = 0;
  let lost = 0;
  for (const x of values) {
    const next = sum + x;
    lost += Math.abs(sum) >= Math.abs(x) ? sum - next + x : x - next + sum;
    sum = next;
  }
  return sum + lost;
}

// Python's round(x, 4), so scores and ties match what the tool ranked before.
export function round4(x) {
  const y = x * 1e4;
  if (Math.abs(y - Math.floor(y) - 0.5) > 1e-6) return Math.round(y) / 1e4;
  const t = x * 32;
  if (Number.isInteger(t) && t % 2 !== 0) { // An exact tie goes to the even digit.
    const n = Math.floor(y);
    return (n % 2 === 0 ? n : n + 1) / 1e4;
  }
  return Number(x.toFixed(4));
}

function roundHalfEven(x) {
  const n = Math.floor(x);
  if (x - n !== 0.5) return Math.round(x);
  return n % 2 === 0 ? n : n + 1;
}

// Whole days since 1970 of a YYYY-MM-DD text, or null.
export function dayNumber(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').slice(0, 10));
  if (!m) return null;
  const time = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(time).toISOString().startsWith(m[0]) ? time / 86_400_000 : null;
}

export function effectivePrice(home, limits) {
  const net = home.net_effective;
  if (limits?.use_net_effective && isNum(net) && net > 0) return net;
  return home.price;
}

// How much the photo scores count, 0.3 to 1: less when the photos may not show this unit.
export function photoTrust(home) {
  const real = home.inspection?.judgments?.real_unit?.p ?? 1;
  const trust = clamp(0.3 + 0.7 * real);
  return home.kind === 'building_group' ? trust * BUILDING_TRUST : trust;
}

export function estimatedFloor(home) {
  const probabilities = home.inspection?.judgments?.floor_estimate?.probabilities;
  if (!probabilities || !Object.keys(probabilities).length) return null;
  return total(Object.entries(probabilities)
    .filter(([level]) => Number(level) < FLOOR_LEVELS.length)
    .map(([level, p]) => FLOOR_LEVELS[Number(level)] * p));
}

// The floor, unless the unit number promises one its building does not have: "36A" in an eight-storey house.
export function believedFloor(home, ctx) {
  if (!isNum(home.floor)) return null;
  return home.source !== 'own' && ctx.light?.get(home.id)?.floorKnown === false ? null : home.floor;
}

// Average minutes to the renter's places, or null when none is known.
export function averageTrip(home, ctx) {
  let sum = 0;
  let n = 0;
  for (const minutes of ctx.trips?.get(home.id) || []) {
    if (isNum(minutes)) {
      sum += minutes;
      n += 1;
    }
  }
  return n ? sum / n : null;
}

// Average minutes to Midtown and Downtown: how central a home is, for a renter who has named no places.
export function centralTrip(home, ctx) {
  if (ctx.places?.length) return null;
  const minutes = (ctx.central?.get(home.id) || []).filter(isNum);
  return minutes.length ? minutes.reduce((a, b) => a + b) / minutes.length : null;
}

export function criterionScores(home, ctx) {
  const limits = ctx.limits || {};
  const s = {};
  for (const id of CRITERION_IDS) s[id] = null;

  const price = effectivePrice(home, limits);
  const high = limits.price_max || 0;
  const low = Math.max(limits.price_min || 0, ENOUGH_SAVED * high);
  if (isNum(price) && price > 0 && high > 0) {
    s.price = high > low ? clamp((high - price) / (high - low)) : Number(price <= high);
  }
  const gap = ctx.fair?.get(home.id)?.gap;
  if (isNum(gap)) s.value = gap >= ODDLY_CHEAP ? 0 : clamp(0.5 + gap / 0.3); // Too cheap to be a bargain.

  if (home.area_id != null) s.neighborhood = TIER_SCORE[ctx.areas.tierOf(home.area_id, ctx.tiers).tier];
  if (home.subway) {
    s.subway = clamp((15 - home.subway.walk_min) / 12);
    s.lines = clamp((home.lines_nearby?.length || 0) / 8);
  }
  const trip = averageTrip(home, ctx) ?? centralTrip(home, ctx);
  if (trip !== null) s.travel = clamp((50 - trip) / 40);

  const sqft = home.sqft || home.sqft_estimated;
  if (sqft) s.size = clamp((sqft - 450) / 850);
  if (isNum(home.beds)) s.bedrooms = clamp((home.beds - (limits.beds_min ?? 0) + 1) / 3);

  const said = believedFloor(home, ctx);
  if (home.is_penthouse) {
    s.floor = 1;
  } else if (said !== null) {
    s.floor = clamp((said - 1) / 19);
  } else {
    const floor = estimatedFloor(home);
    if (floor !== null) s.floor = 0.5 + (clamp((floor - 1) / 19) - 0.5) * photoTrust(home);
  }

  const available = dayNumber(home.available_at);
  const start = dayNumber(limits.move_in_from);
  const end = dayNumber(limits.move_in_by);
  if (available !== null && start !== null && end !== null) {
    if (start <= available && available <= end) s.move_in = 1;
    else if (available < start) s.move_in = Math.max(0.2, 1 - (start - available) / 60);
    else s.move_in = clamp(0.6 - (available - end) / 30);
  }

  const { net_effective: net, price: gross, months_free: months, lease_months: lease } = home;
  if (isNum(net) && net > 0 && isNum(gross) && gross > net) s.deal = clamp((1 - net / gross) / 0.12);
  else if (isNum(months)) s.deal = months ? clamp(months / (lease || 12) / 0.12) : 0;

  const hours = ctx.light?.get(home.id)?.expected;
  if (isNum(hours)) s.sunlight = clamp(hours / 6);

  for (const id of PASS2) {
    const score = home.inspection?.judgments?.[id]?.score;
    // Pulled toward 0.5 when the photos are doubtful.
    if (isNum(score)) s[id] = 0.5 + (score - 0.5) * photoTrust(home);
  }

  for (const id of CRITERION_IDS) if (s[id] !== null) s[id] = round4(s[id]);
  return s;
}

// What the limits need once per pass, not once per home.
export function prepareLimits(ctx) {
  const limits = ctx.limits || {};
  return {
    ctx,
    limits,
    sources: limits.sources ?? ['streeteasy', 'zillow'],
    selected: new Set((limits.areas || []).map(Number)),
    start: dayNumber(limits.move_in_from),
    end: dayNumber(limits.move_in_by),
  };
}

// Every limit the home fails, in a fixed order: the first one is the reason it is counted under.
export function failures(home, p) {
  const { limits, ctx } = p;
  const out = [];
  const fail = (key, reason) => out.push({ key, reason });

  const own = home.source === 'own'; // The visitor added it, so no site and no unlisted area rules it out.
  if (!own && !p.sources.includes(home.source)) fail('sources', 'Source turned off');
  if (home.kind === 'building_group' && !(limits.include_building_groups ?? true)) {
    fail('include_building_groups', 'Zillow building group');
  }
  const price = effectivePrice(home, limits);
  if (!isNum(price) || price <= 0) {
    fail('no_price', 'No price');
  } else {
    if (!limits.no_budget && price > (limits.price_max ?? 1e9)) fail('price_max', 'Over budget');
    if (price < (limits.price_min ?? 0)) fail('price_min', 'Under minimum rent');
  }
  const { beds, baths } = home;
  if (beds == null) {
    fail('beds_unknown', 'Unknown bedrooms');
  } else {
    if (beds < (limits.beds_min ?? 0)) fail('beds_min', 'Too few bedrooms');
    if ((limits.beds_max ?? 4) < 4 && beds > limits.beds_max) fail('beds_max', 'Too many bedrooms');
  }
  if (isNum(baths) && baths < (limits.baths_min ?? 0)) fail('baths_min', 'Too few bathrooms');
  if (home.sqft && home.sqft < (limits.sqft_min ?? 0)) fail('sqft_min', 'Too small');
  const placed = !own || ctx.areas.byId.has(home.area_id);
  if (placed && !ctx.areas.inSelection(home.area_id, p.selected)) fail('areas', 'Outside selected areas');
  if (ctx.areas.tierOf(home.area_id, ctx.tiers).tier > (limits.max_tier ?? 4)) {
    fail('max_tier', 'Neighborhood tier too low');
  }
  if (home.subway && home.subway.walk_min > (limits.max_walk_min ?? 99)) {
    fail('max_walk_min', 'Too far from the subway');
  }
  if (limits.max_travel_min > 0) {
    const trip = averageTrip(home, ctx) ?? centralTrip(home, ctx);
    if (trip !== null && trip > limits.max_travel_min) fail('max_travel_min', ctx.places?.length ? 'Too far from your places' : 'Too far from the center');
  }
  if (limits.sun_min > 0) {
    const hours = ctx.light?.get(home.id)?.expected;
    if (isNum(hours) && hours < limits.sun_min) fail('sun_min', 'Too little sun');
  }
  if (limits.fair_max < ANY_RENT) {
    const gap = ctx.fair?.get(home.id)?.gap;
    if (isNum(gap) && -gap * 100 > limits.fair_max + 1e-9) fail('fair_max', 'Dearer than similar homes');
  }
  if (limits.no_ground_floor && home.floor === 0) fail('no_ground_floor', 'Ground floor');
  const available = dayNumber(home.available_at);
  if (p.end !== null && available !== null && available > p.end) fail('move_in_by', 'Available too late');
  if (limits.strict_move_in) {
    if (available === null) fail('strict_move_in', 'No move-in date');
    else if (p.start !== null && p.start - available > 14) fail('strict_move_in', 'Available too early');
  }
  for (const need of limits.must_have || []) {
    if (home.amenities?.[need] === false) fail(`must_have:${need}`, 'Missing a must-have');
  }
  return out;
}

export const failedLimits = (home, ctx) => failures(home, prepareLimits(ctx));

// The homes within the limits; `but` leaves one limit out, to see what it does.
export function within(homes, ctx, but = null) {
  const limits = prepareLimits(ctx);
  return homes.filter((home) => failures(home, limits).every(({ key }) => key === but));
}

export function composite(scores, weights) {
  let all = 0;
  const parts = [];
  for (const id in scores) {
    const w = Math.max(0, weights?.[id] ?? 0);
    all += w;
    parts.push(w * (scores[id] ?? 0.5));
  }
  return all === 0 ? 0.5 : round4(total(parts) / all);
}

export function tierForRank(index, count) {
  const position = index / Math.max(count, 1);
  const cut = TIER_CUTS.findIndex((c) => position < c);
  return cut < 0 ? 4 : cut + 1;
}

// Best score first, then the lower rent.
export const compareRanked = (a, b) => b.score - a.score
  || (a.price_used || 0) - (b.price_used || 0)
  || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function scored(home, ctx) {
  const scores = criterionScores(home, ctx);
  return { ...home, floor: believedFloor(home, ctx), scores, score: composite(scores, ctx.weights), price_used: effectivePrice(home, ctx.limits) };
}

export function rank(homes, ctx) {
  const prep = prepareLimits(ctx);
  const kept = [];
  const excluded = {};
  for (const home of homes) {
    const failed = failures(home, prep);
    if (failed.length) excluded[failed[0].reason] = (excluded[failed[0].reason] || 0) + 1;
    else kept.push(scored(home, ctx));
  }
  kept.sort(compareRanked);
  kept.forEach((home, index) => {
    home.rank = index + 1;
    home.tier = tierForRank(index, kept.length);
    home.area_tier = ctx.areas.tierOf(home.area_id, ctx.tiers).tier;
    const estimate = home.floor != null || home.is_penthouse ? null : estimatedFloor(home);
    home.floor_estimated = estimate === null ? null : roundHalfEven(estimate);
  });
  return { homes: kept, excluded, total: homes.length };
}

const WORDS = {
  street: 'st', avenue: 'ave', av: 'ave', east: 'e', west: 'w', north: 'n', south: 's', place: 'pl',
  boulevard: 'blvd', drive: 'dr', road: 'rd', lane: 'ln', terrace: 'ter', parkway: 'pkwy', square: 'sq', plaza: 'plz',
};

// Same key as dedupe.street_key.
export function streetKey(street) {
  return String(street || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean)
    .map((t) => (Object.hasOwn(WORDS, t) ? WORDS[t] : t).replace(/^(\d+)(st|nd|rd|th)$/, '$1'))
    .join(' ');
}

// An address only names a building when it has a house number: "Bank St" alone is a whole street.
const addressKey = (home) => {
  const key = streetKey(home.street);
  return /^\d/.test(key) ? key : '';
};

function sameBuilding(a, aKey, b, bKey) {
  const metres = hasPoint(a) && hasPoint(b) ? metresBetween(a, b) : null;
  // The distance guard keeps "100 Main St" in two boroughs apart.
  if (aKey && aKey === bKey && (metres === null || metres <= 250)) return true;
  return metres !== null && metres <= 15;
}

// The best homes to go and see: one per building, unless the visitor added both. `ranked` is rank().homes, best first.
export function five(ranked, marks = {}, n = 5) {
  const picks = [];
  for (const home of ranked) {
    if (marks?.[home.id]?.state === 'pass') continue;
    const key = addressKey(home);
    const pick = home.source !== 'own' && picks.find((p) => sameBuilding(p.home, p.key, home, key));
    if (pick) pick.more.push(home.id);
    else if (picks.length < n) picks.push({ home, key, more: [] });
  }
  return picks.map((p) => ({ ...p.home, more: p.more }));
}

// Must-haves that the Zillow search cannot filter, for homes only Zillow listed.
export function unverifiedMustHaves(home, limits) {
  if (home.source !== 'zillow' || home.sources?.includes('streeteasy')) return [];
  return (limits?.must_have || []).filter((a) => ZILLOW_CANNOT_FILTER.has(a)).map((a) => AMENITY_LABELS[a]);
}
