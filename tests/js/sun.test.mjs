// Offline: the sun against almanac figures, then shadows on made-up blocks that can be worked out by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { City } from '../../apartment_hunter/static/js/city-data.js';
import { toLatLon } from '../../apartment_hunter/static/js/geo.js';
import {
  clockTime, homeLight, horizonFrom, hoursOf, levelsOf, litAt, litTable, sidesInText, sunPosition, utcOffset, STEPS,
} from '../../apartment_hunter/static/js/sun.js';

const near = (value, want, within, what = '') => assert.ok(Math.abs(value - want) <= within, `${what} ${value} != ${want}`);

// The day's sun, minute by minute: noon height, and when its upper edge crosses the horizon (almanac sunrise).
function dayOf(year, month, day) {
  const at = (m) => sunPosition(clockTime(year, month, day, m)).height;
  const minutes = Array.from({ length: 1440 }, (_, m) => m);
  const up = minutes.filter((m) => at(m) > -0.833);
  return { noon: Math.max(...minutes.map(at)), rise: up[0], set: up[up.length - 1] };
}

test('noon height, sunrise and sunset match the almanac for New York', () => {
  // [date, noon height = 90 - latitude + declination, sunrise, sunset on a New York clock]
  const almanac = [
    [[2026, 5, 21], 72.70, [5, 25], [20, 31]],
    [[2026, 11, 21], 25.82, [7, 17], [16, 32]],
    [[2026, 2, 20], 49.30, [6, 59], [19, 9]],
  ];
  for (const [date, noon, rise, set] of almanac) {
    const found = dayOf(...date);
    near(found.noon, noon, 0.3, `${date} noon`);
    near(found.rise, rise[0] * 60 + rise[1], 5, `${date} rise`);
    near(found.set, set[0] * 60 + set[1], 5, `${date} set`);
  }
});

test('daylight time starts on the second Sunday of March and ends on the first of November', () => {
  for (const [year, march, november] of [[2025, 9, 2], [2026, 8, 1], [2027, 14, 7], [2028, 12, 5]]) {
    assert.equal(utcOffset(year, 2, march - 1), 300);
    assert.equal(utcOffset(year, 2, march), 240);
    assert.equal(utcOffset(year, 10, november - 1), 240);
    assert.equal(utcOffset(year, 10, november), 300);
  }
});

// Writes a city pack as build_city.py does, so decoding is tested along the way. Metres in.
function varints(numbers) {
  const out = [];
  for (const n of numbers) {
    let v = n >= 0 ? n * 2 : -n * 2 - 1;
    while (v > 127) {
      out.push((v & 127) | 128);
      v >>>= 7;
    }
    out.push(v);
  }
  return out;
}
const planes = (numbers) => [...numbers.map((n) => n & 255), ...numbers.map((n) => n >> 8)];

export function packCity(buildings) {
  const unit = 0.5;
  const shift = 16_000;
  const shape = [];
  let last = [0, 0];
  for (const { ring } of buildings) {
    let [x, y] = last;
    const stored = ring.map(([px, py]) => [Math.round((px + shift) / unit), Math.round((py + shift) / unit)]);
    for (const [px, py] of stored) {
      shape.push(px - x, py - y);
      [x, y] = [px, py];
    }
    [last] = stored;
  }
  const empty = varints([0]);
  const sections = {
    year: planes(buildings.map((b) => b.year ?? 0)),
    floors: buildings.map((b) => b.floors ?? 0),
    ground: buildings.map(() => 0),
    solids: buildings.map(() => 1),
    corners: buildings.map((b) => b.ring.length),
    tops: planes(buildings.map((b) => Math.round(b.height * 10))),
    bases: planes(buildings.map(() => 0)),
    shape: varints(shape),
    land: empty,
    parks: empty,
    streets: empty,
  };
  const header = {
    version: 1, unit, shift, buildings: buildings.length, solids: buildings.length,
    corners: buildings.reduce((n, b) => n + b.ring.length, 0), parks: [], streets: [], sections: {},
  };
  const body = [];
  for (const [name, data] of Object.entries(sections)) {
    header.sections[name] = [body.length, data.length];
    body.push(...data);
  }
  const text = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + text.length + body.length);
  new DataView(out.buffer).setUint32(0, text.length, true);
  out.set(text, 4);
  out.set(body, 4 + text.length);
  return out.buffer;
}

// Anticlockwise from the south-west corner.
const box = (x0, y0, x1, y1, height, extra = {}) => ({ ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], height, ...extra });

const house = box(-5, -5, 5, 5, 6.4, { floors: 2, year: 1900 });
// Long walls 45 m from the house's windows.
const south = (height) => box(-700, -70, 700, -51, height);
const north = (height) => box(-700, 51, 700, 70, height);
const east = (height) => box(51, -700, 70, 700, height);
const EYE = 1.6; // First floor window.

const cityOf = (...others) => new City(packCity([house, ...others]));
const horizonAt = (city, x, y, facing) => horizonFrom(city, x, y, EYE, facing);
const hours = (city, x, y, facing) => hoursOf(litTable(horizonAt(city, x, y, facing), facing));
const southWall = (city) => hours(city, 0, -6, 180);

test('the pack decodes to the buildings written into it', () => {
  const city = cityOf(south(46.6));
  assert.equal(city.count, 2);
  assert.deepEqual([...city.ring(0)], [-5, -5, 5, -5, 5, 5, -5, 5]);
  near(city.height[1], 46.6, 0.01);
  assert.equal(city.year[0], 1900);
  assert.equal(city.storeys(0), 2);
  assert.equal(city.buildingAt(0, 0), 0);
  assert.equal(city.buildingAt(0, -60), 1);
  assert.equal(city.buildingAt(0, 30, 20), -1);
});

// At the equinox the sun's height seen across an east-west wall is 90 - latitude = 49.3 degrees all day long, so a
// long wall to the south either hides the whole day or none of it.
test('a long wall to the south hides the equinox sun only above 49 degrees', () => {
  const equinox = (rise) => {
    const horizon = horizonAt(cityOf(south(EYE + rise)), 0, -6, 180);
    return [9, 10, 12, 14, 15].map((hour) => {
      const sun = sunPosition(clockTime(2026, 2, 20, hour * 60));
      return litAt(horizon, 180, sun.azimuth, sun.height);
    });
  };
  assert.deepEqual(equinox(45), [true, true, true, true, true]); // 45 degrees.
  assert.deepEqual(equinox(63), [false, false, false, false, false]); // 54 degrees.
});

test('a tower to the south takes the winter sun and leaves the summer noon', () => {
  const open = southWall(cityOf());
  const shaded = southWall(cityOf(south(EYE + 45))); // 45 degrees: over the 26 degree winter noon sun.
  assert.ok(open.winter > 8, `${open.winter}`);
  assert.equal(shaded.winter, 0);
  assert.equal(shaded.summer, open.summer);
});

test('a tower to the north leaves the south side alone', () => {
  assert.deepEqual(southWall(cityOf(north(100))), southWall(cityOf()));
});

test('a tower to the east takes the morning from an east window and nothing from a west one', () => {
  const city = cityOf(east(EYE + 45));
  const open = cityOf();
  assert.ok(hours(city, 6, 0, 90).year < hours(open, 6, 0, 90).year - 2);
  assert.deepEqual(hours(city, -6, 0, 270), hours(open, -6, 0, 270));
});

test('a wall facing north gets no winter sun, straight north or on the Manhattan grid', () => {
  for (const facing of [0, 29, 331]) assert.equal(hours(cityOf(), 0, 6, facing).winter, 0, `${facing}`);
  assert.ok(hours(cityOf(), 0, 6, 0).summer > 0);
});

test('a higher floor gets at least the sun of a lower one, at every time of year', () => {
  const city = new City(packCity([box(-5, -5, 5, 5, 64, { floors: 20 }), south(40), east(25)]));
  let before = null;
  for (let floor = 1; floor <= 20; floor += 1) {
    const [{ z }] = levelsOf(city, 0, { floor });
    const lit = litTable(horizonFrom(city, 0, -6, z, 180), 180);
    if (before) assert.ok(lit.every((v, i) => v >= before[i]), `floor ${floor}`);
    before = lit;
  }
  assert.equal(before.length, 14 * STEPS);
});

test('an unknown side gives a range that holds every side', () => {
  const city = cityOf(south(30), east(20));
  const [lat, lon] = toLatLon(0, 0);
  const light = homeLight(city, { lat, lon, floor: 1 });
  assert.equal(light.levels[0].sides.length, 4);
  assert.equal(light.sides, null);
  assert.equal(light.exact, false);
  for (const side of light.levels[0].sides) {
    assert.ok(side.hours.year >= light.low && side.hours.year <= light.high, side.side);
    const one = homeLight(city, { lat, lon, floor: 1 }, { side: side.side });
    assert.equal(one.expected, side.hours.year);
    assert.equal(one.sideFrom, 'you');
  }
  assert.ok(light.expected > light.low && light.expected < light.high);
});

test('a two-storey house with the floor unknown is measured on both floors', () => {
  assert.deepEqual(levelsOf(cityOf(), 0, {}).map((l) => l.floor), [1, 2]);
});

const sentences = [
  ['South-facing windows.', 'S'],
  ['Enjoy southern exposure all day.', 'S'],
  ['Exposures to the north and south; north and south exposures.', 'NS'],
  ['A south-west facing living room.', 'SW'],
  ['Northeastern exposure.', 'NE'],
  ['The kitchen faces north.', 'N'],
  ['Bright western light.', 'W'],
  ['Two blocks north of Houston.', null],
  ['A walk-up on South Street.', null],
  ['Prime West Village, steps from the East River with great light.', null],
  ['Moments from Central Park West, sun-filled.', null],
];
test('sides named by a listing', () => {
  for (const [text, want] of sentences) assert.equal(sidesInText(text), want, text);
});

const missed = [
  ['A sun-drenched corner facing south and east.', 'ES'], // Gives S: "facing south" matches before "and east".
  ['South, east, and west exposures.', 'ESW'], // Gives W.
  ['The home faces South Street.', null], // Gives S.
  ['A lobby facing East 72nd Street.', null], // Gives E.
];
for (const [text, want] of missed) {
  test(`sides: ${text}`, () => assert.equal(sidesInText(text), want));
}
