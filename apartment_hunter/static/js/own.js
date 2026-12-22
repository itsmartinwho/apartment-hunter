// A home the visitor adds: the same record the tool keeps, worked out from an address and a few facts.
// Nothing is guessed: what the visitor did not say stays unknown.

import { insideRing, isNum, metresBetween, metresForWalk, toXY, walkMinutes } from './geo.js';
import { findPlaces } from './places.js';

export const OWN = 'own';
const LINES_WALK_MIN = 8; // As in enrich.py.
const MAX_FLOOR = 110;

const FLOORS = [
  [/^(\d{1,2})\s*-?\s*[A-Z]{1,2}$/, (m) => +m[1]], // 11C, 9B, 28H
  [/^(\d{3,4})$/, (m) => +m[1].slice(0, -2)], // 801 -> 8, 2406 -> 24
  [/^[A-Z](\d{1,2})[A-Z]$/, (m) => +m[1]], // S9C -> 9
  [/^(\d{1,2})(?:ST|ND|RD|TH)?\s*(?:FL|FLR|FLOOR)$/, (m) => +m[1]], // 4th Floor
];

// The floor a unit's label states, as parse_floor in enrich.py: {floor, penthouse}.
export function floorOf(unit) {
  let label = String(unit || '').trim().toUpperCase();
  for (let i = 0; i < 2; i += 1) label = label.replace(/^(#|APARTMENT|APT\.?|UNIT|NO\.?|SUITE|STE\.?)\s*/, '').trim();
  label = label.replace(/^[#\-/ ]+/, '').trim();
  if (label.startsWith('PH') || label.includes('PENTHOUSE')) return { floor: null, penthouse: true };
  if (['GARDEN', 'GRDN', 'GROUND', 'GF', 'G/F', 'BSMT', 'BASEMENT', 'LL', 'LOWER LEVEL', 'CELLAR'].includes(label)) return { floor: 0, penthouse: false };
  for (const [pattern, read] of FLOORS) {
    const m = pattern.exec(label);
    if (!m) continue;
    const floor = read(m);
    return { floor: floor > 0 && floor <= MAX_FLOOR ? floor : null, penthouse: false };
  }
  return { floor: null, penthouse: false };
}

// The smallest named neighborhood around a point, or null outside all of them.
export function areaAt(outlines, lat, lon) {
  const [x, y] = toXY(lat, lon);
  let best = null;
  for (const area of outlines || []) {
    if ((!best || area.level > best.level) && insideRing(x, y, area.ring)) best = area;
  }
  return best;
}

export function subwayNear(stations, point) {
  let nearest = null;
  let least = Infinity;
  const reach = metresForWalk(LINES_WALK_MIN);
  const lines = new Set();
  for (const station of stations) {
    const metres = metresBetween(point, station);
    if (metres < least) {
      least = metres;
      nearest = station;
    }
    if (metres <= reach) for (const line of station.lines) lines.add(line);
  }
  return {
    subway: nearest && { station: nearest.name, lines: [...nearest.lines], distance_m: Math.round(least), walk_min: Math.round(walkMinutes(least) * 10) / 10 },
    lines_nearby: [...lines].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)),
  };
}

const number = (v, low, high) => (isNum(v) && v >= low && v <= high ? v : null);
const text = (v, most) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, most) : null);

// Only an ordinary web address ever becomes a link.
export function webLink(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.username ? url.href : null;
  } catch {
    return null;
  }
}

// What still has to be filled in before a home can be ranked.
export function missingFacts(facts) {
  return [
    isNum(facts.lat) && isNum(facts.lon) ? null : 'address',
    number(facts.price, 100, 200_000) === null ? 'price' : null,
    number(facts.beds, 0, 20) === null ? 'beds' : null,
  ].filter(Boolean);
}

// `facts` as the form holds them; `before` is the same home as it was, when it is being changed.
export function ownHome(facts, { outlines, stations, now, id, before = null }) {
  if (missingFacts(facts).length) throw new Error('A home needs an address, a rent and its bedrooms');
  const { lat, lon } = facts;
  const area = areaAt(outlines, lat, lon);
  const unit = text(facts.unit, 24);
  const label = floorOf(unit);
  const floor = number(facts.floor, 0, MAX_FLOOR) ?? label.floor;
  const price = facts.price;
  const net = number(facts.net_effective, 100, price - 1);
  const history = before?.price_history || [];
  return {
    id: before?.id || id, source: OWN, kind: 'unit', url: webLink(facts.url), title: facts.street, street: facts.street, unit,
    lat, lon, area_id: area?.id ?? null, area_name: area?.name ?? null, borough: area?.borough ?? null,
    price, price_is_from: false, net_effective: net, months_free: number(facts.months_free, 0, 12), lease_months: number(facts.lease_months, 1, 60),
    beds: facts.beds, baths: number(facts.baths, 0.5, 20), sqft: number(facts.sqft, 100, 20_000), sqft_estimated: null,
    available_at: /^\d{4}-\d{2}-\d{2}$/.test(facts.available_at || '') ? facts.available_at : null,
    floor, is_penthouse: label.penthouse && !isNum(facts.floor), floor_source: isNum(floor) || label.penthouse ? 'unit' : null,
    ...subwayNear(stations, { lat, lon }),
    amenities: { ...facts.amenities }, unverified_must_have: [], inspection: null,
    detail: text(facts.description, 6000) ? { description: text(facts.description, 6000), amenities: [] } : null,
    photos: [], photo_keys: [...(facts.photo_keys || [])],
    first_seen: before?.first_seen || now, last_seen: now,
    price_history: history.at(-1)?.price === price ? history : [...history, { t: now, price }],
  };
}

// Looks a typed address up in the city's own list, on this computer: [{label, detail, borough, lat, lon, kind}].
export function addressFinder(addresses, outlines) {
  return (query) => findPlaces(query, { addresses, neighborhoods: outlines || [] }, 8).filter((hit) => hit.kind === 'address')
    .map((hit) => ({ ...hit, borough: areaAt(outlines, hit.lat, hit.lon)?.borough || null }));
}
