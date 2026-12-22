// Offline: a hand-made network with hand-computed answers, then loose checks on the shipped transit.json.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { toLatLon } from '../../apartment_hunter/static/js/geo.js';
import { buildNetwork, reach, trip, tripMinutes, tripPath } from '../../apartment_hunter/static/js/travel.js';

const at = (x, y) => {
  const [lat, lon] = toLatLon(x, y);
  return { lat, lon };
};
// A, B, C run west to east 2 km apart; D is 2 km north of C; E is far from everything.
const spots = { A: at(0, 0), B: at(2000, 0), C: at(4000, 0), D: at(4000, 2000), E: at(30_000, 0) };
const station = (name) => ({ id: name, name, ...spots[name], lines: [], borough: 'Manhattan' });
const tiny = {
  stations: ['A', 'B', 'C', 'D', 'E'].map(station),
  patterns: [
    { line: 'X', stops: [0, 1, 2], secs: [120, 180], wait: 120 },
    { line: 'X', stops: [2, 1, 0], secs: [240, 240], wait: 300 },
    { line: 'Y', stops: [2, 3], secs: [240], wait: 60 },
    { line: 'Y', stops: [3, 2], secs: [240], wait: 60 },
  ],
  changes: [],
  tracks: [],
};
const net = buildNetwork(tiny);
const summary = (result) => result.legs.filter((l) => l.kind === 'ride').map((l) => [l.line, l.from, l.to, l.stops]);
const sum = (result) => result.legs.reduce((s, l) => s + l.minutes + (l.wait ?? 0), 0);

test('a direct ride is its wait plus the run times', () => {
  const result = trip(net, reach(net, spots.C), spots.A);
  assert.equal(result.minutes, 7);
  assert.equal(result.walkOnly, false);
  assert.deepEqual(summary(result), [['X', 'A', 'C', 2]]);
});

test('one change costs the walk and the next wait', () => {
  const reached = reach(net, spots.D);
  const result = trip(net, reached, spots.A);
  assert.equal(result.minutes, 15); // 2 + 5, then 3, then 1 + 4.
  assert.deepEqual(summary(result), [['X', 'A', 'C', 2], ['Y', 'C', 'D', 1]]);
  assert.equal(sum(result), 15);
  assert.equal(tripMinutes(net, reached, spots.A), 15);
  assert.deepEqual(tripPath(net, reached, spots.A).map((s) => [s.line, s.points.length]), [
    [null, 2],
    ['X', 3],
    ['Y', 2],
    [null, 2],
  ]);
});

test('walking wins when it is quicker', () => {
  const result = trip(net, reach(net, at(200, 0)), spots.A);
  assert.equal(result.walkOnly, true);
  assert.equal(result.minutes, 3.1); // 200 m * 1.25 / 80.
  assert.equal(result.legs.length, 1);
});

test('the two directions use their own waits and run times', () => {
  assert.equal(trip(net, reach(net, spots.C), spots.A).minutes, 7);
  assert.equal(trip(net, reach(net, spots.A), spots.C).minutes, 13);
});

test('unreachable is null', () => {
  const reached = reach(net, spots.A);
  assert.equal(trip(net, reached, spots.E), null);
  assert.equal(tripMinutes(net, reached, spots.E), null);
  assert.deepEqual(tripPath(net, reached, spots.E), []);
});

test('patterns of one line share the waiting; a much slower one does not join', () => {
  const twice = { line: 'X', stops: [0, 2], secs: [600], wait: 240 };
  const both = buildNetwork({ ...tiny, patterns: [twice, { ...twice }] });
  assert.equal(trip(both, reach(both, spots.C), spots.A).minutes, 12); // 4 / 2 + 10.
  const slow = buildNetwork({ ...tiny, patterns: [twice, { ...twice, secs: [1800] }] });
  assert.equal(trip(slow, reach(slow, spots.C), spots.A).minutes, 14); // 4 + 10, never the 30 minute one.
});

test('a walking link joins two stations', () => {
  const linked = buildNetwork({
    ...tiny,
    patterns: [tiny.patterns[0], { line: 'Y', stops: [3, 4], secs: [300], wait: 60 }],
    changes: [[2, 3, 300]],
  });
  const result = trip(linked, reach(linked, spots.E), spots.A);
  assert.equal(result.minutes, 18); // 7, then 5 on foot, then 1 + 5.
  assert.deepEqual(result.legs[2], { kind: 'walk', minutes: 5, from: 'C', to: 'D' });
});

const real = JSON.parse(readFileSync(new URL('../../apartment_hunter/static/data/transit.json', import.meta.url)));
const city = buildNetwork(real);
const timesSquare = { lat: 40.7556, lon: -73.987 };

test('Bedford Av to Union Sq is a short L ride', () => {
  const result = trip(city, reach(city, { lat: 40.7356, lon: -73.9906 }), { lat: 40.7172, lon: -73.9567 });
  const [ride] = result.legs.filter((l) => l.kind === 'ride');
  assert.equal(ride.line, 'L');
  assert.ok(ride.minutes >= 6 && ride.minutes <= 9, `${ride.minutes}`);
});

test('Times Sq to Wall St is under 25 minutes', () => {
  const minutes = tripMinutes(city, reach(city, { lat: 40.7069, lon: -74.0091 }), timesSquare);
  assert.ok(minutes > 8 && minutes < 25, `${minutes}`);
});

test('every Manhattan station reaches Times Sq within an hour', () => {
  const reached = reach(city, timesSquare);
  const slow = real.stations.filter((s) => s.borough === 'Manhattan' && !(tripMinutes(city, reached, s) <= 60));
  assert.deepEqual(slow.map((s) => s.name), []);
});

test('the shipped network is whole and uses known line letters', () => {
  const known = new Set('1 2 3 4 5 6 7 A B C D E F G J L M N Q R S SIR W Z'.split(' '));
  const lines = [...real.patterns, ...real.tracks].map((p) => p.line).concat(real.stations.flatMap((s) => s.lines));
  assert.deepEqual(lines.filter((line) => !known.has(line)), []);
  for (const p of real.patterns) {
    assert.equal(p.secs.length, p.stops.length - 1);
    assert.ok(p.secs.every((s) => s > 0) && p.wait > 0 && p.wait <= 600);
    assert.ok(p.stops.every((i) => real.stations[i]));
  }
  const served = new Set(real.patterns.flatMap((p) => p.stops));
  assert.equal(served.size, real.stations.length);
});
