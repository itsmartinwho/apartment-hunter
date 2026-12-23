import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LENSES, columns, fromScale, gradient, lets, toScale } from '../../apartment_hunter/static/js/lens.js';
import { readWishes } from '../../apartment_hunter/static/js/wishes.js';
import { areas } from './fixtures.mjs';

const model = {
  places: [{ label: 'Wall Street' }],
  light: new Map([['a', { expected: 3.2 }], ['b', { expected: 9 }]]),
  fair: new Map([['a', { gap: 0.1 }], ['b', { gap: -0.62 }]]),
  tripOf: (home) => ({ a: 22, b: 75 }[home.id] ?? null),
};
const homes = ['a', 'b', 'c'].map((id) => ({ id }));

test('every home falls in one column, or counts as unknown', () => {
  for (const lens of Object.values(LENSES)) {
    const { bars, unknown } = columns(lens, homes, model);
    assert.equal(bars.reduce((all, bar) => all + bar.n, 0), 2);
    assert.equal(unknown, 1);
    assert.equal(bars[bars.length - 1].n, 1); // What lies beyond the scale counts at its end.
  }
});

test('rent under similar homes is a negative number', () => {
  assert.equal(LENSES.rent.value({ id: 'a' }, model), -10);
  assert.equal(LENSES.rent.one(-10), '10% under similar');
});

test('the loose end of a slider stands for no limit', () => {
  for (const lens of Object.values(LENSES)) {
    assert.equal(fromScale(lens, toScale(lens, lens.off)), lens.off);
    assert.equal(lets(lens, lens.off, 1e6), true);
  }
  assert.equal(toScale(LENSES.sun, 3), 3);
  assert.equal(lets(LENSES.sun, 3, 2.9), false);
  assert.equal(lets(LENSES.trip, 30, 31), false);
  assert.equal(lets(LENSES.rent, 0, null), true); // Unknown never rules a home out.
});

test('the words a slider writes are read back as the same limit', () => {
  const map = { areas, stations: [{ name: 'Wall St', lat: 40.7068, lon: -74.0091 }], places: [] };
  for (const [id, values] of [['sun', [0.5, 3, 7.5]], ['trip', [5, 45]], ['rent', [-40, -5, 0, 15]]]) {
    const lens = LENSES[id];
    for (const value of values) {
      const [part] = readWishes(lens.say(value, model), map);
      assert.equal(part?.limits?.[lens.limit], value, lens.say(value, model));
      assert.equal(part.lens, id);
    }
  }
});

test('a colour for every value, and a scale to read it by', () => {
  for (const lens of Object.values(LENSES)) {
    for (const value of [-99, lens.min, (lens.min + lens.max) / 2, lens.max, 999]) assert.match(lens.colour(value), /^#[0-9a-f]{6}$/);
    assert.match(gradient(lens), /^linear-gradient\(90deg, #/);
  }
});
