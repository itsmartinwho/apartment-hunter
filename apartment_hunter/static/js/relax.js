// What would change if one limit moved by one step, and whether new data is needed for the current limits.

import { isNum } from './geo.js';
import {
  AMENITY_LABELS, ANY_RENT, compareRanked, dayNumber, failures, five, prepareLimits, scored,
} from './rank.js';

const SITE = { streeteasy: 'StreetEasy', zillow: 'Zillow' };
const money = (n) => `$${n.toLocaleString('en-US')}`;
const isoDay = (day) => new Date(day * 86_400_000).toISOString().slice(0, 10);

// Each step: the failures it can lift, the limits it changes, and whether it also moves scores.
function steps(limits, ctx, near) {
  const out = [];
  const add = (key, label, patch, lifts = [key], rescore = false) => out.push({ key, label, patch, lifts, rescore });

  if (isNum(limits.price_max) && !limits.no_budget) {
    for (const more of [250, 500]) {
      add(`price_max:${more}`, `${money(more)} more`, { price_max: limits.price_max + more }, ['price_max'], true);
    }
  }
  if (limits.price_min > 0) add('price_min', 'No minimum rent', { price_min: 0 }, ['price_min'], true);
  if (limits.beds_min > 0) {
    const beds = limits.beds_min - 1;
    add('beds_min', beds ? `${beds} bedroom${beds === 1 ? '' : 's'} or more` : 'Include studios',
      { beds_min: beds }, ['beds_min'], true);
  }
  if (isNum(limits.beds_max) && limits.beds_max < 4) {
    const beds = limits.beds_max + 1;
    add('beds_max', beds >= 4 ? 'Any number of bedrooms' : `Up to ${beds} bedroom${beds === 1 ? '' : 's'}`,
      { beds_max: beds });
  }
  if (limits.baths_min > 0) {
    const baths = limits.baths_min > 1 ? limits.baths_min - 0.5 : 0;
    add('baths_min', baths ? `${baths} bathroom${baths === 1 ? '' : 's'} or more` : 'Any bathrooms',
      { baths_min: baths });
  }
  if (limits.sqft_min > 0) add('sqft_min', '100 ft² smaller', { sqft_min: Math.max(0, limits.sqft_min - 100) });
  if (isNum(limits.max_walk_min)) {
    add('max_walk_min', '3 more minutes to walk', { max_walk_min: limits.max_walk_min + 3 });
  }
  if (limits.max_travel_min > 0) {
    add('max_travel_min', '10 more minutes of travel', { max_travel_min: limits.max_travel_min + 10 });
  }
  if (limits.sun_min > 0) {
    const hours = Math.max(0, limits.sun_min - 1);
    add('sun_min', hours ? `${hours} h of sun` : 'Any sun', { sun_min: hours });
  }
  if (limits.fair_max < ANY_RENT) add('fair_max', '10% over similar homes', { fair_max: limits.fair_max + 10 });
  if (isNum(limits.max_tier) && limits.max_tier < 4) {
    add('max_tier', 'Include more neighborhoods', { max_tier: limits.max_tier + 1 });
  }
  const by = dayNumber(limits.move_in_by);
  if (by !== null) add('move_in_by', 'Move in 2 weeks later', { move_in_by: isoDay(by + 14) }, ['move_in_by'], true);
  if (limits.strict_move_in) add('strict_move_in', 'Any or unknown move-in date', { strict_move_in: false });
  if (limits.no_ground_floor) add('no_ground_floor', 'Allow the ground floor', { no_ground_floor: false });
  for (const need of limits.must_have || []) {
    add(`must_have:${need}`, `${AMENITY_LABELS[need] || need} not required`,
      { must_have: limits.must_have.filter((m) => m !== need) });
  }

  const onlyArea = new Set();
  for (const { home, failed } of near) {
    if (failed.length === 1 && failed[0].key === 'areas' && ctx.areas.byId.has(home.area_id)) {
      onlyArea.add(home.area_id);
    }
  }
  for (const id of onlyArea) {
    add(`areas:${id}`, `Add ${ctx.areas.byId.get(id).name}`, { areas: [...(limits.areas || []), id] }, ['areas']);
  }

  const sources = limits.sources ?? Object.keys(SITE);
  for (const site of Object.keys(SITE)) {
    if (!sources.includes(site)) {
      add(`sources:${site}`, `Include ${SITE[site]}`, { sources: [...sources, site] }, ['sources']);
    }
  }
  if (limits.include_building_groups === false) {
    add('include_building_groups', 'Include building groups', { include_building_groups: true });
  }
  return out;
}

export function relaxations(homes, ctx, marks = {}) {
  const prep = prepareLimits(ctx);
  const matching = [];
  const near = [];
  for (const home of homes) {
    if (marks?.[home.id]?.state === 'pass') continue;
    const failed = failures(home, prep);
    if (failed.length) near.push({ home, failed });
    else matching.push(home);
  }
  const base = matching.map((h) => scored(h, ctx)).sort(compareRanked);

  const out = [];
  for (const step of steps(ctx.limits || {}, ctx, near)) {
    const next = { ...ctx, limits: { ...ctx.limits, ...step.patch } };
    const nextPrep = prepareLimits(next);
    const lifts = new Set(step.lifts);
    const opened = near
      .filter(({ home, failed }) => failed.every((f) => lifts.has(f.key)) && !failures(home, nextPrep).length)
      .map((n) => n.home);
    if (!opened.length) continue;
    const ids = new Set(opened.map((h) => h.id));
    const old = step.rescore ? matching.map((h) => scored(h, next)) : base;
    const all = old.concat(opened.map((h) => scored(h, next))).sort(compareRanked);
    out.push({
      key: step.key, label: step.label, patch: step.patch, opens: opened.length,
      top: five(all, marks).filter((h) => ids.has(h.id)).length,
    });
  }
  return out.sort((a, b) => b.top - a.top || b.opens - a.opens);
}

// True when the last search could not have fetched everything the current limits allow.
export function widerThanLastSearch(limits, lastSearchLimits, areas) {
  const last = lastSearchLimits;
  if (!last) return false;
  const more = (a, b) => isNum(a) && isNum(b) && a > b;
  if (limits.no_budget ? !last.no_budget : !last.no_budget && more(limits.price_max, last.price_max)) return true;
  if (more(last.price_min, limits.price_min)) return true;
  if (more(last.beds_min, limits.beds_min) || more(limits.beds_max, last.beds_max)) return true;
  if (more(last.sqft_min, limits.sqft_min) || more(last.baths_min, limits.baths_min)) return true;
  if (limits.move_in_by && last.move_in_by && limits.move_in_by > last.move_in_by) return true;
  if (Array.isArray(last.sources) && (limits.sources || []).some((s) => !last.sources.includes(s))) return true;
  if (Array.isArray(last.must_have) && last.must_have.some((m) => !(limits.must_have || []).includes(m))) return true;
  if (!Array.isArray(last.areas)) return false;
  const searched = new Set(last.areas.map(Number));
  return (limits.areas || []).some((id) => !areas.covered(Number(id), searched));
}
