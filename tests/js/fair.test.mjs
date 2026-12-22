import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fairRents } from '../../apartment_hunter/static/js/fair.js';
import { listing, random } from './fixtures.mjs';

const at = (id, price, extra = {}) => listing({ id, price, lat: 40.73, lon: -74, ...extra });
const neighbours = (n, price = 4000) => Array.from({ length: n }, (_, i) => at(`n${i}`, price, { lat: 40.73 + i * 1e-4 }));

test('the rent of similar homes and the gap to it', () => {
  const fair = fairRents([at('me', 3600), ...neighbours(6)]).get('me');
  assert.equal(fair.fair, 4000);
  assert.ok(Math.abs(fair.gap - 0.1) < 1e-9);
  assert.equal(fair.count, 6);
  assert.equal(fair.similar.length, 6);
  assert.deepEqual([fair.low, fair.high], [4000, 4000]);
});

test('fewer than six similar homes give no entry', () => {
  assert.equal(fairRents([at('me', 3600), ...neighbours(5)]).has('me'), false);
});

test('building groups, from-prices, other sizes and far homes do not count', () => {
  const homes = [
    at('me', 3600), ...neighbours(5),
    at('group', 100, { kind: 'building_group' }),
    at('from', 100, { price_is_from: true }),
    at('two', 100, { beds: 2 }),
    at('far', 100, { lat: 40.76 }),
  ];
  const out = fairRents(homes);
  assert.equal(out.has('me'), false);
  assert.equal(out.has('group'), false);
  assert.equal(out.has('from'), false);
});

test('the twelve nearest, weighted toward the closest, on effective rents', () => {
  const near = Array.from({ length: 7 }, (_, i) => at(`c${i}`, 9999, { net_effective: 3000 }));
  const away = Array.from({ length: 20 }, (_, i) => at(`f${i}`, 5000, { lat: 40.742 }));
  const fair = fairRents([at('me', 3000), ...near, ...away]).get('me');
  assert.equal(fair.count, 12);
  assert.equal(fair.fair, 3000);
  assert.equal(fair.gap, 0);
});

test('four or more bedrooms are one kind', () => {
  const homes = [at('me', 8000, { beds: 4 }), ...neighbours(6, 9000).map((h) => ({ ...h, beds: 5 }))];
  assert.equal(fairRents(homes).get('me').fair, 9000);
});

test('2,000 homes are quick', () => {
  const rand = random(5);
  const homes = Array.from({ length: 2000 }, (_, i) => at(`h${i}`, 2000 + Math.floor(rand() * 6000), {
    lat: 40.70 + rand() * 0.06, lon: -74.01 + rand() * 0.06, beds: Math.floor(rand() * 4), sqft: 400 + rand() * 900,
  }));
  fairRents(homes);
  const start = performance.now();
  const out = fairRents(homes);
  const took = performance.now() - start;
  assert.ok(out.size > 1900);
  assert.ok(took < 150, `${took.toFixed(1)} ms`);
});
