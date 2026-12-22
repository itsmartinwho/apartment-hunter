import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clock, planICS, planText, planVisits, sunnyTimes } from '../../apartment_hunter/static/js/plan.js';
import { STEPS, sunTable } from '../../apartment_hunter/static/js/sun.js';
import { random } from './fixtures.mjs';

const date = '2026-12-26';
// Homes on a line; a minute of travel per unit of `at`.
const home = (id, at, extra = {}) => ({ id, street: `${id} St`, lat: at, lon: 0, price: 4850, ...extra });
const travel = (a, b) => ({ minutes: Math.abs(a.lat - b.lat), legs: [] });
const ids = (plan) => plan.stops.map((s) => s.home.id);
const plan = (homes, extra = {}) => planVisits(homes, { date, travel, ...extra });

test('the shortest way round, with arrivals on the next five minutes', () => {
  const day = plan([home('a', 0), home('c', 40), home('b', 12)], { from: { lat: -3, lon: 0 } });
  assert.deepEqual(ids(day), ['a', 'b', 'c']);
  assert.deepEqual(day.stops.map((s) => [s.arrive, s.leave]), [[605, 630], [645, 670], [700, 725]]);
  assert.equal(day.travelMinutes, 43);
  assert.equal(day.end, 725);
  assert.deepEqual(day.stops[1].trip, { minutes: 12, legs: [], unknown: false });
  assert.equal(day.stops[0].sun, null);
  assert.equal(day.stops[0].sunAt, null);
});

test('without a starting place the day begins at the first home', () => {
  const day = plan([home('a', 0), home('b', 10)], { start: 9 * 60, visit: 30 });
  assert.equal(day.stops[0].trip, null);
  assert.deepEqual(day.stops.map((s) => s.arrive), [540, 580]);
  assert.deepEqual(plan([]), { stops: [], travelMinutes: 0, end: 600 });
});

test('a way no one knows counts as an hour and says so', () => {
  const day = planVisits([home('a', 0), home('b', 1)], { date, travel: () => null });
  assert.deepEqual(day.stops[1].trip, { minutes: 60, legs: [], unknown: true });
  assert.equal(day.stops[1].arrive, 685);
  assert.match(planText(day, { date }), /Travel time unknown/);
});

test('among nearly equal orders the sun decides, but not beyond the slack', () => {
  const homes = [home('a', 0), home('b', 4)];
  // Each home has sun only in the slot the other order would give it.
  const sunny = (h) => (h.id === 'b' ? [[590, 630]] : [[630, 670]]);
  const day = plan(homes, { sunny });
  assert.deepEqual(ids(day), ['b', 'a']);
  assert.deepEqual(day.stops.map((s) => [s.sun, s.sunAt]), [['in', [590, 630]], ['in', [630, 670]]]);

  const line = [home('a', 0), home('b', 30), home('c', 60)];
  const late = plan(line, { sunny: (h) => (h.id === 'c' ? [[600, 640]] : []) });
  assert.equal(late.stops[0].home.id, 'c'); // Backwards is just as short.
  const middle = plan(line, { sunny: (h) => (h.id === 'b' ? [[600, 640]] : []) });
  assert.equal(middle.travelMinutes, 60); // Starting in the middle would cost 90.
  assert.deepEqual([middle.stops[1].sun, middle.stops[1].sunAt], ['out', [600, 640]]);
  assert.equal(middle.stops[0].sunAt, null);
});

const shortest = (homes) => {
  let best = Infinity;
  const walk = (at, left, sum) => {
    if (sum >= best) return;
    if (!left.length) best = sum;
    for (const h of left) walk(h, left.filter((x) => x !== h), sum + (at ? Math.hypot(at.lat - h.lat, at.lon - h.lon) : 0));
  };
  walk(null, homes, 0);
  return best;
};
const flat = (a, b) => ({ minutes: Math.hypot(a.lat - b.lat, a.lon - b.lon), legs: [] });
const scatter = (n, seed) => {
  const next = random(seed);
  return Array.from({ length: n }, (_, i) => ({ id: `h${i}`, lat: next() * 40, lon: next() * 40 }));
};

test('exact up to eight homes, close to it above, and quick', () => {
  for (let seed = 1; seed <= 5; seed += 1) {
    const eight = scatter(8, seed);
    near(planVisits(eight, { date, travel: flat }).travelMinutes, shortest(eight), 0.06);
    const ten = scatter(10, seed);
    assert.ok(planVisits(ten, { date, travel: flat }).travelMinutes <= shortest(ten) * 1.05 + 0.1);
  }
  const start = performance.now();
  const many = planVisits(scatter(20, 9), { date, travel: flat, sunny: () => [[600, 720]] });
  assert.equal(new Set(ids(many)).size, 20);
  assert.ok(performance.now() - start < 1500);
});
function near(value, want, within) {
  assert.ok(Math.abs(value - want) <= within, `${value} != ${want}`);
}

test('sunnyTimes joins one-step gaps, drops short spells and follows the clocks', () => {
  const lit = new Uint8Array(STEPS);
  for (const i of [6, 7, 9, 10, 20, 30, 31]) lit[i] = 1; // Step 6 starts at 6:00.
  // 6:00-6:50 with its gap joined; 8:20 alone is too short; 10:00-10:20 just counts.
  assert.deepEqual(sunnyTimes(lit, 2026, 11, 21), [[360, 410], [600, 620]]);
  const table = new Uint8Array(sunTable().days.length * STEPS);
  table.fill(1, 2 * STEPS + 30, 2 * STEPS + 36); // Mid March, on daylight time: 10:00 to 11:00.
  assert.deepEqual(sunnyTimes(table, 2026, 2, 20), [[600, 660]]);
  assert.deepEqual(sunnyTimes(table, 2026, 2, 5), [[540, 600]]); // Three days before the clocks go forward.
});

test('clock', () => {
  assert.deepEqual([0, 605, 720, 1005].map(clock), ['12:00 am', '10:05 am', '12:00 pm', '4:45 pm']);
});

const ride = { kind: 'ride', line: '1', from: 'Christopher St', to: '72 St', stops: 6, minutes: 8, wait: 2 };
const day = planVisits(
  [
    home('se:1', 0, { street: 'Perry St', unit: '4F', area_name: 'West Village', url: 'https://example.test/a?x=1,2' }),
    home('z:2', 12, { street: 'W 73rd St; rear, très long name '.repeat(3), price: 6100, lon: 0 }),
  ],
  { date, travel: () => ({ minutes: 12, legs: [{ kind: 'walk', minutes: 2 }, ride] }) },
);

test('the plan as a message', () => {
  const lines = planText(day, { date }).split('\n');
  assert.equal(lines[0], 'Saturday, December 26');
  assert.equal(lines[2], '10:00 am  Perry St 4F, West Village, $4,850');
  assert.equal(lines[3], '12 min: 1 train from Christopher St to 72 St');
  assert.match(lines[4], /^10:40 am {2}W 73rd St/);
});

test('the plan as a calendar file', () => {
  const ics = planICS(day, { date });
  assert.equal(ics, planICS(day, { date }));
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.doesNotMatch(ics.replaceAll('\r\n', ''), /[\r\n]/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  const whole = ics.replaceAll('\r\n ', '');
  assert.match(whole, /BEGIN:VTIMEZONE\r\nTZID:America\/New_York/);
  assert.match(whole, /DTSTART;TZID=America\/New_York:20261226T100000\r\nDTEND;TZID=America\/New_York:20261226T102500/);
  assert.match(whole, /DTSTAMP:20261226T000000Z/);
  assert.match(whole, /UID:2026-12-26-se-1@apartment-hunter/);
  assert.ok(whole.includes('SUMMARY:See Perry St 4F ($4\\,850)'));
  assert.ok(whole.includes('W 73rd St\\; rear\\, très long name'));
  assert.ok(whole.includes('DESCRIPTION:12 min: 1 train from Christopher St to 72 St\r\n'));
  assert.equal(whole.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(planICS(day, { date, stamp: Date.UTC(2026, 11, 22, 15, 30) }), /DTSTAMP:20261222T153000Z/);
});
