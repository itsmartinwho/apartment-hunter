// Finding typed places: a hand-made table first, then the shipped addresses, stations and neighborhoods.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { metresBetween, toLatLon } from '../../apartment_hunter/static/js/geo.js';
import { findPlaces, parseAddresses } from '../../apartment_hunter/static/js/places.js';

// As write_addresses stores them: each row is the difference from the row before.
const deltas = (rows) => rows.flatMap((row, i) => row.map((v, k) => v - (i ? rows[i - 1][k] : 0)));
const tiny = {
  addresses: parseAddresses({
    'Elm St': deltas([[10, 0, 0], [12, 20, 0], [13, 30, 0], [100, 5000, 0], [106, 0, -8000], [3110, 90, 90]]),
  }),
};
const xOf = (place) => Math.round((place.lon - toLatLon(0, 0)[1]) * 84_460);

test('a number not in the table gives the nearest one on the same side, under the typed number', () => {
  const [found] = findPlaces('14 elm street', tiny);
  assert.equal(found.label, '14 Elm St');
  assert.equal(xOf(found), 20); // Number 12, not 13 across the road.
  assert.equal(xOf(findPlaces('15 elm st', tiny)[0]), 30);
  assert.equal(xOf(findPlaces('31-10 elm st', tiny)[0]), 90);
  assert.deepEqual(findPlaces('58 elm st', tiny), []); // 100 is the nearest, more than 40 away.
});

test('one name in two places far apart gives both', () => {
  const found = findPlaces('102 elm st', tiny);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((p) => p.label), ['102 Elm St', '102 Elm St']);
  assert.ok(metresBetween(...found) > 5000);
});

const read = (name) => readFileSync(new URL(`../../apartment_hunter/static/data/${name}`, import.meta.url));
const data = {
  addresses: parseAddresses(JSON.parse(gunzipSync(read('addresses.json.gz')))),
  stations: JSON.parse(read('transit.json')).stations,
  neighborhoods: JSON.parse(read('neighborhoods.json')),
};
const first = (query) => findPlaces(query, data)[0];
const labels = (query) => findPlaces(query, data).map((p) => p.label);

test('an address, however the street is written', () => {
  for (const query of ['350 5th ave', '350 Fifth Avenue', '350 5 AV', '350 5thave', '350 5th']) {
    const found = first(query);
    assert.equal(found.label, '350 5th Av', query);
    assert.equal(found.kind, 'address');
    assert.equal(found.detail, 'Midtown South');
    assert.ok(metresBetween(found, { lat: 40.7484, lon: -73.9857 }) < 150);
  }
});

test('forgiving of case, short forms, missing spaces and one wrong letter', () => {
  const cases = {
    'PERRY STREET': 'Perry St', perrystreet: 'Perry St', 'pery st': 'Perry St', 'east 72nd street': 'E 72nd St',
    e72: 'E 72nd St', 'w 4th st': 'W 4th St', 'west 4': 'W 4 St-Wash Sq', w4: 'W 4 St-Wash Sq', '5 av': '5th Av',
    'fifth avenue': '5th Av', 'union sq': 'Union Sq', unionsquare: 'Union Sq', stmarks: 'St Marks Av',
    'west vilage': 'West Village', 'village west': 'West Village', lowereastside: 'Lower East Side',
    'blecker st': 'Bleecker St',
  };
  for (const [query, want] of Object.entries(cases)) assert.equal(first(query)?.label, want, query);
});

test('stations carry their lines, areas carry no detail', () => {
  const station = findPlaces('sq union', data)[0];
  assert.equal(station.kind, 'station');
  assert.equal(station.label, '14 St-Union Sq');
  assert.ok(station.lines.includes('L'));
  assert.deepEqual([first('west village').kind, first('west village').detail], ['area', '']);
  assert.ok(labels('columbia').includes('116 St-Columbia University'));
});

test('nothing for nothing, and never more than the limit', () => {
  for (const query of ['', '  ', '%$', 'qqqqqq', '9999 perry st']) assert.deepEqual(findPlaces(query, data), [], query);
  assert.equal(findPlaces('w', data, 3).length, 3);
  assert.equal(findPlaces('broadway', data).length, 6);
});

test('each keystroke takes under 5 ms once the first is done', () => {
  const queries = ['350 5th avenue', 'williamsburg', 'blecker street', '100 broadway', '1234 lexingtn avenue'];
  const typed = queries.flatMap((q) => Array.from({ length: q.length }, (_, i) => q.slice(0, i + 1)));
  for (const q of typed) findPlaces(q, data); // Warm up.
  let each = Infinity;
  for (let round = 0; round < 5; round += 1) { // The best of five, so a busy computer does not fail it.
    const start = performance.now();
    for (const q of typed) findPlaces(q, data);
    each = Math.min(each, (performance.now() - start) / typed.length);
  }
  assert.ok(each < 5, `${each.toFixed(1)} ms`);
});
