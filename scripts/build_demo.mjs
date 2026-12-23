// Invented homes for the demo, in real buildings of the city model. Same output every run.
// Usage: node scripts/build_demo.mjs [output.json]

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildAreas } from '../apartment_hunter/static/js/areas.js';
import { City } from '../apartment_hunter/static/js/city-data.js';
import { fairRents } from '../apartment_hunter/static/js/fair.js';
import { insideRing, segmentDistance, toLatLon, toXY } from '../apartment_hunter/static/js/geo.js';
import { DEFAULT_WEIGHTS, five, rank } from '../apartment_hunter/static/js/rank.js';
import { explain } from '../apartment_hunter/static/js/reasons.js';
import { relaxations } from '../apartment_hunter/static/js/relax.js';
import { homeLight, settle, SIDE_NAMES, sidesInText } from '../apartment_hunter/static/js/sun.js';
import { buildNetwork, reach, tripMinutes } from '../apartment_hunter/static/js/travel.js';

// sun.js takes the current year; a fixed one keeps the output the same after New Year.
Date.prototype.getFullYear = () => 2027;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = `${ROOT}/apartment_hunter`;
const readJson = (path) => JSON.parse(readFileSync(`${PKG}/${path}`, 'utf8'));
const TODAY = Date.UTC(2026, 11, 22) / 86_400_000; // Only the offsets are written; this stands for "today".
const isoDay = (day) => new Date(day * 86_400_000).toISOString().slice(0, 10);

let seed = 20261223;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + rand() * (b - a);
const whole = (a, b) => Math.floor(between(a, b + 1));
const pick = (list) => list[Math.floor(rand() * list.length)];
const chance = (p) => rand() < p;
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const round = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n;
const shuffle = (list) => {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

// The city -----------------------------------------------------------------------------------------------------------

const raw = gunzipSync(readFileSync(`${PKG}/static/data/city.bin.gz`));
const city = new City(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const outlines = readJson('static/data/neighborhoods.json');
const transit = readJson('static/data/transit.json');
const AREA_LIST = readJson('data/streeteasy_areas.json').filter((a) => ['Manhattan', 'Brooklyn'].includes(a.borough));
const areas = buildAreas(AREA_LIST);
const TIERS = Object.fromEntries(Object.entries({
  1: [157, 116, 107, 105, 115, 158, 162, 113],
  2: [135, 139, 117, 108, 112, 121, 159, 305, 307, 322, 321, 306, 319, 302, 304, 301],
  3: [119, 104, 103, 109, 110, 106, 142, 138, 147, 364, 326, 303, 320, 328, 373],
  4: [144, 101, 300, 200, 400, 500],
}).flatMap(([tier, ids]) => ids.map((id) => [String(id), Number(tier)])));

function areaAt(x, y) {
  let best = null;
  for (const a of outlines) {
    if (!insideRing(x, y, a.ring)) continue;
    let size = 0;
    for (let i = 0, j = a.ring.length - 2; i < a.ring.length; j = i, i += 2) {
      size += a.ring[j] * a.ring[i + 1] - a.ring[i] * a.ring[j + 1];
    }
    size = Math.abs(size);
    if (!best || a.level > best.level || (a.level === best.level && size < best.size)) best = { ...a, size };
  }
  return best;
}

const NOT_HOMES = /Bridge|Expy|Tunnel|Ramp|Path|Crossing|Opas|Walk\b|Hwy|FDR|River Dr|Exit|Approach|Loop|Pier|Ferry/;

function streetAt(x, y) {
  let name = null;
  let best = 45;
  for (const street of city.streets) {
    const p = street.points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      if (Math.abs(p[i] - x) > 600 || Math.abs(p[i + 1] - y) > 600) continue;
      const d = segmentDistance(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]);
      if (d < best) {
        best = d;
        name = street.name;
      }
    }
  }
  return name && !NOT_HOMES.test(name) && !/^\d+ /.test(name) ? name : null;
}

// The middle of the largest block, when that middle is inside the building.
function footprint(b) {
  let out = null;
  for (let s = city.firstSolid[b]; s < city.firstSolid[b + 1]; s += 1) {
    const ring = city.ring(s);
    let area = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const cross = ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
      area += cross;
      cx += (ring[j] + ring[i]) * cross;
      cy += (ring[j + 1] + ring[i + 1]) * cross;
    }
    if (area && (!out || Math.abs(area / 2) > out.area)) {
      out = { area: Math.abs(area / 2), x: cx / (3 * area), y: cy / (3 * area), solid: s };
    }
  }
  return out && city.solidContains(out.solid, out.x, out.y) ? out : null;
}

const sites = [];
function findSite(areaId, want = () => true) {
  const outline = outlines.find((a) => a.id === areaId);
  const xs = outline.ring.filter((_, i) => i % 2 === 0);
  const ys = outline.ring.filter((_, i) => i % 2 === 1);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let tries = 0; tries < 40000; tries += 1) {
    const b = city.buildingAt(between(x0, x1), between(y0, y1), 1);
    if (b < 0 || city.height[b] > 180) continue;
    const storeys = city.storeys(b);
    if (storeys < 4 || storeys > 45 || city.height[b] < 11) continue;
    const foot = footprint(b);
    if (!foot || foot.area < 90 || foot.area > 1500) continue;
    const [lat, lon] = toLatLon(foot.x, foot.y).map((v) => round(v, 5));
    const [x, y] = toXY(lat, lon);
    if (city.buildingAt(x, y) !== b || areaAt(x, y)?.id !== areaId || city.parkAt(x, y)) continue;
    if (sites.some((s) => Math.hypot(s.x - x, s.y - y) < 70)) continue;
    const street = streetAt(x, y);
    if (!street) continue;
    const site = { b, x, y, lat, lon, street, areaId, storeys, year: city.year[b], homes: 0, units: new Set() };
    if (!want(site)) continue;
    sites.push(site);
    return site;
  }
  return null;
}

// Where and what -----------------------------------------------------------------------------------------------------

// Area id: [homes, one-bedroom rent, zip].
const INSIDE = {
  157: [8, 5200, '10014'], 115: [9, 5100, '10011'], 116: [4, 5300, '10012'], 117: [8, 4200, '10009'],
  109: [4, 4100, '10002'], 107: [2, 5600, '10012'], 105: [2, 5300, '10013'], 113: [5, 4700, '10003'],
  158: [3, 5300, '10010'], 162: [2, 5000, '10012'], 152: [8, 4100, '10019'], 122: [3, 4400, '10001'],
  132: [2, 4200, '10022'], 130: [5, 4300, '10016'], 133: [3, 4200, '10016'], 137: [8, 4500, '10024'],
  140: [7, 4000, '10028'], 142: [6, 3700, '10128'], 104: [3, 4200, '10005'], 165: [2, 3100, '10026'],
  154: [2, 3000, '10027'], 155: [2, 2900, '10029'],
  301: [7, 4000, '11222'], 302: [11, 4400, '11211'], 303: [3, 4100, '11201'], 304: [4, 3900, '11217'],
  305: [4, 4200, '11201'], 306: [4, 4100, '11217'], 307: [2, 5000, '11201'], 319: [8, 3800, '11215'],
  320: [3, 3800, '11215'], 321: [4, 3800, '11231'], 322: [3, 3900, '11201'], 326: [4, 3700, '11238'],
  364: [4, 3600, '11205'],
};
const OUTSIDE = { 325: [5, 3050, '11216'], 313: [5, 3000, '11237'], 310: [4, 3000, '11221'] };
const AREAS = { ...INSIDE, ...OUTSIDE };
const SHARED = [3, 3, 3, 2, 2, 2, 2, 2]; // Homes in the eight buildings that hold more than one.
const TOTAL = 172;

const DEMO_LIMITS = { price_max: 6000, max_walk_min: 12 };
const LIMITS = {
  price_min: 0, price_max: 7500, beds_min: 1, beds_max: 4, baths_min: 1, sqft_min: 0,
  move_in_from: isoDay(TODAY + 14), move_in_by: isoDay(TODAY + 56), strict_move_in: false,
  areas: [100, 301, 302, 303, 304, 305, 306, 307, 319, 320, 321, 322, 326, 328, 364], max_tier: 4,
  max_walk_min: 15, max_travel_min: 0, no_ground_floor: false, must_have: [],
  sources: ['streeteasy', 'zillow'], include_building_groups: true, use_net_effective: false, ...DEMO_LIMITS,
};
const PLACES = [{ id: 'work', label: 'Work', lat: 40.7536, lon: -73.9832 }];

// Subway, as subway.py and enrich.py work it out.
function metres(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a));
}
const byLine = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
function subwayFor(lat, lon) {
  const near = transit.stations.map((s) => ({ s, d: metres(lat, lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d);
  const { s, d } = near[0];
  const lines = new Set(near.filter((n) => n.d <= (8 * 80) / 1.25).flatMap((n) => n.s.lines));
  return {
    subway: { station: s.name, lines: s.lines, distance_m: Math.round(d), walk_min: round((d * 1.25) / 80, 1) },
    lines_nearby: [...lines].sort(byLine),
  };
}

// Photos -------------------------------------------------------------------------------------------------------------

const photoList = readJson('static/demo/photos/photos.json');
const groups = [];
for (const p of photoList) {
  const id = p.set || p.file.slice(0, 4);
  let g = groups.find((x) => x.id === id);
  if (!g) groups.push(g = { id, photos: [], uses: 0 });
  g.photos.push(p);
}
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
for (const g of groups) {
  g.photos.sort((a, b) => a.order - b.order);
  const all = (key) => g.photos.map((p) => p.scores[key]);
  g.scores = {
    views: Math.max(...all('views')), light: mean(all('light')), windows: Math.max(...all('windows')),
    renovation: mean(all('renovation')), space: mean(all('space')),
  };
}
const STUDIO = new Set(['s11', 'p056', 'p061', 'p070']);
const SKYLINE = new Set(['p058', 'p065', 'p071', 'p074']);
const TOWERS = new Set(['s07', 's13', 's18']);
const PREWAR = new Set(['p067', 'p072', 'p078']);
const DARK = new Set(['s19', 'p053', 'p062', 'p068', 'p076', 'p077', 'p080']);

function fit(g, h) {
  const floor = h.floor ?? h.level;
  if (SKYLINE.has(g.id) && (floor < 10 || h.openness < 0.6)) return Infinity;
  let cost = Math.abs(g.scores.light - h.wantLight) + 1.4 * Math.abs(g.scores.renovation - h.wantReno);
  cost += 0.5 * Math.abs(g.scores.views - (floor >= 12 ? 0.65 : floor >= 6 ? 0.4 : 0.2));
  if (STUDIO.has(g.id)) cost += h.beds === 0 ? -0.6 : 2;
  if (h.beds === 0 && g.photos.length > 1 && !STUDIO.has(g.id)) cost += 0.8;
  if (h.beds >= 2) cost += g.photos.length === 1 ? 0.25 : 0;
  if (TOWERS.has(g.id) && floor < 6) cost += 0.7;
  if (PREWAR.has(g.id)) cost += h.year && h.year < 1940 ? -0.3 : 2;
  if (DARK.has(g.id)) cost += floor <= 4 && h.storeys <= 6 ? -0.25 : 0.6;
  if (g.id === 'p075') cost += floor >= h.storeys && h.storeys <= 6 ? -0.4 : 1;
  return cost + 0.22 * g.uses;
}

// Kept back for the homes whose photos are chosen by hand.
const held = new Map(['s05', 's04', 's16', 's15', 's20', 's07', 's21'].map((id) => [id, 1]));

function choosePhotos(h, allow = () => true) {
  let best = null;
  let least = Infinity;
  for (const g of groups) {
    if (g.uses + (held.get(g.id) || 0) >= 4 || !allow(g)) continue;
    const cost = fit(g, h) + 0.25 * rand();
    if (cost < least) {
      least = cost;
      best = g;
    }
  }
  return best;
}

// What the live tool stores after pass 2 -----------------------------------------------------------------------------

function level(score, top) {
  const at = clamp(score) * top;
  const low = Math.min(top - 1, Math.floor(at));
  const share = at - low;
  const p = Array.from({ length: top + 1 }, (_, i) => (i === low ? 1 - share : i === low + 1 ? share : 0));
  const soft = p.map((v) => round(v * 0.92 + 0.08 / (top + 1)));
  soft[low] = round(soft[low] + 1 - soft.reduce((a, b) => a + b, 0));
  const value = soft.reduce((sum, v, i) => sum + i * v, 0) / top;
  return {
    score: round(value), confidence: round(clamp(Math.max(...soft) - 0.05, 0.4, 0.95)),
    probabilities: Object.fromEntries(soft.map((v, i) => [String(i), v])),
  };
}

function redFlag(g, h) {
  if (!chance(0.165)) return 'none';
  const flags = ['Bathroom not shown'];
  if (g.scores.views === 0) flags.push('No window view in any photo', 'No window view in any photo');
  if (g.photos.some((p) => /\bwall\b/i.test(p.observed.view))) flags.push('Window faces a wall', 'Window faces a wall');
  if (g.scores.space <= 0.25) flags.push('Small bedroom', 'Little room beside the bed');
  if (g.scores.light <= 0.45) flags.push('Dim away from the window', 'Dim away from the window');
  if (h.beds >= 2) flags.push('Only one bedroom shown');
  return pick(flags);
}

function inspect(h, g, photos) {
  const jitter = () => between(-0.03, 0.03);
  const judgments = {};
  for (const key of ['views', 'light', 'windows', 'renovation', 'space']) {
    const value = g.scores[key];
    judgments[key] = level(value === 0 ? 0 : value + jitter(), 3);
  }
  const floor = h.floor ?? h.level;
  judgments.floor_estimate = level((floor <= 0 ? 0 : floor <= 4 ? 1 : floor <= 12 ? 2 : 3) / 3, 3);
  judgments.real_unit = { p: round(h.kind === 'building_group' ? between(0.3, 0.55) : between(0.82, 0.97)) };
  const main = g.photos[0].observed;
  const viewed = g.photos.reduce((a, b) => (b.scores.views > a.scores.views ? b : a)).observed;
  const kitchen = (g.photos.find((p) => p.room === 'kitchen') || g.photos[0]).observed;
  const cue = floor <= 1 ? 'Street level is close outside.'
    : floor <= 4 ? 'Low floor: neighbors and trees are close.'
      : floor <= 12 ? 'Middle floor: the view looks across at other buildings.' : 'High floor: above most rooftops.';
  return {
    photo_hash: createHash('sha1').update(photos.join('|')).digest('hex').slice(0, 16),
    photos_used: photos.length,
    observations: {
      view: viewed.view, light: main.light, windows: main.windows, finishes: kitchen.finishes,
      condition: main.condition, space: main.space, floor_cues: cue,
      unit_photos: h.kind === 'building_group' ? 'Likely model units, not one particular apartment.'
        : 'The photos appear to show the apartment itself.',
      red_flags: redFlag(g, h),
      photos: g.photos.map((p) => ({ room: p.room, notes: p.observed.space })),
    },
    judgments,
  };
}

function setPhotos(h, g, turn = 0) {
  if (h.group) h.group.uses -= 1;
  h.group = g;
  g.uses += 1;
  h.turn = turn;
  const files = g.photos.map((p) => `demo/photos/${p.file}`);
  h.photos = [...files.slice(turn), ...files.slice(0, turn)];
  h.photo_count = h.photos.length;
  h.look = inspect(h, g, h.photos);
}

// Rent ---------------------------------------------------------------------------------------------------------------

const BED_FACTOR = [0.78, 1, 1.32, 1.6, 1.95];
const SIZE = [430, 660, 940, 1200, 1500];
const tidy = (price) => {
  const near = Math.round(price / 50) * 50;
  const roll = rand();
  return roll < 0.2 ? Math.ceil(price / 100) * 100 - 5 : roll < 0.35 ? near + 25 : near;
};
function rentFor(h) {
  let price = 0.835 * AREAS[h.site.areaId][1] * BED_FACTOR[h.beds];
  price *= (h.trueSqft / SIZE[h.beds]) ** 0.35;
  price *= 1 + Math.min(0.1, 0.006 * Math.max(0, (h.floor ?? h.level) - 3));
  price *= 1 + 0.14 * (h.group.scores.renovation - 0.6);
  if (h.doorman) price *= 1.05;
  return tidy(price * (1 + clamp(0.055 * gauss(), -0.1, 0.1)));
}
function setPrice(h, price) {
  h.price = price;
  h.net_effective = h.months_free ? Math.round((price * (12 - h.months_free)) / 12) : null;
}

// Homes --------------------------------------------------------------------------------------------------------------

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
let made = 0;

function unitFor(site, wantFloor) {
  for (let tries = 0; ; tries += 1) {
    const floor = wantFloor ?? (site.storeys >= 9 ? whole(2, site.storeys) : whole(1, site.storeys));
    const unit = floor >= 10 && chance(0.35) ? `${floor}0${whole(1, 8)}` : `${floor}${pick(LETTERS)}`;
    if (!site.units.has(unit) || tries > 20) return [unit, floor];
  }
}

// o: {beds, floor, unit, source, kind, sqft, soon, months, photos, reno}
function makeHome(site, o = {}) {
  made += 1;
  const kind = o.kind || 'unit';
  const beds = o.beds ?? (() => {
    const r = rand();
    return r < 0.085 ? 0 : r < 0.58 ? 1 : r < 0.92 ? 2 : r < 0.98 ? 3 : 4;
  })();
  const source = kind === 'building_group' ? 'zillow'
    : o.source || pick(['streeteasy', 'streeteasy', 'streeteasy', 'streeteasy', 'zillow', 'both', 'both']);
  const zillow = source === 'zillow';
  let unit = null;
  let floor = null;
  let penthouse = false;
  if (kind === 'unit') {
    if (o.floor) [unit, floor] = unitFor(site, o.floor);
    else if (site.storeys >= 8 && chance(0.05)) [unit, penthouse] = [pick(['PH', 'PH2', 'PHB']), true];
    else if (chance(0.25)) unit = pick(['A', 'B', 'C', 'R', 'F', '2', '3', 'D']);
    else if (site.storeys <= 5 && chance(0.04)) [unit, floor] = ['GARDEN', 0];
    else [unit, floor] = unitFor(site);
    while (site.units.has(unit)) unit = unit.length < 3 && floor === null ? pick(LETTERS) : unitFor(site)[0];
    if (floor !== null && unit !== 'GARDEN') floor = Number(unit.length > 2 && /^\d+$/.test(unit)
      ? unit.slice(0, -2) : unit.match(/^\d+/)[0]);
    site.units.add(unit);
  }
  site.homes += 1;
  const trueSqft = o.sqft || Math.round((SIZE[beds] * Math.exp(0.13 * gauss())) / 5) * 5;
  const baths = kind === 'building_group' ? null
    : beds <= 1 ? 1 : beds === 2 ? (chance(0.3) ? 2 : 1) : beds === 3 ? pick([1.5, 2]) : 2;
  const sqft = kind === 'unit' && (o.sqft || chance(0.62)) ? trueSqft : null;
  const old = site.year && site.year < 2005;
  const r = rand();
  const wantReno = o.reno ?? (old ? (r < 0.3 ? between(0.15, 0.4) : r < 0.75 ? between(0.45, 0.65) : 0.75)
    : between(0.75, 0.9));
  const months = !zillow && (o.months ?? (chance(0.27) ? (chance(0.2) ? 2 : 1) : 0));
  const available = zillow ? null : o.soon ? whole(18, 40) : chance(0.09) ? whole(62, 100) : whole(0, 54);
  const id = kind === 'building_group' ? `zb:demo-building-${made}:${beds}`
    : zillow ? `z:${99000000 + made}` : `se:${9000000 + made}`;
  const estimate = [450, 650, 900, 1200, 1500][beds] + Math.max(0, Math.round(((baths || 1) - 1) * 2)) * 40;
  const h = {
    id, source: source === 'both' ? 'streeteasy' : source, kind, url: null,
    urls: source === 'both' ? { streeteasy: null, zillow: null } : { [source]: null },
    title: unit ? `${site.street} ${unit}` : site.street, street: site.street, unit, zip: AREAS[site.areaId][2],
    lat: site.lat, lon: site.lon, area_id: site.areaId, area_name: areas.byId.get(site.areaId).name,
    borough: areas.byId.get(site.areaId).borough,
    price: 0, price_is_from: kind === 'building_group', net_effective: null,
    months_free: zillow ? null : months || 0, lease_months: zillow ? null : 12,
    beds, baths, sqft, sqft_estimated: sqft ? null : estimate, available_in: available,
    building_type: kind === 'building_group' ? 'BUILDING' : zillow ? 'APARTMENT'
      : site.storeys >= 7 ? pick(['RENTAL', 'RENTAL', 'CONDO', 'COOP']) : pick(['RENTAL', 'RENTAL', 'TOWNHOUSE']),
    is_new_development: zillow ? null : site.year >= 2022, furnished: zillow ? null : false,
    status: zillow ? 'FOR_RENT' : 'ACTIVE', broker: null, detail_level: 'full', ...subwayFor(site.lat, site.lon),
    floor, is_penthouse: penthouse, floor_source: floor !== null || penthouse ? 'unit' : null,
    unverified_must_have: [], inspection: null, detail: null,
  };
  if (zillow) Object.assign(h, { building_name: null, days_on_market: whole(0, 40) });
  if (kind === 'building_group') h.units_available = whole(3, 9);
  if (source === 'both') {
    Object.assign(h, { sources: ['streeteasy', 'zillow'], merged_ids: [id, `z:${98000000 + made}`] });
  }

  // Facts the page never sees.
  const light = homeLight(city, h);
  const hidden = {
    site, trueSqft, wantReno, storeys: site.storeys, year: site.year,
    level: penthouse ? site.storeys : floor ?? whole(Math.min(2, site.storeys), site.storeys),
    doorman: site.storeys >= 9 && chance(0.55), light, wantLight: clamp(0.2 + light.expected / 7, 0.2, 0.8),
    openness: openness(light),
  };
  for (const [key, value] of Object.entries(hidden)) Object.defineProperty(h, key, { value, writable: true });
  for (const key of ['group', 'turn', 'look', 'plainer', 'asked']) {
    Object.defineProperty(h, key, { value: null, writable: true });
  }
  if (o.photos) held.delete(o.photos);
  setPhotos(h, o.photos ? groups.find((g) => g.id === o.photos) : choosePhotos(h));
  setPrice(h, rentFor(h));
  return h;
}

// Share of low sun angles the top level's best side can see.
function openness(light) {
  const sides = light.levels.at(-1).sides;
  if (!sides.length) return 0;
  return Math.max(...sides.map((s) => s.horizon.filter((t) => t < 0.18).length / s.horizon.length));
}

// A quota of homes in each area, some buildings shared.
const homes = [];
{
  const slots = shuffle(Object.entries(INSIDE).flatMap(([id, [n]]) => Array(n).fill(Number(id))));
  slots.length = Math.min(slots.length, TOTAL - 14 - 5); // Five places are kept for the homes picked below.
  while (slots.length < TOTAL - 14 - 5) slots.push(pick([302, 137, 115, 319]));
  slots.push(...Object.entries(OUTSIDE).flatMap(([id, [n]]) => Array(n).fill(Number(id))));
  const shared = [...SHARED];
  const groupsLeft = new Set([165, 303, 152, 302, 104]); // One Zillow building group in each.
  while (slots.length) {
    const id = slots.shift();
    const same = slots.filter((x) => x === id).length;
    const isGroup = groupsLeft.has(id);
    const n = !isGroup && shared.length && same >= shared[0] - 1 && chance(0.2) ? shared.shift() : 1;
    const site = findSite(id, isGroup ? (s) => s.storeys >= 8 : n > 1 ? (s) => s.storeys >= 5 : undefined)
      || findSite(id);
    if (!site) throw new Error(`No building found in area ${id}`);
    if (isGroup) groupsLeft.delete(id);
    homes.push(makeHome(site, isGroup ? { kind: 'building_group', beds: pick([1, 1, 2]), reno: 0.85 } : {}));
    for (let i = 1; i < n; i += 1) {
      slots.splice(slots.indexOf(id), 1);
      homes.push(makeHome(site));
    }
  }
}

// The five the demo should end on: one each for sun, rent, the trip to Work, space, and all round.
const network = buildNetwork(transit);
const reached = PLACES.map((p) => reach(network, p));
const trip = (h) => tripMinutes(network, reached[0], h);
const southHours = (site) => {
  const light = homeLight(city, { lat: site.lat, lon: site.lon, floor: site.storeys });
  return light.levels[0].sides.find((s) => s.side === 'S')?.hours.year || 0;
};

function hero(role, areaIds, o, want) {
  for (const id of areaIds) {
    const site = findSite(id, want);
    if (!site) continue;
    const h = makeHome(site, { source: 'streeteasy', soon: true, ...o, floor: o.floor(site) });
    Object.defineProperty(h, 'role', { value: role });
    homes.push(h);
    return h;
  }
  throw new Error(`No building for the ${role} home`);
}
const walk = (site, lo, hi) => {
  const w = subwayFor(site.lat, site.lon).subway.walk_min;
  return w >= lo && w <= hi;
};

const sun = hero('sun', [319, 306, 321, 364], {
  beds: 1, floor: (s) => s.storeys, sqft: 735, photos: 's05', months: 0,
}, (s) => s.storeys <= 8 && southHours(s) > 6 && walk(s, 6, 11));
const value = hero('value', [117, 142, 109], {
  beds: 2, floor: () => 2, sqft: 890, photos: 's04', months: 0,
}, (s) => walk(s, 2, 7));
const short = hero('travel', [152, 130, 122], {
  beds: 1, floor: (s) => Math.min(12, s.storeys), sqft: 590, photos: 's16', months: 1,
}, (s) => s.storeys >= 6 && walk(s, 1, 5) && trip(s) < 14);
const space = hero('space', [137, 326, 364], {
  beds: 2, floor: (s) => Math.min(4, s.storeys), sqft: 1260, photos: 's15', months: 1,
}, (s) => walk(s, 3, 9));
const round1 = hero('all-round', [115, 113, 157], {
  beds: 1, floor: (s) => Math.min(8, s.storeys), sqft: 760, photos: 's20', months: 1,
}, (s) => s.storeys >= 7 && walk(s, 1, 4));
const heroes = [sun, value, short, space, round1];

setPrice(short, 4350);
setPrice(space, 5595);
setPrice(round1, 5695);

// Shuffled here, not at the end: fair rent breaks ties by order, so ranking must see the file's order.
shuffle(homes);

// A home with too few like it nearby has no fair rent: give it the size its neighbours have.
function resize(h, beds) {
  const size = SIZE[beds] / SIZE[h.beds];
  h.beds = beds;
  h.baths = 1;
  h.trueSqft = Math.round((h.trueSqft * size) / 5) * 5;
  if (h.sqft) h.sqft = h.trueSqft;
  else h.sqft_estimated = [450, 650, 900, 1200, 1500][beds];
  setPrice(h, rentFor(h));
}
for (let pass = 0; pass < 2; pass += 1) {
  const fair = fairRents(homes);
  homes.filter((h) => !h.role && h.kind === 'unit' && h.beds >= 2 && h.price <= 6000 && !fair.has(h.id))
    .forEach((h) => resize(h, 1));
}

// The value home asks well under its neighbours; the sun home a little over them.
const fairOf = (h) => {
  const entry = fairRents(homes).get(h.id);
  if (!entry) throw new Error(`Too few homes near the ${h.role} home`);
  return entry.fair;
};
function priceAgainstNeighbours() {
  setPrice(value, tidy(fairOf(value) * 0.845));
  setPrice(sun, tidy(fairOf(sun) * 1.05));
}
priceAgainstNeighbours();

// A few clear bargains and a few dear ones among the rest.
const others = shuffle(homes.filter((h) => !h.role && h.kind === 'unit'));
others.slice(0, 7).forEach((h) => setPrice(h, tidy(h.price * between(0.87, 0.91))));
others.slice(7, 13).forEach((h) => setPrice(h, tidy(h.price * between(1.1, 1.16))));

// Ranking, as the page does it --------------------------------------------------------------------------------------

function context(list) {
  return {
    limits: LIMITS, weights: DEFAULT_WEIGHTS, tiers: TIERS, areas, places: PLACES,
    fair: fairRents(list), trips: new Map(list.map((h) => [h.id, reached.map((r) => tripMinutes(network, r, h))])),
    light: new Map(list.map((h) => [h.id, settle(h.light, {}, h)])),
  };
}
const dated = (h) => ({ ...h, available_at: h.available_in === null ? null : isoDay(TODAY + h.available_in) });

function ranking(list) {
  const shown = list.map(dated);
  const ctx = context(list.map((h) => Object.assign(dated(h), { light: h.light })));
  const result = rank(shown, ctx);
  return { ...result, ctx, shown, five: five(result.homes) };
}

// Words for the listing's own page, agreeing with the facts.
const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const openOn = (h) => SIDE_ORDER.filter((s) => h.light.levels.every((l) => l.sides.some((x) => x.side === s)));
const SIDE_ORDER = ['S', 'W', 'E', 'N'];

function describe(h, exposed) {
  const open = openOn(h);
  const rooms = h.beds === 0 ? 'studio' : `${['one', 'two', 'three', 'four'][h.beds - 1]}-bedroom`;
  const walkUp = h.storeys <= 5;
  const where = h.floor > 0 ? ` on the ${ordinal(h.floor)} floor` : h.is_penthouse ? ' at the top' : '';
  const building = walkUp ? 'a walk-up' : 'an elevator building';
  const first = where ? `A ${rooms}${where} of ${building}.` : `A ${rooms} in ${building}.`;
  let second = '';
  if (exposed && open.length) {
    const [a, b] = open.map((s) => SIDE_NAMES[s]);
    second = b && h.beds >= 2 ? `The rooms have ${a} and ${b} exposures.` : `The living room is ${a}-facing.`;
  }
  const reno = h.group.scores.renovation;
  const third = pick(reno >= 0.75 ? [
    'The kitchen and floors are new, with a dishwasher.', 'Recently redone, with a new kitchen and plank floors.',
    'New appliances and counters throughout.',
  ] : reno >= 0.5 ? [
    'Well kept, with wood floors and a full-size stove.', 'Clean and freshly painted, with decent closet space.',
    'A lived-in kitchen that works, and good floors.',
  ] : [
    'The kitchen and bathroom are older.', 'Original details, with some wear on the floors and trim.',
    'Simple finishes that have not been updated in a while.',
  ]);
  return [first, second || third, second ? third : ''].filter(Boolean).join(' ');
}

function detailFor(h, exposed) {
  const amenities = [
    h.storeys > 5 && 'Elevator', h.doorman && 'Doorman', chance(0.6) && 'Laundry in building',
    h.group.scores.renovation >= 0.75 && 'Dishwasher', chance(0.5) && 'Pets allowed',
  ].filter(Boolean);
  return { description: describe(h, exposed), photos: h.photos, amenities };
}

// Homes whose photo check the visitor has yet to ask for.
const pending = new Set();
function refreshLooks() {
  for (const h of homes) h.inspection = pending.has(h.id) ? null : h.look;
}

// The sun home says it faces south before ranking, so its sun is the south side's.
refreshLooks();
sun.detail = detailFor(sun, true);
Object.defineProperty(sun, 'exposed', { value: true });
if (sidesInText(sun.detail.description) !== 'S') throw new Error('The sun home has no south side');

// Nobody else may reach the five: what outranks them loses a free month, then shows plainer rooms, then asks more.
function settleTop() {
  for (let pass = 0; pass < 60; pass += 1) {
    priceAgainstNeighbours();
    const now = ranking(homes);
    const mine = now.homes.filter((h) => heroes.some((x) => x.id === h.id));
    const bar = Math.min(...mine.map((h) => h.score)) - 0.003;
    const over = now.homes.filter((h) => h.score >= bar && !heroes.some((x) => x.id === h.id));
    if (!over.length && mine.length === 5) return now;
    if (mine.length < 5) throw new Error('One of the five fails a limit');
    for (const above of over) {
      const h = homes.find((x) => x.id === above.id);
      const { light, renovation, space } = h.group.scores;
      if (!h.asked) h.asked = h.price;
      if (h.months_free) {
        h.months_free = 0;
        setPrice(h, h.price);
      } else if (light + renovation + space > 1.6 && !h.plainer) {
        h.wantReno -= 0.25;
        h.wantLight -= 0.15;
        h.plainer = true;
        setPhotos(h, choosePhotos(h, (g) => g !== h.group) || h.group);
        refreshLooks();
      } else if (h.price < h.asked * 1.1) {
        setPrice(h, tidy(h.price * 1.03 + 40));
        h.plainer = false;
      } else if (h.trueSqft > 480) {
        // Rent stays believable; past a tenth more, the flat is the smaller one.
        h.trueSqft = Math.round((h.trueSqft * 0.9) / 5) * 5;
        if (h.sqft) h.sqft = h.trueSqft;
        h.plainer = false;
      } else {
        setPrice(h, tidy(h.price * 1.03 + 40));
        h.plainer = false;
      }
    }
  }
  throw new Error('The five never settled');
}

// The first thirty must all lead with a different photo; a few more, since near ties can move with the year's sun.
function spreadPhotos() {
  for (let pass = 0; pass < 60; pass += 1) {
    const now = settleTop();
    const top = now.homes.slice(0, 36).map((h) => homes.find((x) => x.id === h.id));
    const seen = new Set();
    let changed = false;
    // The five keep their pictures; the others give way.
    for (const h of [...top].sort((a, b) => Boolean(b.role) - Boolean(a.role))) {
      if (!seen.has(h.photos[0])) {
        seen.add(h.photos[0]);
        continue;
      }
      changed = true;
      const turn = h.group.photos.findIndex((p) => !seen.has(`demo/photos/${p.file}`));
      if (turn >= 0) {
        setPhotos(h, h.group, turn);
      } else {
        const next = choosePhotos(h, (g) => !seen.has(`demo/photos/${g.photos[0].file}`));
        setPhotos(h, next);
      }
      seen.add(h.photos[0]);
    }
    refreshLooks();
    if (!changed) return now;
  }
  throw new Error('First photos never spread out');
}

let now = spreadPhotos();

// Deep looks: the five, then more of the first forty. Half of them name the side the flat faces.
const DETAILS = 20;
{
  const top = now.homes.slice(0, 40).map((h) => homes.find((x) => x.id === h.id)).filter((h) => h.kind === 'unit');
  const read = [...new Set([...heroes, ...top.slice(0, 8), ...shuffle(top.slice(10))])].slice(0, DETAILS);
  let named = 1;
  for (const h of read) {
    if (h === sun) continue;
    // The sun a description names must not throw the ranking about: the five other than the sun home say nothing.
    const exposed = !h.role && named < DETAILS / 2 && openOn(h).length > 0;
    h.detail = detailFor(h, exposed);
    Object.defineProperty(h, 'exposed', { value: exposed });
    if (exposed) named += 1;
  }
}
// Some wait for the visitor to press Inspect; the page ranks them without a photo check until then.
{
  const fiveIds = new Set(heroes.map((h) => h.id));
  const rest = shuffle(homes.filter((h) => !fiveIds.has(h.id) && !h.detail));
  for (const h of rest.slice(0, Math.round(homes.length * 0.15))) pending.add(h.id);
  refreshLooks();
}

// Enough homes a little over the budget for "$250 more" to open something: the dearest that would otherwise match.
const fitsBut = (h) => h.beds >= 1 && h.subway.walk_min <= 12 && !(h.available_in > 56)
  && areas.inSelection(h.area_id, LIMITS.areas);
const justOver = homes.filter((h) => fitsBut(h) && h.price > 6000 && h.price <= 6500).length;
homes.filter((h) => !h.role && fitsBut(h) && h.price > 5350 && h.price <= 6000)
  .sort((a, b) => b.price - a.price || (a.id < b.id ? -1 : 1))
  .slice(0, Math.max(0, 19 - justOver))
  .forEach((h) => setPrice(h, tidy(between(6125, Math.min(6450, h.price * 1.15)))));

now = spreadPhotos();

// Dates and history --------------------------------------------------------------------------------------------------

const STARTED = 5;
const FINISHED = 4.98;
const hoursAgo = (days) => Math.round(days * 24 * 10) / 10;
const order = shuffle(homes.filter((h) => !h.role));
const fresh = new Set(order.slice(0, 9).map((h) => h.id));
const fell = new Set(order.slice(9, 27).map((h) => h.id));
const rose = new Set(order.slice(27, 32).map((h) => h.id));
for (const h of homes) {
  const days = fresh.has(h.id) ? 0 : Math.ceil(between(1, 26) * 10) / 10;
  h.first_seen_ago = days ? hoursAgo(days) : FINISHED;
  h.last_seen_ago = FINISHED;
  h.price_history = [{ ago: h.first_seen_ago, price: h.price }];
  if (days && (fell.has(h.id) || rose.has(h.id))) {
    const step = pick([75, 100, 150, 200, 250]);
    h.price_history = [
      { ago: h.first_seen_ago, price: h.price + (fell.has(h.id) ? step : -step) },
      { ago: hoursAgo(days * between(0.2, 0.7)), price: h.price },
    ];
  }
}

// The second search ---------------------------------------------------------------------------------------------------

const second = [];
{
  const newHome = (areaId, o, want) => {
    const site = findSite(areaId, want);
    if (!site) throw new Error(`No building for a new home in area ${areaId}`);
    const h = makeHome(site, o);
    second.push(h);
    return h;
  };
  const strong = [
    newHome(157, { source: 'streeteasy', beds: 2, floor: 5, sqft: 1080, soon: true, months: 1, photos: 's07' },
      (s) => s.storeys >= 6 && walk(s, 1, 4)),
    newHome(116, { source: 'both', beds: 2, floor: 4, sqft: 1010, soon: true, months: 1, photos: 's21' },
      (s) => s.storeys >= 5 && walk(s, 1, 4)),
  ];
  for (const id of [302, 140, 305, 115, 321]) newHome(id, {});
  setPrice(strong[0], 5950);
  setPrice(strong[1], 5250);
  for (const h of second) {
    h.first_seen_ago = 0;
    h.last_seen_ago = 0;
    h.price_history = [{ ago: 0, price: h.price }];
    pending.add(h.id);
    h.inspection = null;
  }
  // The best homes after this search must not share a first photo either.
  const top = ranking([...homes, ...second]).homes.slice(0, 20);
  for (const h of second) {
    if (strong.includes(h)) continue;
    const seen = new Set([...strong, ...top].filter((x) => x.id !== h.id).map((x) => x.photos[0]));
    if (!seen.has(h.photos[0])) continue;
    setPhotos(h, choosePhotos(h, (g) => !seen.has(`demo/photos/${g.photos[0].file}`)));
    h.inspection = null;
  }
  // A new listing has no photo check yet, so the two must be good on the facts alone.
  for (const h of strong) {
    for (let tries = 0; ; tries += 1) {
      const inFive = ranking([...homes, ...second]).five.some((x) => x.id === h.id);
      if (inFive) break;
      if (tries === 40) throw new Error('A strong new home does not reach the five');
      setPrice(h, h.price - 100);
      h.price_history = [{ ago: 0, price: h.price }];
    }
  }
}

const listed = now.homes.map((h) => homes.find((x) => x.id === h.id));
const plain = listed.filter((h) => !h.role && !h.months_free && h.kind === 'unit');
const drops = [plain[1], ...[8, 17, 30, 44].map((i) => plain[i])];
const prices = drops.map((h, i) => ({ id: h.id, price: h.price - [150, 75, 225, 400, 100][i] }));
const gone = [plain[12].id, plain[36].id];

// Plain-language requests --------------------------------------------------------------------------------------------

const answerLimits = () => {
  const { move_in_from, move_in_by, ...rest } = LIMITS;
  return { ...rest, move_in_from_in: 14, move_in_by_in: 56 };
};
function answer(text, { limits = {}, tiers = {}, weights = {} }, ms) {
  const changes = [];
  const next = { limits: answerLimits(), tiers: { ...TIERS }, weights: { ...DEFAULT_WEIGHTS } };
  for (const [group, set] of Object.entries({ limits, tiers, weights })) {
    for (const [id, [to, evidence, confidence]] of Object.entries(set)) {
      changes.push({ group, id, from: next[group][id] ?? null, to, evidence, confidence });
      next[group][id] = to;
    }
  }
  return {
    text,
    answer: {
      limits: next.limits, weights: next.weights, tiers: next.tiers, changes, notes: [],
      models: { text: 'inception/mercury-2.5', judge: 'jev-latest' }, latency_ms: ms,
    },
  };
}
const requests = [
  answer('Under $5,000, a second bedroom to work in, and as much sun as I can get.', {
    limits: { price_max: [5000, 'Under $5,000', 0.98], beds_min: [2, 'a second bedroom to work in', 0.93] },
    weights: { sunlight: [10, 'as much sun as I can get', 0.94] },
  }, 1840),
  answer('I hate long commutes. The subway should be 6 minutes away at most.', {
    limits: { max_walk_min: [6, 'The subway should be 6 minutes away at most', 0.96] },
    weights: { travel: [10, 'I hate long commutes', 0.91] },
  }, 1510),
  answer('Park Slope is my dream neighborhood, and I do not care about the view.', {
    tiers: { 319: [1, 'Park Slope is my dream neighborhood', 0.95] },
    weights: { neighborhood: [10, 'my dream neighborhood', 0.72], views: [0, 'I do not care about the view', 0.97] },
  }, 1660),
];
for (const r of requests) r.answer.changes = r.answer.changes.filter((c) => c.from !== c.to);

// Write ---------------------------------------------------------------------------------------------------------------

function output(h) {
  const out = { ...h };
  const later = pending.has(h.id) && h.look;
  const readAgo = FINISHED - 0.4;
  const inspection = (look) => look && { ...look, created_ago: round(readAgo - 0.1, 2) };
  out.inspection = later ? null : inspection(h.inspection);
  if (later) out.pending_inspection = inspection(later);
  out.detail = h.detail && { ...h.detail, read_ago: round(readAgo, 2) };
  return out;
}

// Written again now that the photos are settled; the named side stays, so the ranking does too.
for (const h of homes) if (h.detail) h.detail = detailFor(h, h.exposed);

const final = ranking(homes);
const top40 = new Set(final.homes.slice(0, 40).map((h) => h.id));
for (const h of homes) {
  if (!top40.has(h.id) || h.detail || h.kind !== 'unit') continue;
  Object.defineProperty(h, 'pendingDetail', { value: detailFor(h, chance(0.5) && openOn(h).length > 0) });
}
const listings = homes.map((h) => {
  const out = output(h);
  if (h.pendingDetail) out.pending_detail = { ...h.pendingDetail, read_ago: 0 };
  return out;
});
const found = (site) => listings.filter((h) => h.source === site || h.sources?.includes(site)).length;
const stat = (site, total) => ({ found: found(site), total, page_loads: 1, cached_pages: 0 });
const data = {
  note: 'Invented homes. No listing here is real.',
  places: PLACES,
  limits: DEMO_LIMITS,
  last_search: {
    started_ago: STARTED, finished_ago: FINISHED, limits: answerLimits(),
    stats: {
      streeteasy: stat('streeteasy', found('streeteasy')), zillow: stat('zillow', found('zillow') + 23),
      new: fresh.size, updated: listings.length - fresh.size, listings: listings.length,
    },
  },
  listings,
  second: { listings: second.map(output), prices, gone },
  describe: requests,
};

const target = resolve(process.argv[2] || `${PKG}/static/demo/homes.json`);
mkdirSync(dirname(target), { recursive: true });
const text = `${JSON.stringify(data)}\n`;
writeFileSync(target, text);

// Report --------------------------------------------------------------------------------------------------------------

console.log(`${listings.length} homes, ${second.length} in the second search, ${Math.round(text.length / 1024)} KB`);
console.log(`Match the limits: ${final.homes.length}. Left out:`, final.excluded);
const matched = final.homes.filter((h) => final.ctx.fair.has(h.id)).length;
console.log(`Fair rent for ${matched} of ${final.homes.length} matching homes`);
console.log('\nTop ten');
for (const h of final.homes.slice(0, 10)) {
  const { why, cost } = explain(h, final.homes, final.ctx);
  console.log(`${String(h.rank).padStart(2)}. ${h.score} ${h.title}, ${h.area_name}, $${h.price}, ${h.beds} bed`
    + `\n    why: ${why.map((w) => w.text).join('; ')}\n    cost: ${cost.map((w) => w.text).join('; ')}`);
}
console.log('\nThe five:', final.five.map((h) => `${h.title} (${h.area_name})`).join(', '));
console.log('\nWhat-ifs');
for (const r of relaxations(final.shown, final.ctx).slice(0, 10)) {
  console.log(`  ${r.label}: opens ${r.opens}, ${r.top} in the five`);
}
const after = [...homes.filter((h) => !gone.includes(h.id)), ...second].map((h) => {
  const change = prices.find((p) => p.id === h.id);
  if (!change) return h;
  return Object.defineProperty({ ...h, price: change.price }, 'light', { value: h.light });
});
console.log('\nFive after the second search:', ranking(after).five.map((h) => `${h.title} $${h.price}`).join(', '));
const hours = [...final.ctx.light.values()].map((l) => l.expected).sort((a, b) => a - b);
console.log(`Sun hours a day: ${hours[0].toFixed(1)} to ${hours.at(-1).toFixed(1)}, median `
  + `${hours[hours.length >> 1].toFixed(1)}`);
