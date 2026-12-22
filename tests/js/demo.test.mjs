// The invented homes of the demo: well formed, private, and a believable answer to "which five?".

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildAreas } from '../../apartment_hunter/static/js/areas.js';
import { City } from '../../apartment_hunter/static/js/city-data.js';
import { fairRents } from '../../apartment_hunter/static/js/fair.js';
import { insideRing, toXY } from '../../apartment_hunter/static/js/geo.js';
import { DEFAULT_WEIGHTS, five, rank } from '../../apartment_hunter/static/js/rank.js';
import { explain } from '../../apartment_hunter/static/js/reasons.js';
import { relaxations } from '../../apartment_hunter/static/js/relax.js';
import { homeLight, sidesInText } from '../../apartment_hunter/static/js/sun.js';
import { buildNetwork, reach, tripMinutes } from '../../apartment_hunter/static/js/travel.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pkg = join(root, 'apartment_hunter');
const file = join(pkg, 'static/demo/homes.json');
const readJson = (path) => JSON.parse(readFileSync(join(pkg, path), 'utf8'));
const demo = readJson('static/demo/homes.json');
const photos = new Map(readJson('static/demo/photos/photos.json').map((p) => [`demo/photos/${p.file}`, p]));
const all = [...demo.listings, ...demo.second.listings];

const TODAY = Date.UTC(2027, 0, 10) / 86_400_000;
const isoDay = (day) => new Date(day * 86_400_000).toISOString().slice(0, 10);
const revive = (h) => ({ ...h, available_at: h.available_in === null ? null : isoDay(TODAY + h.available_in) });

const DEFAULT_LIMITS = {
  price_min: 0, price_max: 7500, beds_min: 1, beds_max: 4, baths_min: 1, sqft_min: 0,
  move_in_from: isoDay(TODAY + 14), move_in_by: isoDay(TODAY + 56), strict_move_in: false,
  areas: [100, 301, 302, 303, 304, 305, 306, 307, 319, 320, 321, 322, 326, 328, 364], max_tier: 4,
  max_walk_min: 15, max_travel_min: 0, no_ground_floor: false, must_have: [],
  sources: ['streeteasy', 'zillow'], include_building_groups: true, use_net_effective: false,
};

let context;
before(() => {
  const raw = gunzipSync(readFileSync(join(pkg, 'static/data/city.bin.gz')));
  const city = new City(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const areas = buildAreas(readJson('data/streeteasy_areas.json').filter((a) => /Manhattan|Brooklyn/.test(a.borough)));
  const network = buildNetwork(readJson('static/data/transit.json'));
  const reached = demo.places.map((p) => reach(network, p));
  const tiers = demo.describe[0].answer.tiers;
  const lights = new Map();
  const light = (h) => {
    const key = `${h.id}:${h.detail?.description || ''}`;
    if (!lights.has(key)) lights.set(key, homeLight(city, h));
    return lights.get(key);
  };
  context = (homes) => ({
    limits: { ...DEFAULT_LIMITS, ...demo.limits }, weights: DEFAULT_WEIGHTS, tiers, areas, places: demo.places,
    fair: fairRents(homes), light: new Map(homes.map((h) => [h.id, light(h)])),
    trips: new Map(homes.map((h) => [h.id, reached.map((r) => tripMinutes(network, r, h))])),
  });
});

const ranked = (list) => {
  const homes = list.map(revive);
  const ctx = context(homes);
  const result = rank(homes, ctx);
  return { ...result, ctx, shown: homes, five: five(result.homes) };
};

test('there are 172 homes with their own ids and a small file', () => {
  assert.match(demo.note, /Invented homes/);
  assert.equal(demo.listings.length, 172);
  assert.ok(demo.second.listings.length >= 6 && demo.second.listings.length <= 8);
  assert.equal(new Set(all.map((h) => h.id)).size, all.length);
  assert.ok(statSync(file).size < 900 * 1024);
});

test('nothing points at a real listing, person or house', () => {
  const text = readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /https?:|www\.|\(\d{3}\)|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b|@/);
  for (const h of all) {
    assert.equal(h.url, null);
    assert.ok(Object.values(h.urls).every((url) => url === null));
    assert.equal(h.broker, null);
    assert.ok(!h.building_name);
    assert.doesNotMatch(h.street, /^\d+[ -]/);
    assert.equal(h.title, h.unit ? `${h.street} ${h.unit}` : h.street);
  }
});

test('dates are offsets from the visitor\'s today', () => {
  const text = readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}|"(available_at|first_seen|last_seen|created|read_at)"/);
  for (const h of all) {
    assert.ok(h.available_in === null || Number.isInteger(h.available_in));
    assert.ok(h.first_seen_ago >= h.last_seen_ago);
    assert.equal(h.price_history.at(-1).price, h.price);
  }
  const fresh = demo.listings.filter((h) => h.first_seen_ago <= demo.last_search.started_ago);
  assert.equal(fresh.length, demo.last_search.stats.new);
});

test('each point lies in its named area and the floor fits the unit', () => {
  const outlines = new Map(readJson('static/data/neighborhoods.json').map((a) => [a.id, a]));
  for (const h of all) {
    const area = outlines.get(h.area_id);
    assert.equal(area.name, h.area_name, h.id);
    assert.ok(insideRing(...toXY(h.lat, h.lon), area.ring), `${h.title} is outside ${h.area_name}`);
    const digits = /^(\d+)[A-Z]$/.exec(h.unit || '') || /^(\d+)0\d$/.exec(h.unit || '');
    if (digits) assert.equal(h.floor, Number(digits[1]), h.title);
  }
});

test('scores are between 0 and 1 and every home has a photo check or a waiting one', () => {
  for (const h of all) {
    const look = h.inspection || h.pending_inspection;
    for (const [key, judgment] of Object.entries(look.judgments)) {
      if (key === 'real_unit') {
        assert.ok(judgment.p >= 0 && judgment.p <= 1);
        continue;
      }
      assert.ok(judgment.score >= 0 && judgment.score <= 1);
      assert.ok(Math.abs(Object.values(judgment.probabilities).reduce((a, b) => a + b, 0) - 1) < 0.02);
    }
    if (h.detail) assert.ok(h.detail.description.length > 60);
  }
});

test('photos exist, one flat per home, and none more than four times', () => {
  const uses = new Map();
  for (const h of all) {
    assert.ok(h.photos.length >= 1 && h.photos.length <= 3);
    assert.equal(h.photo_count, h.photos.length);
    for (const path of h.photos) {
      assert.ok(existsSync(join(pkg, 'static', path)), path);
      uses.set(path, (uses.get(path) || 0) + 1);
    }
    const flats = new Set(h.photos.map((path) => photos.get(path).set || path));
    assert.equal(flats.size, 1, h.id);
  }
  assert.ok(Math.max(...uses.values()) <= 4);
});

test('the file has the mix the what-ifs need', () => {
  const now = ranked(demo.listings);
  assert.ok(now.homes.length >= 95 && now.homes.length <= 115, `${now.homes.length} match`);
  assert.ok(now.homes.filter((h) => now.ctx.fair.has(h.id)).length >= now.homes.length * 0.85);
  const max = demo.limits.price_max;
  assert.ok(demo.listings.filter((h) => h.price >= max + 100 && h.price <= max + 500).length >= 14);
  assert.ok(relaxations(now.shown, now.ctx).filter((r) => r.opens >= 3).length >= 5);
});

test('the top thirty lead with different photos', () => {
  const lead = ranked(demo.listings).homes.slice(0, 30).map((h) => h.photos[0]);
  assert.equal(new Set(lead).size, 30);
});

test('the five are a good answer, and none is perfect', () => {
  const now = ranked(demo.listings);
  assert.equal(new Set(now.five.map((h) => h.area_id)).size, 5);
  assert.ok(now.five.some((h) => h.borough === 'Brooklyn'));
  const said = now.five.map((h) => explain(h, now.homes, now.ctx));
  for (const { cost } of said) assert.ok(cost.length > 0);
  // One each for sun, rent under similar homes, the trip to Work, and space; the fifth is the all-round one.
  for (const ids of [['sunlight'], ['value'], ['travel'], ['size', 'bedrooms']]) {
    assert.ok(said.some(({ why }) => why.some((w) => ids.includes(w.id))), ids.join());
  }
  assert.ok(now.five.every((h) => h.inspection && h.detail));
});

test('deep looks are there or waiting, and a named side exists on the building', () => {
  const now = ranked(demo.listings);
  assert.ok(demo.listings.filter((h) => h.detail).length >= 18);
  for (const h of now.homes.slice(0, 40)) {
    if (h.kind === 'unit') assert.ok(h.detail || h.pending_detail, h.title);
  }
  let named = 0;
  for (const h of demo.listings) {
    const detail = h.detail || h.pending_detail;
    const sides = sidesInText(detail?.description);
    if (!sides) continue;
    if (h.detail) named += 1;
    const light = now.ctx.light.get(h.id);
    for (const side of sides) {
      assert.ok(light.levels.every((l) => l.sides.some((s) => s.side === side)), `${h.title} has no ${side} side`);
    }
  }
  assert.ok(named >= 7 && named <= 13, `${named} name a side`);
});

test('the second search brings homes into the five', () => {
  const { listings, prices, gone } = demo.second;
  assert.equal(prices.length, 5);
  assert.equal(gone.length, 2);
  const unseen = listings.map((h) => ({ ...h, inspection: null }));
  const kept = demo.listings.filter((h) => !gone.includes(h.id)).map((h) => {
    const change = prices.find((p) => p.id === h.id);
    if (!change) return h;
    const drop = h.price - change.price;
    assert.ok(drop >= 75 && drop <= 400, h.id);
    return { ...h, price: change.price };
  });
  assert.equal(kept.length, demo.listings.length - 2);
  const before = new Set(ranked(demo.listings).five.map((h) => h.id));
  assert.ok(gone.every((id) => !before.has(id)));
  const fresh = new Set(listings.map((h) => h.id));
  assert.ok(ranked([...kept, ...unseen]).five.filter((h) => fresh.has(h.id)).length >= 2);
});

test('each typed request quotes the renter\'s own words', () => {
  assert.equal(demo.describe.length, 3);
  for (const { text, answer } of demo.describe) {
    assert.ok(answer.changes.length > 0);
    for (const change of answer.changes) {
      assert.ok(text.includes(change.evidence), change.evidence);
      const set = answer[change.group === 'weights' ? 'weights' : change.group];
      assert.equal(set[change.id], change.to);
    }
  }
});

const scratch = mkdtempSync(join(tmpdir(), 'demo-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

test('the generator gives the committed file again', () => {
  const again = join(scratch, 'homes.json');
  execFileSync(process.execPath, [join(root, 'scripts/build_demo.mjs'), again], { stdio: 'ignore' });
  assert.equal(readFileSync(again, 'utf8'), readFileSync(file, 'utf8'));
});
