import assert from 'node:assert/strict';
import { test } from 'node:test';

import { carriedMarks, changes } from '../../apartment_hunter/static/js/changes.js';

const history = (...prices) => prices.map((price, i) => ({ t: `2026-12-0${i + 1}T10:00:00`, price }));

test('new since the last search', () => {
  const home = { first_seen: '2026-12-05T10:00:00' };
  assert.equal(changes(home, '2026-12-05T09:59:00').isNew, true);
  assert.equal(changes(home, '2026-12-06T10:00:00').isNew, false);
  assert.equal(changes(home, null).isNew, false);
});

test('the latest change of rent', () => {
  assert.deepEqual(changes({ price_history: history(5000, 5200, 4900) }).drop,
    { was: 5200, now: 4900, date: '2026-12-03T10:00:00' });
  const up = changes({ price_history: history(5000, 5200) });
  assert.deepEqual(up.rise, { was: 5000, now: 5200, date: '2026-12-02T10:00:00' });
  assert.equal(up.drop, null);
  assert.deepEqual(changes({}), { isNew: false, drop: null, rise: null });
});

test('a home found on a second site keeps what was said about it', () => {
  const marks = { 'z:1': { state: 'keep' }, 'z:2': { state: 'pass' }, 'se:2': { state: 'keep' }, 'z:3': { state: 'keep' } };
  const homes = [{ id: 'se:1', merged_ids: ['se:1', 'z:1'] }, { id: 'se:2', merged_ids: ['se:2', 'z:2'] }, { id: 'z:3' }];
  const moved = carriedMarks(marks, homes);
  assert.deepEqual(moved, { 'se:1': { state: 'keep' }, 'se:2': { state: 'keep' }, 'z:3': { state: 'keep' } });
  assert.equal(carriedMarks(moved, homes), moved);
});
