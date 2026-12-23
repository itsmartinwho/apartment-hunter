// From two captured search pages to one list of homes: read, joined where both sites show the same home, completed
// from the map, and laid over what this browser already keeps. The same rules as pipeline.py, dedupe.py and store.py.

import { hasPoint, isNum, metresBetween } from './geo.js';
import { areaAt, floorOf, subwayNear } from './own.js';
import * as streeteasy from './sources/streeteasy.js';
import * as zillow from './sources/zillow.js';

export const SOURCES = { streeteasy, zillow };

// Which pages a search opens. More than one page a site splits the rent range, so each brings other homes.
function rentBands(limits, count) {
  const low = Math.max(limits.price_min || 0, 0);
  if (limits.no_budget && count <= 1) return [[low, 0]];
  const high = limits.no_budget ? 10_000 : limits.price_max || 10_000;
  if (count <= 1) return [[low, high]];
  const start = Math.max(low, Math.trunc(high * 0.35));
  const width = (high - start) / count;
  const edges = [low, ...Array.from({ length: count - 1 }, (_, i) => Math.trunc(start + width * (i + 1))), high];
  return edges.slice(1).map((to, i) => [i ? edges[i] + 1 : edges[0], limits.no_budget && i === count - 1 ? 0 : to]);
}

export function searchPages(limits, count, lists) {
  return Object.keys(SOURCES).filter((site) => (limits.sources || Object.keys(SOURCES)).includes(site))
    .flatMap((site) => rentBands(limits, count).map(([low, high]) => ({ site, url: SOURCES[site].searchUrl({ ...limits, price_min: low, price_max: high }, lists) })));
}

// One captured page: complete records from the page win over the lighter ones its map was sent.
export function readCapture(site, { extracted, answers = [] }) {
  const source = SOURCES[site];
  const homes = new Map();
  let total = null;
  const take = (read) => {
    for (const home of read.listings) if (!homes.has(home.id)) homes.set(home.id, home);
    total = read.total || total;
  };
  try {
    take(source.readPage(extracted));
  } catch { /* A page in a new shape must not hide what its map was sent. */ }
  for (const { status, body } of answers) {
    if (status >= 400) continue;
    try {
      take(source.readMap(body));
    } catch { /* The same the other way round. */ }
  }
  return { listings: [...homes.values()], total };
}

// The same home on both sites ----------------------------------------------------------------------------------------

const WORDS = { street: 'st', avenue: 'ave', av: 'ave', east: 'e', west: 'w', north: 'n', south: 's', place: 'pl', boulevard: 'blvd', drive: 'dr', road: 'rd', lane: 'ln', terrace: 'ter', parkway: 'pkwy', square: 'sq', plaza: 'plz' };
const NEAR_M = 30;
const PRICE_TOLERANCE = 0.03;

export const streetKey = (street) => (street || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
  .map((word) => (WORDS[word] || word).replace(/^(\d+)(st|nd|rd|th)$/, '$1')).join(' ');
export const unitKey = (unit) => (unit || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(APT|UNIT|NO|APARTMENT)/, '');
const keyOf = (home) => {
  const [street, unit] = [streetKey(home.street), unitKey(home.unit)];
  return street && unit ? `${street}|${unit}` : null;
};
const blank = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

function joined(home, other) {
  const out = { ...home };
  for (const [key, value] of Object.entries(other)) if (blank(out[key]) && !blank(value)) out[key] = value;
  if ((other.photos || []).length > (home.photos || []).length) Object.assign(out, { photos: other.photos, photo_count: other.photo_count });
  out.urls = { ...other.urls, ...Object.fromEntries(Object.entries(home.urls || {}).filter(([, url]) => url)) };
  out.sources = [...new Set([home.source, other.source])].sort();
  out.merged_ids = [...new Set([...(home.merged_ids || [home.id]), other.id])].sort();
  return out;
}

const samePlace = (a, b) => (a.beds ?? null) === (b.beds ?? null) && hasPoint(a) && hasPoint(b) && isNum(a.price) && isNum(b.price)
  && metresBetween(a, b) <= NEAR_M && Math.abs(a.price - b.price) <= PRICE_TOLERANCE * Math.max(a.price, b.price);

export function joinSites(homes) {
  const first = homes.filter((home) => home.source === 'streeteasy');
  const byKey = new Map(first.map((home) => [keyOf(home), home.id]).filter(([key]) => key));
  const out = new Map(first.map((home) => [home.id, home]));
  for (const home of homes.filter((h) => h.source !== 'streeteasy')) {
    let same = null;
    if (home.kind === 'unit') {
      same = byKey.get(keyOf(home))
        // Two different unit numbers are two homes, even in one building at one rent.
        || first.find((one) => samePlace(one, home) && !(unitKey(one.unit) && unitKey(home.unit)))?.id;
    }
    if (same) out.set(same, joined(out.get(same), home));
    else out.set(home.id, home);
  }
  return [...out.values()];
}

// What the map knows about a home ------------------------------------------------------------------------------------

const SQFT_BY_BEDS = [450, 650, 900, 1200, 1500];
const plainName = (name) => (name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const guessSize = (beds, baths) => (isNum(beds) ? SQFT_BY_BEDS[Math.min(Math.trunc(beds), 4)] : 650) + Math.max(0, Math.round(((baths || 1) - 1) * 2)) * 40;

export function completer({ areas, outlines, stations }) {
  const byName = new Map();
  for (const area of [...areas].sort((a, b) => b.level - a.level)) {
    byName.set(plainName(area.name), area);
    if (area.short && !byName.has(plainName(area.short))) byName.set(plainName(area.short), area);
  }
  return (home) => {
    const area = byName.get(plainName(home.area_name)) || (hasPoint(home) ? areaAt(outlines, home.lat, home.lon) : null);
    const { floor, penthouse } = floorOf(home.unit);
    return {
      ...home, ...(hasPoint(home) ? subwayNear(stations, home) : { subway: null, lines_nearby: [] }),
      area_id: area?.id ?? null, area_name: area?.name ?? home.area_name ?? null, borough: area?.borough ?? null,
      floor, is_penthouse: penthouse, floor_source: floor !== null || penthouse ? 'unit' : null,
      sqft_estimated: home.sqft ? null : guessSize(home.beds, home.baths),
    };
  };
}

// Over what is kept --------------------------------------------------------------------------------------------------

const FULL_ONLY = ['net_effective', 'months_free', 'lease_months', 'available_at', 'sqft']; // A complete record states these even when empty.
const PRICES_KEPT = 20;

function prices(home, old, absorbed, firstSeen, now) {
  let history = old?.price_history || [];
  if (!history.length) history = absorbed.map((one) => one.price_history || []).filter((h) => h.length).sort((a, b) => (a[0].t < b[0].t ? -1 : 1))[0] || [];
  if (!isNum(home.price)) return history;
  if (history.length) return (history.at(-1).price === home.price ? history : [...history, { t: now, price: home.price }]).slice(-PRICES_KEPT);
  return isNum(old?.price) && old.price !== home.price ? [{ t: firstSeen, price: old.price }, { t: now, price: home.price }] : [];
}

// `reused`: ids read from a page kept from minutes ago, which must not undo anything newer.
export function layOver(kept, homes, now, reused = new Set()) {
  const out = new Map(kept.map((home) => [home.id, home]));
  let added = 0;
  for (const home of homes) {
    const old = out.get(home.id);
    if (old && reused.has(home.id)) continue;
    const others = (home.merged_ids || []).filter((id) => id !== home.id);
    const absorbed = others.map((id) => out.get(id)).filter(Boolean);
    for (const id of others) out.delete(id);
    let next = { ...home };
    if (old) { // A lighter record must not wipe out what a complete one said.
      next = { ...old, ...Object.fromEntries(Object.entries(home).filter(([, value]) => !blank(value))), unverified_must_have: home.unverified_must_have };
      if (home.detail_level === 'full') for (const key of FULL_ONLY) if (key in home) next[key] = home[key];
      if ((old.photos || []).length > (home.photos || []).length) Object.assign(next, { photos: old.photos, photo_count: old.photo_count });
      if (next.sqft) next.sqft_estimated = null;
    } else added += 1;
    const firstSeen = old?.first_seen || now;
    out.set(home.id, { ...next, first_seen: firstSeen, last_seen: now, price_history: prices(next, old, absorbed, firstSeen, now) });
  }
  return { homes: [...out.values()], added };
}
