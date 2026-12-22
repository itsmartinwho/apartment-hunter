import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEXT, explain } from '../../apartment_hunter/static/js/reasons.js';
import { CRITERION_IDS, rank } from '../../apartment_hunter/static/js/rank.js';
import { context, listing } from './fixtures.mjs';

const plain = (id, extra = {}) => listing({ id, floor: 5, sqft: 650, area_name: 'West Village', ...extra });

test('every criterion has text functions', () => {
  assert.deepEqual(Object.keys(TEXT).sort(), [...CRITERION_IDS].sort());
});

test('good and bad phrases use the home\'s own numbers', () => {
  const ctx = context({}, {
    light: new Map([['g', { expected: 5.23 }], ['b', { expected: 0.4 }]]),
    trips: new Map([['g', [22]], ['b', [55]]]),
    places: [{ label: 'work' }],
    fair: new Map([['g', { gap: 410 / 4000, fair: 4000 }], ['b', { gap: -350 / 7050, fair: 7050 }]]),
  });
  const judged = (score) => ({ judgments: Object.fromEntries(
    ['views', 'light', 'windows', 'renovation', 'space'].map((k) => [k, { score }]),
  ) });
  const good = plain('g', {
    price: 3590, beds: 2, floor: 14, sqft: 820, months_free: 1, available_at: '2026-11-01',
    subway: { walk_min: 3.2, lines: ['F'] }, lines_nearby: ['A', 'C', 'E', 'F', 'M'],
    inspection: { ...judged(1), observations: { view: 'Skyline over low roofs' } },
  });
  const bad = plain('b', {
    price: 7400, beds: 0, floor: 2, sqft: null, sqft_estimated: 480, months_free: 0, available_at: '2027-03-20',
    subway: { walk_min: 11.4 }, lines_nearby: ['L'], area_id: 154, area_name: 'Washington Heights',
    inspection: judged(0),
  });
  const say = (home, isGood) => Object.fromEntries(CRITERION_IDS.map(
    (id) => [id, TEXT[id](home, isGood, ctx, isGood ? 1 : 0)],
  ));
  assert.deepEqual(say(good, true), {
    price: '$3,910 under budget', value: '$410 under similar homes', neighborhood: 'An area you love',
    subway: '3 min to the F', lines: '5 subway lines nearby', travel: '22 min to work', size: '820 ft²',
    bedrooms: '2 bedrooms', floor: '14th floor', move_in: 'Free from Nov 1', deal: '1 month free',
    sunlight: '5.2 h of sun a day', views: 'Skyline view', light: 'Bright rooms',
    windows: 'Floor-to-ceiling windows', renovation: 'Like new', space: 'Feels roomy',
  });
  assert.deepEqual(say(bad, false), {
    price: 'Top of your budget', value: '$350 over similar homes', neighborhood: 'Area low on your list',
    subway: '11 min to the subway', lines: 'Only 1 subway line', travel: '55 min to work',
    size: 'Studio', bedrooms: 'Studio', floor: '2nd floor', move_in: 'Free from Mar 20',
    deal: 'No free months', sunlight: '0.4 h of sun a day', views: 'No real view', light: 'Little daylight',
    windows: 'Small windows', renovation: 'Older finishes', space: 'Feels cramped',
  });
  assert.equal(TEXT.deal(plain('x', { months_free: 2 }), true, ctx), '2 months free');
});

test('a middling value has no text', () => {
  const home = plain('m', { price: 5000, subway: { walk_min: 7.5 }, floor: 4 });
  for (const id of ['subway', 'size', 'floor']) {
    assert.equal(TEXT[id](home, true, context(), 0.5), null);
    assert.equal(TEXT[id](home, false, context(), 0.5), null);
  }
});

test('explain returns the strongest sides, one per near-duplicate family', () => {
  const light = new Map([['star', { expected: 5 }], ['a', { expected: 1 }], ['b', { expected: 1 }]]);
  const fair = new Map([['star', { gap: -0.1, fair: 5000 }], ['a', { gap: 0, fair: 5000 }], ['b', { gap: 0, fair: 5000 }]]);
  const windows = (score) => ({ judgments: { windows: { score }, light: { score } } });
  const ctx = context({}, { light, fair });
  const field = rank([
    plain('star', { price: 5500, floor: 14, inspection: windows(1), subway: { walk_min: 12 } }),
    plain('a', { inspection: windows(0.5) }),
    plain('b', { inspection: windows(0.5) }),
  ], ctx).homes;
  const out = explain(field.find((h) => h.id === 'star'), field, ctx);
  assert.deepEqual(out.why.map((r) => r.id), ['sunlight', 'floor']);
  assert.deepEqual(out.why[0], { id: 'sunlight', group: 'light', text: '5 h of sun a day', lift: out.why[0].lift });
  assert.deepEqual(out.cost.map((r) => r.text), ['12 min to the subway', '$500 over similar homes']);
  assert.ok(out.why.every((r) => r.lift > 0) && out.cost.every((r) => r.lift < 0));
  const off = explain(field.find((h) => h.id === 'star'), field, { ...ctx, weights: { ...ctx.weights, sunlight: 0 } });
  assert.ok(!off.why.some((r) => r.id === 'sunlight'));
});

test('a rent far under similar homes says to ask why, before anything else it gives up', () => {
  const field = [plain('odd', { price: 2500, floor: 1 }), plain('fair', { price: 3600, floor: 9 })];
  const told = (gap) => explain(field[0], field, context({}, { fair: new Map([['odd', { gap, fair: 4000 }]]) })).cost;
  assert.equal(told(0.375)[0].text, 'Oddly cheap: ask why');
  assert.ok(told(0.375).length <= 2);
  assert.ok(told(0.1).every((c) => c.text !== 'Oddly cheap: ask why'));
});
