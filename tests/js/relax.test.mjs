import assert from 'node:assert/strict';
import { test } from 'node:test';

import { relaxations, widerThanLastSearch } from '../../apartment_hunter/static/js/relax.js';
import { LIMITS, areas, context, listing } from './fixtures.mjs';

const home = (id, extra = {}) => listing({ id, street: `${id.length} ${id} St`, ...extra });
const byKey = (list) => Object.fromEntries(list.map((r) => [r.key, r]));

test('less sun and a dearer rent are ways to widen a search', () => {
  const extra = { light: new Map([['dim', { expected: 2.2 }]]), fair: new Map([['dear', { gap: -0.06 }]]) };
  const out = byKey(relaxations([home('match'), home('dim'), home('dear')], context({ sun_min: 3, fair_max: 0 }, extra), {}));
  assert.deepEqual([out.sun_min.label, out.sun_min.opens, out.sun_min.patch], ['2 h of sun', 1, { sun_min: 2 }]);
  assert.deepEqual([out.fair_max.label, out.fair_max.opens, out.fair_max.patch], ['10% over similar homes', 1, { fair_max: 10 }]);
});

test('each step says what it opens and how many reach the five', () => {
  const limits = { price_max: 5000, max_walk_min: 10, areas: [100], must_have: ['doorman'] };
  const homes = [
    home('match'),
    home('pricey', { price: 5200 }),
    home('pricier', { price: 5400 }),
    home('walk', { subway: { walk_min: 12 } }),
    home('cobble', { area_id: 321 }),
    home('door', { amenities: { doorman: false } }),
    home('both', { price: 5100, subway: { walk_min: 12 } }),
    home('passed', { price: 5100 }),
  ];
  const marks = { passed: { state: 'pass' } };
  const out = byKey(relaxations(homes, context(limits), marks));
  assert.equal(out['price_max:250'].opens, 1);
  assert.equal(out['price_max:250'].label, '$250 more');
  assert.deepEqual(out['price_max:250'].patch, { price_max: 5250 });
  assert.equal(out['price_max:500'].opens, 2);
  assert.equal(out['price_max:500'].top, 2);
  assert.equal(out.max_walk_min.label, '3 more minutes to walk');
  assert.equal(out['areas:321'].label, 'Add Cobble Hill');
  assert.deepEqual(out['areas:321'].patch, { areas: [100, 321] });
  assert.deepEqual(out['must_have:doorman'].patch, { must_have: [] });
  assert.ok(Object.values(out).every((r) => r.opens > 0));
});

test('entries are sorted by places in the five, then by count', () => {
  const homes = [
    ...Array.from({ length: 6 }, (_, i) => home(`m${'m'.repeat(i)}`, { price: 2000, area_id: 154 })),
    home('dear', { price: 7600, area_id: 154 }),
    home('far', { price: 1000, subway: { walk_min: 16 } }),
  ];
  const out = relaxations(homes, context());
  assert.equal(out[0].key, 'max_walk_min');
  assert.equal(out[0].top, 1);
  assert.equal(out.at(-1).top, 0);
});

test('the other steps', () => {
  const limits = {
    price_min: 3000, beds_min: 1, beds_max: 2, baths_min: 1.5, sqft_min: 600, max_tier: 2, max_travel_min: 30,
    strict_move_in: true, no_ground_floor: true, sources: ['streeteasy'], include_building_groups: false,
  };
  const ok = { baths: 2, available_at: '2026-11-01' };
  const homes = [
    home('cheap', { ...ok, price: 2500 }), home('studio', { ...ok, beds: 0 }), home('big', { ...ok, beds: 3 }),
    home('bath', { ...ok, baths: 1 }), home('small', { ...ok, sqft: 520 }), home('tier', { ...ok, area_id: 100 }),
    home('trip', ok), home('late', { baths: 2, available_at: '2026-11-20' }), home('nodate', { baths: 2 }),
    home('ground', { ...ok, floor: 0 }), home('zillow', { ...ok, source: 'zillow' }),
    home('group', { ...ok, kind: 'building_group' }),
  ];
  const out = byKey(relaxations(homes, context(limits, { trips: new Map([['trip', [38]]]) })));
  assert.deepEqual(Object.keys(out).sort(), [
    'baths_min', 'beds_max', 'beds_min', 'include_building_groups', 'max_tier', 'max_travel_min', 'move_in_by',
    'no_ground_floor', 'price_min', 'sources:zillow', 'sqft_min', 'strict_move_in',
  ]);
  assert.equal(out.move_in_by.patch.move_in_by, '2026-11-29');
  assert.equal(out.beds_min.label, 'Include studios');
  assert.equal(out.max_travel_min.label, '10 more minutes of travel');
});

test('wider than the last search', () => {
  const last = { ...LIMITS, areas: [157, 115] };
  const wider = (patch, before = last) => widerThanLastSearch({ ...last, ...patch }, before, areas);
  assert.equal(wider({}), false);
  assert.equal(widerThanLastSearch(LIMITS, null, areas), false);
  for (const patch of [
    { price_max: 8000 }, { beds_min: 0 }, { move_in_by: '2026-12-01' }, { areas: [157, 115, 321] }, { areas: [100] },
  ]) assert.equal(wider(patch), true, JSON.stringify(patch));
  for (const patch of [{ price_max: 6000 }, { beds_min: 2 }, { areas: [157] }, { areas: [102] }]) {
    assert.equal(wider(patch), false, JSON.stringify(patch));
  }
  assert.equal(wider({ must_have: [] }, { ...last, must_have: ['gym'] }), true);
  assert.equal(wider({}, { ...last, sources: ['zillow'] }), true);
});
