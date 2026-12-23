import assert from 'node:assert/strict';
import { test } from 'node:test';

import { areas } from './fixtures.mjs';

test('tree, ancestors and descendants', () => {
  assert.deepEqual(areas.ancestors(157), [102, 100, 1]);
  assert.deepEqual(areas.roots.map((a) => a.id), [1]);
  assert.deepEqual(areas.children.get(102).map((a) => a.id), [157, 115]);
  assert.deepEqual(new Set(areas.descendants(100)), new Set([102, 157, 115, 154]));
  assert.equal(areas.byId.get(157).name, 'West Village');
});

test('a tier is inherited from the nearest ancestor, else 3', () => {
  assert.deepEqual(areas.tierOf(157, { 157: 1 }), { tier: 1, own: true, fromName: 'West Village' });
  assert.deepEqual(areas.tierOf(157, { 100: 2, 102: 4 }), { tier: 4, own: false, fromName: 'All Downtown' });
  assert.deepEqual(areas.tierOf(157, {}), { tier: 3, own: false, fromName: null });
  assert.equal(areas.tierOf(null, { 100: 1 }).tier, 3);
  assert.equal(areas.tierOf(157, { 157: 9, 100: 2 }).tier, 2);
});

test('leaving a neighborhood out keeps the rest of its borough', () => {
  const left = areas.leaveOut([100, 300], 157);
  assert.deepEqual([157, 115, 154, 302].map((id) => areas.inSelection(id, left)), [false, true, true, true]);
  assert.deepEqual(areas.leaveOut([302, 321], 302), [321]);
});

test('selection and coverage', () => {
  assert.equal(areas.inSelection(157, [100]), true);
  assert.equal(areas.inSelection(157, ['102']), true);
  assert.equal(areas.inSelection(157, [300]), false);
  assert.equal(areas.inSelection(null, [100]), false);
  assert.equal(areas.covered(102, new Set([157, 115])), true);
  assert.equal(areas.covered(102, new Set([157])), false);
  assert.equal(areas.inSelection(102, [157, 115]), false);
});
