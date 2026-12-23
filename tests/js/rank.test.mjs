import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CRITERION_IDS, DEFAULT_WEIGHTS, GROUPS, composite, criterionScores, effectivePrice, failedLimits, five,
  groupWeight, leastRent, rank, round4, scaleGroup, unverifiedMustHaves, usualBeds, within,
} from '../../apartment_hunter/static/js/rank.js';
import { LIMITS, context, listing, random } from './fixtures.mjs';

const scores = (home, limits, extra) => criterionScores(home, context(limits, extra));
const firstReason = (home, limits) => failedLimits(home, context(limits))[0]?.reason ?? null;

// Ported from the old Python scoring tests.

test('price scores cheaper higher', () => {
  const at = (price) => scores(listing({ price }), { price_max: 7000 }).price;
  assert.ok(at(3500) > at(6500));
  assert.equal(at(4900), 1); // 70 percent of the maximum.
  assert.equal(at(1200), at(4900)); // Far below it is another kind of home, not a better one.
});

test('what a first search starts with goes with the highest rent', () => {
  assert.deepEqual([3000, 4500, 5000, 6500, 8000, 12000].map(usualBeds), [[0, 1], [1, 1], [1, 2], [1, 2], [2, 3], [3, 4]]);
  assert.equal(leastRent(6500), 3300);
});

test('net effective is optional', () => {
  const home = listing({ price: 7000, net_effective: 6000 });
  assert.equal(effectivePrice(home, { ...LIMITS, use_net_effective: true }), 6000);
  assert.equal(effectivePrice(home, LIMITS), 7000);
});

test('unknown counts as half, and zero weights are neutral', () => {
  assert.equal(composite({ views: null, price: 1 }, { views: 5, price: 5 }), 0.75);
  assert.equal(composite({ price: 1 }, { price: 0 }), 0.5);
});

test('limits exclude over budget and the wrong area', () => {
  const limits = { price_max: 5000, areas: [100] };
  assert.equal(firstReason(listing({ price: 6000 }), limits), 'Over budget');
  assert.equal(firstReason(listing({ price: 4000, area_id: 302 }), limits), 'Outside selected areas');
  assert.equal(firstReason(listing({ price: 4000 }), limits), null);
});

test('limits: walk, ground floor, late date', () => {
  const limits = { max_walk_min: 5, no_ground_floor: true };
  assert.equal(firstReason(listing({ subway: { walk_min: 9 } }), limits), 'Too far from the subway');
  assert.equal(firstReason(listing({ floor: 0 }), limits), 'Ground floor');
  assert.equal(firstReason(listing({ available_at: '2027-01-10' }), limits), 'Available too late');
});

test('strict move-in needs a date', () => {
  assert.equal(firstReason(listing(), { strict_move_in: true }), 'No move-in date');
  assert.equal(firstReason(listing({ available_at: '2026-11-01' }), { strict_move_in: true }), null);
  assert.equal(firstReason(listing({ available_at: '2026-09-01' }), { strict_move_in: true }), 'Available too early');
});

test('max tier filters weak neighbourhoods', () => {
  assert.equal(firstReason(listing({ area_id: 154 }), { max_tier: 2 }), 'Neighborhood tier too low');
});

test('floor and penthouse scores', () => {
  assert.equal(scores(listing({ floor: 20 })).floor, 1);
  assert.equal(scores(listing({ is_penthouse: true })).floor, 1);
  assert.equal(scores(listing({ floor: 1 })).floor, 0);
});

test('photo scores shrink when the photos may not show the unit', () => {
  const inspection = (p) => ({ judgments: { views: { score: 1 }, real_unit: { p } } });
  const doubtful = scores(listing({ inspection: inspection(0) })).views;
  assert.ok(doubtful > 0.5 && doubtful < 0.7);
  assert.equal(scores(listing({ inspection: inspection(1) })).views, 1);
});

test('building group photos count less', () => {
  const inspection = { judgments: { views: { score: 1 }, real_unit: { p: 1 } } };
  assert.equal(scores(listing({ inspection })).views, 1);
  const group = scores(listing({ inspection, kind: 'building_group' })).views;
  assert.ok(group > 0.75 && group < 0.85);
});

test('a move-in date inside the window scores best', () => {
  const inside = scores(listing({ available_at: '2026-11-01' })).move_in;
  const early = scores(listing({ available_at: '2026-09-01' })).move_in;
  assert.equal(inside, 1);
  assert.ok(early < inside);
});

test('rank assigns tiers by percentile', () => {
  const homes = Array.from({ length: 20 }, (_, i) => listing({ id: String(i), price: 3000 + i * 100 }));
  const out = rank(homes, context());
  const tiers = out.homes.map((h) => h.tier);
  assert.deepEqual(tiers.slice(0, 3), [1, 1, 2]);
  assert.equal(tiers.at(-1), 4);
  assert.deepEqual(out.homes.map((h) => h.rank), homes.map((_, i) => i + 1));
  assert.equal(out.homes[0].price, 3000);
  assert.equal(out.total, 20);
});

test('rank counts exclusions and leaves its input alone', () => {
  const homes = [listing({ price: 9000 }), listing({ id: '2' })];
  const copy = structuredClone(homes);
  const out = rank(homes, context());
  assert.deepEqual(out.excluded, { 'Over budget': 1 });
  assert.equal(out.homes.length, 1);
  assert.equal(out.homes[0].price_used, 5000);
  assert.equal(out.homes[0].area_tier, 1);
  assert.deepEqual(homes, copy);
});

test('rank reports the floor estimated from photos', () => {
  const probabilities = { 0: 0, 1: 0, 2: 1, 3: 0 };
  const inspection = { judgments: { floor_estimate: { score: 0.67, probabilities } } };
  const [home] = rank([listing({ inspection })], context()).homes;
  assert.equal(home.floor_estimated, 8);
  assert.notEqual(home.scores.floor, null);
  assert.equal(rank([listing({ floor: 3 })], context()).homes[0].floor_estimated, null);
});

// New behaviour.

test('sunlight, travel and value come from the context and are unknown without it', () => {
  const none = scores(listing());
  assert.deepEqual([none.sunlight, none.travel, none.value], [null, null, null]);
  const extra = {
    light: new Map([['se:1', { expected: 3 }]]),
    trips: new Map([['se:1', [20, 40]]]),
    fair: new Map([['se:1', { gap: 0.15 }]]),
  };
  const known = scores(listing(), {}, extra);
  assert.deepEqual([known.sunlight, known.travel, known.value], [0.5, 0.5, 1]);
  assert.equal(scores(listing(), {}, { fair: new Map([['se:1', { gap: -0.15 }]]) }).value, 0);
  assert.equal(scores(listing(), {}, { trips: new Map([['se:1', []]]) }).travel, null);
});

test('a rent far under similar homes is no bargain', () => {
  const value = (gap) => scores(listing(), {}, { fair: new Map([['se:1', { gap }]]) }).value;
  assert.equal(value(0.2), 1);
  assert.equal(value(0.3), 0);
});

test('without places, a central home scores higher; the first place takes over', () => {
  const central = (minutes, more = {}) => scores(listing(), {}, { central: new Map([['se:1', minutes]]), ...more }).travel;
  assert.equal(central([10, 20]), 0.875);
  assert.equal(central([50, 60]), 0);
  assert.equal(central([null, null]), null);
  assert.equal(central([10, 20], { places: [{ label: 'Work' }], trips: new Map([['se:1', [null]]]) }), null);
  const reasons = (more) => failedLimits(listing(), context({ max_travel_min: 5 }, { central: new Map([['se:1', [50, 60]]]), ...more })).map((f) => f.reason);
  assert.deepEqual(reasons(), ['Too far from the center']);
  assert.deepEqual(reasons({ places: [{ label: 'Work' }], trips: new Map([['se:1', [70]]]) }), ['Too far from your places']);
});

test('a floor its building does not have is not believed', () => {
  const light = new Map([['se:1', { floorKnown: false }]]);
  assert.equal(scores(listing({ floor: 36 }), {}, { light }).floor, null);
  assert.equal(rank([listing({ floor: 36 })], context({}, { light })).homes[0].floor, null);
  assert.equal(scores(listing({ floor: 20 }), {}, { light: new Map([['se:1', { floorKnown: true }]]) }).floor, 1);
  assert.equal(scores(listing({ floor: 20, source: 'own' }), {}, { light }).floor, 1); // Its visitor said so.
});

test('the trip limit is off at 0 and ignores unknown trips', () => {
  const extra = { trips: new Map([['se:1', [40, 50]]]) };
  const failed = (max) => failedLimits(listing(), context({ max_travel_min: max }, extra)).map((f) => f.key);
  assert.deepEqual(failed(0), []);
  assert.deepEqual(failed(30), ['max_travel_min']);
  assert.deepEqual(failed(45), []);
  assert.deepEqual(failedLimits(listing(), context({ max_travel_min: 5 })), []);
});

test('sun and fair rent are limits, off by default, and unknown passes', () => {
  const extra = { light: new Map([['se:1', { expected: 2.4 }]]), fair: new Map([['se:1', { gap: -0.12 }]]) };
  const failed = (limits, more = extra) => failedLimits(listing(), context(limits, more)).map((f) => f.key);
  assert.deepEqual(failed({}), []);
  assert.deepEqual(failed({ sun_min: 0, fair_max: 100 }), []);
  assert.deepEqual(failed({ sun_min: 2, fair_max: 12 }), []);
  assert.deepEqual(failed({ sun_min: 3, fair_max: 0 }), ['sun_min', 'fair_max']);
  assert.deepEqual(failed({ sun_min: 3, fair_max: 0 }, {}), []);
  const homes = [listing()];
  assert.equal(within(homes, context({ sun_min: 3 }, extra)).length, 0);
  assert.equal(within(homes, context({ sun_min: 3 }, extra), 'sun_min').length, 1);
});

test('every failed limit is listed, and the first is the counted reason', () => {
  const home = listing({ price: 9000, beds: 0, amenities: { doorman: false, gym: false } });
  const limits = { must_have: ['doorman', 'gym'], areas: [300] };
  const failed = failedLimits(home, context(limits));
  assert.deepEqual(failed.map((f) => f.key),
    ['price_max', 'beds_min', 'areas', 'must_have:doorman', 'must_have:gym']);
  assert.equal(failed[0].reason, 'Over budget');
  assert.deepEqual(rank([home], context(limits)).excluded, { 'Over budget': 1 });
});

test('rounding matches Python on exact ties', () => {
  assert.equal(round4(0.03125), 0.0312);
  assert.equal(round4(0.09375), 0.0938);
  assert.equal(round4(1 / 3), 0.3333);
});

const home = (id, street, lat, lon) => listing({ id, street, lat, lon });

test('five picks one home per building and skips passed homes', () => {
  const ranked = [
    home('a', '10 East 5th Street', 40.727, -73.99),
    home('b', '10 E 5 St', 40.727, -73.99),
    home('c', 'Bank St', 40.735, -74.003),
    home('d', 'Bank St', 40.736, -74.006), // Same street, another building.
    home('e', null, 40.75, -73.98),
    home('f', null, 40.75005, -73.98), // 6 m from e.
    home('g', '1 Main St', 40.70, -73.99),
    home('h', '2 Main St', 40.71, -73.99),
    home('i', '3 Main St', 40.72, -73.99),
  ];
  const picks = five(ranked, {});
  assert.deepEqual(picks.map((p) => p.id), ['a', 'c', 'd', 'e', 'g']);
  assert.deepEqual(picks[0].more, ['b']);
  assert.deepEqual(picks[3].more, ['f']);
  assert.equal(ranked[0].more, undefined);
  const passed = five(ranked, { a: { state: 'pass' }, c: { state: 'keep' } });
  assert.deepEqual(passed.map((p) => p.id), ['b', 'c', 'd', 'e', 'g']);
  assert.deepEqual(passed[0].more, []);
  assert.equal(five(ranked, {}, 2).length, 2);
});

test('must-haves Zillow cannot filter are flagged on Zillow-only homes', () => {
  const limits = { must_have: ['doorman', 'elevator', 'laundry_building'] };
  const zillow = listing({ source: 'zillow' });
  assert.deepEqual(unverifiedMustHaves(zillow, limits), ['Doorman', 'Laundry in building']);
  assert.deepEqual(unverifiedMustHaves({ ...zillow, sources: ['streeteasy', 'zillow'] }, limits), []);
  assert.deepEqual(unverifiedMustHaves(listing(), limits), []);
});

test('groups cover every criterion once', () => {
  assert.deepEqual(GROUPS.flatMap((g) => g.criteria).sort(), [...CRITERION_IDS].sort());
  assert.deepEqual(GROUPS.map((g) => g.id), ['cost', 'location', 'light', 'space', 'ready']);
  assert.equal(groupWeight(DEFAULT_WEIGHTS, 'cost'), 5);
  assert.equal(groupWeight(DEFAULT_WEIGHTS, 'light'), 5.4);
});

test('a group dial scales its members, in whole numbers, as close as it can', () => {
  const rand = random(7);
  for (let turn = 0; turn < 500; turn += 1) {
    const weights = Object.fromEntries(CRITERION_IDS.map((id) => [id, rand() < 0.3 ? 0 : Math.floor(rand() * 11)]));
    for (const group of GROUPS) {
      const asked = Math.round(rand() * 100) / 10;
      const out = scaleGroup(weights, group.id, asked);
      const members = group.criteria.map((id) => out[id]);
      assert.ok(members.every((w) => Number.isInteger(w) && w >= 0 && w <= 10));
      const mean = members.reduce((a, b) => a + b, 0) / members.length;
      assert.ok(Math.abs(mean - asked) <= 0.5 / members.length + 1e-9, `${group.id} ${asked} got ${mean}`);
    }
  }
});

test('scaling keeps proportions; all zero takes the default shape', () => {
  const out = scaleGroup({ ...DEFAULT_WEIGHTS, price: 8, value: 4, deal: 0 }, 'cost', 2);
  assert.deepEqual([out.price, out.value, out.deal], [4, 2, 0]);
  const zero = { ...DEFAULT_WEIGHTS, price: 0, value: 0, deal: 0 };
  const back = scaleGroup(zero, 'cost', 5);
  assert.deepEqual([back.price, back.value, back.deal], [8, 5, 2]);
  const full = scaleGroup({ ...DEFAULT_WEIGHTS, deal: 0 }, 'cost', 10);
  assert.deepEqual([full.price, full.value, full.deal], [10, 10, 10]);
  assert.equal(zero.price, 0);
});

test('2,000 homes rank quickly', () => {
  const rand = random(3);
  const homes = Array.from({ length: 2000 }, (_, i) => listing({
    id: `h${i}`, price: 2000 + Math.floor(rand() * 6000), sqft: 400 + Math.floor(rand() * 900),
    available_at: '2026-11-01', inspection: { judgments: { light: { score: rand() }, real_unit: { p: rand() } } },
  }));
  rank(homes, context()); // Warm up.
  let best = Infinity;
  for (let i = 0; i < 5; i += 1) {
    const start = performance.now();
    rank(homes, context());
    best = Math.min(best, performance.now() - start);
  }
  assert.ok(best < 25, `${best.toFixed(1)} ms`);
});
