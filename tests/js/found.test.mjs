import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { joinSites, layOver, readCapture, searchPages } from '../../apartment_hunter/static/js/found.js';

const LISTS = { areas: [{ id: 100, box: [40.7, -74.02, 40.88, -73.91] }], amenities: [{ id: 'doorman', label: 'Doorman', streeteasy: 'doorman', zillow: null }] };
const LIMITS = { price_min: 0, price_max: 5000, beds_min: 0, beds_max: null, baths_min: 1, sqft_min: 0, areas: [100], must_have: [], move_in_by: null, sources: ['streeteasy', 'zillow'], no_budget: false };
const home = (id, more = {}) => ({ id, source: 'streeteasy', kind: 'unit', street: '10 Main Street', unit: '4B', price: 3000, beds: 1, lat: 40.75, lon: -73.98, photos: [], urls: {}, detail_level: 'full', ...more });
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00`;

// The patterns the extension opens pages by, read from its own file: a page it would refuse is a search that fails.
const source = readFileSync(new URL('../../apartment_hunter/extension/background.js', import.meta.url), 'utf8');
const opens = Object.fromEntries([...source.matchAll(/page: \/(.+)\/, every: 'https:\/\/(?:www\.)?(\w+)/g)].map(([, pattern, site]) => [site, new RegExp(pattern)]));

test('a search opens one page of each site, more only when asked, and the extension accepts each', () => {
  assert.deepEqual(Object.keys(opens).sort(), ['streeteasy', 'zillow']);
  const changes = [{}, { areas: [] }, { no_budget: true }, { beds_min: 1, beds_max: 2, must_have: ['doorman'], move_in_by: '2027-02-01', baths_min: 2, sqft_min: 700 }, { price_min: 2000 }];
  for (const change of changes) {
    for (const count of [1, 2, 3]) {
      const pages = searchPages({ ...LIMITS, ...change }, count, LISTS);
      assert.deepEqual(pages.map(({ site }) => site), [...Array(count).fill('streeteasy'), ...Array(count).fill('zillow')]);
      assert.equal(new Set(pages.map(({ url }) => url)).size, pages.length);
      for (const { site, url } of pages) assert.match(url, opens[site]);
    }
  }
  assert.deepEqual(searchPages({ ...LIMITS, sources: ['zillow'] }, 1, LISTS).map(({ site }) => site), ['zillow']);
  assert.doesNotMatch(searchPages({ ...LIMITS, no_budget: true }, 1, LISTS)[0].url, /price/);
});

test('the extension keeps the limits of the tool it comes from', () => {
  assert.match(source, /MOST_PAGES = 3;/);
  assert.match(source, /LEAST_PAUSE_S = 20;/);
  assert.match(source, /REST_MS = 15 \* 60_000;/);
  assert.match(source, /REUSE_MS = 10 \* 60_000;/);
});

test('a page that cannot be read gives no homes and no error', () => {
  for (const site of ['streeteasy', 'zillow']) {
    for (const extracted of [null, '', '{', '1:{"a":"$1"}\n', '{"props":null}', 'null']) {
      assert.deepEqual(readCapture(site, { extracted, answers: [{ status: 200, body: '<html>' }, { status: 200, body: 'null' }] }), { listings: [], total: null });
    }
  }
});

test('two unit numbers are two homes, one unit on both sites is one', () => {
  const z = (id, more) => home(id, { source: 'zillow', ...more });
  assert.equal(joinSites([home('se:1'), z('z:1', { street: '10 Main St', unit: 'APT 4B', price: 3100 })]).length, 1);
  assert.equal(joinSites([home('se:1'), z('z:2', { unit: '5C' })]).length, 2);
  assert.equal(joinSites([home('se:1'), z('z:3', { street: 'Main St', unit: null, price: 3050 })]).length, 1);
  assert.equal(joinSites([home('se:1'), z('z:4', { street: 'Main St', unit: null, price: 3500 })]).length, 2);
});

test('searching again keeps what is known, notes a new rent, and never undoes it from a reused page', () => {
  const one = layOver([], [home('se:1', { sqft: 700, photos: ['a', 'b'] }), home('se:2')], day(1));
  assert.equal(one.added, 2);
  const two = layOver(one.homes, [home('se:1', { price: 2800, sqft: null, detail_level: 'map' })], day(2));
  const cheaper = two.homes.find(({ id }) => id === 'se:1');
  assert.equal(two.added, 0);
  assert.equal(two.homes.length, 2);
  assert.equal(cheaper.sqft, 700);
  assert.deepEqual(cheaper.photos, ['a', 'b']);
  assert.equal(cheaper.first_seen, day(1));
  assert.equal(cheaper.last_seen, day(2));
  assert.deepEqual(cheaper.price_history.map(({ price }) => price), [3000, 2800]);
  const reused = layOver(two.homes, [home('se:1', { price: 3000 }), home('se:3')], day(3), new Set(['se:1', 'se:3']));
  assert.equal(reused.homes.find(({ id }) => id === 'se:1').price, 2800);
  assert.equal(reused.added, 1);
});

test('a home first found on Zillow stays one home once StreetEasy has it too', () => {
  const first = layOver([], [home('z:9', { source: 'zillow' })], day(1)).homes;
  const [both] = joinSites([home('se:9'), home('z:9', { source: 'zillow' })]);
  const { homes } = layOver(first, [both], day(2));
  assert.deepEqual(homes.map(({ id }) => id), ['se:9']);
});
