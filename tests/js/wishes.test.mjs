import assert from 'node:assert/strict';
import { test } from 'node:test';

import { layWishes, placeIn, readWishes, wishesToSettings } from '../../apartment_hunter/static/js/wishes.js';
import { LIMITS, areas } from './fixtures.mjs';

const stations = [
  { name: '14 St-Union Sq', lat: 40.7347, lon: -73.99 }, { name: 'Wall St', lat: 40.7068, lon: -74.0091 },
  { name: '86 St', lat: 40.7794, lon: -73.9559 }, { name: '86 St', lat: 40.7889, lon: -73.9762 },
];
const map = { areas, stations, neighborhoods: [], today: new Date(2026, 11, 23) };
const read = (text, more = {}) => readWishes(text, { ...map, ...more });
const words = (text, more) => read(text, more).map((p) => p.text);
const limits = (text, more) => wishesToSettings(read(text, more), { limits: LIMITS, areas }).limits;

test('the sentence of the first screen is read whole', () => {
  const text = 'One bedroom under $4,500, 3 hours of sun, 25 minutes to Union Square, fair rent';
  const parts = read(text);
  assert.deepEqual(parts.map((p) => p.text), ['1 bed', 'Up to $4,500', '3+ h of sun', '25 min to Union Square', 'Fair rent']);
  assert.deepEqual(parts.map((p) => text.slice(...p.at)), ['One bedroom', 'under $4,500', '3 hours of sun', '25 minutes to Union Square', 'fair rent']);
  assert.deepEqual(parts.map((p) => p.lens).filter(Boolean), ['sun', 'trip', 'rent']);
  const out = wishesToSettings(parts, { limits: LIMITS, areas });
  assert.deepEqual(out.limits, { beds_min: 1, beds_max: 1, price_max: 4500, no_budget: false, sun_min: 3, max_travel_min: 25, fair_max: 0 });
  assert.deepEqual(out.places.map((p) => p.label), ['Union Square']);
});

test('the same wish in other words', () => {
  assert.deepEqual(words('2BR 1.5 bath between $5,000 and $7,500'), ['2 beds', '1.5+ baths', '$5,000 to $7,500']);
  assert.deepEqual(words('studio or one bedroom, max $4k'), ['Studio or 1 bed', 'Up to $4,000']);
  assert.deepEqual(words('at least two bedrooms, 800 sq ft'), ['2+ beds', '800+ ft²']);
  assert.equal(limits('10% under similar homes').fair_max, -10);
  assert.equal(limits('5 min walk to the subway').max_walk_min, 5);
  assert.equal(limits('The subway should be 6 minutes away at most').max_walk_min, 6);
  assert.deepEqual(limits('elevator, washer/dryer, not on the ground floor').must_have, ['elevator', 'laundry_in_unit']);
});

test('what was not asked for is not a filter', () => {
  assert.deepEqual(words('quiet place with character'), []);
  assert.deepEqual(words('no doorman, dishwasher if possible'), []);
  assert.deepEqual(limits('12 hours of sun'), {}); // More than any home has.
  assert.deepEqual(words('renovated', { unjudged: ['renovation'] }), []);
  assert.deepEqual(words('renovated'), ['Renovated']);
});

test('work has to be placed before a trip to it counts', () => {
  const [asked] = read('30 min to work');
  assert.equal(asked.needs, 'Work');
  assert.equal(asked.limits, undefined);
  assert.equal(limits('30 min to work', { places: [{ id: 'a', label: 'Work', lat: 40.75, lon: -73.98 }] }).max_travel_min, 30);
  assert.equal(read('25 minutes to 86th St')[0].needs, 'Work'); // There are two.
  assert.equal(placeIn('Wall Street, please', { stations }).label, 'Wall Street');
  assert.equal(placeIn('nowhere at all', { stations }), null);
});

test('neighborhoods in and out', () => {
  assert.deepEqual(limits('in Chelsea or the West Village').areas, [115, 157]);
  const { areas: left } = limits('in Brooklyn but not Williamsburg');
  assert.deepEqual([areas.inSelection(321, left), areas.inSelection(302, left), areas.inSelection(157, left)], [true, false, false]);
});

test('the lowest rent never passes the highest', () => {
  const set = (text) => ({ ...LIMITS, price_min: 3000, ...wishesToSettings(read(text), { limits: { ...LIMITS, price_min: 3000 }, areas }).limits });
  assert.ok(set('under $2,500').price_min <= 2500);
  assert.ok(set('at least $9,000').price_max >= 9000);
});

test('changing the sentence takes back what it had set, but not what was changed by hand', () => {
  const state = { limits: { ...LIMITS, sun_min: 0 }, weights: {}, places: [{ id: 'p', label: 'Work', lat: 40.7, lon: -74 }], areas };
  const lay = (text, held) => {
    const { patch, held: next } = layWishes(read(text), state, held);
    Object.assign(state, patch);
    return next;
  };
  let held = lay('under $4,500, 3 hours of sun, 25 minutes to Union Square');
  assert.deepEqual([state.limits.price_max, state.limits.sun_min, state.places[0].label], [4500, 3, 'Union Square']);
  held = lay('under $4,500', held);
  assert.deepEqual([state.limits.price_max, state.limits.sun_min, state.limits.max_travel_min, state.places[0].label], [4500, 0, 0, 'Work']);
  state.limits = { ...state.limits, price_max: 5200 };
  lay('', held);
  assert.equal(state.limits.price_max, 5200);
});
