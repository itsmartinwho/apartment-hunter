// Direct sun through a home's windows, worked out from the buildings around it. No network, no guessing:
// a side or a floor the listing does not state gives a range, not a number.

import { clamp, hasPoint, isNum, toXY } from './geo.js';

const RAD = Math.PI / 180;
export const NEW_YORK = { lat: 40.74, lon: -73.97 };

// Clock time -------------------------------------------------------------------------------------------------------

const nthSunday = (year, month, n) => {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + 7 * (n - 1);
};

// Minutes New York is behind UTC on a date: daylight time runs from the second Sunday of March to the first of November.
export function utcOffset(year, month, day) {
  const stamp = month * 100 + day;
  const summer = stamp >= 200 + nthSunday(year, 2, 2) && stamp < 1000 + nthSunday(year, 10, 1);
  return summer ? 240 : 300;
}

// month is 0 to 11; minutes run from midnight on a New York clock.
export function clockTime(year, month, day, minutes) {
  return Date.UTC(year, month, day, 0, minutes + utcOffset(year, month, day));
}

// Sun --------------------------------------------------------------------------------------------------------------

// Where the sun stands: azimuth clockwise from north and height above the horizon, in degrees (NOAA's formulas).
export function sunPosition(time, { lat, lon } = NEW_YORK) {
  const century = (time / 86_400_000 + 2_440_587.5 - 2_451_545) / 36_525;
  const meanLongitude = (280.46646 + century * (36_000.76983 + century * 0.0003032)) % 360;
  const anomaly = 357.52911 + century * (35_999.05029 - 0.0001537 * century);
  const centre = Math.sin(anomaly * RAD) * (1.914602 - century * (0.004817 + 0.000014 * century))
    + Math.sin(2 * anomaly * RAD) * (0.019993 - 0.000101 * century) + Math.sin(3 * anomaly * RAD) * 0.000289;
  const node = (125.04 - 1934.136 * century) * RAD;
  const longitude = meanLongitude + centre - 0.00569 - 0.00478 * Math.sin(node);
  const tilt = 23.439291 - century * 0.0130042 + 0.00256 * Math.cos(node);
  const declination = Math.asin(Math.sin(tilt * RAD) * Math.sin(longitude * RAD));
  const eccentricity = 0.016708634 - century * 0.000042037;
  const y = Math.tan((tilt / 2) * RAD) ** 2;
  const equation = 4 / RAD * (y * Math.sin(2 * meanLongitude * RAD) - 2 * eccentricity * Math.sin(anomaly * RAD)
    + 4 * eccentricity * y * Math.sin(anomaly * RAD) * Math.cos(2 * meanLongitude * RAD)
    - 0.5 * y * y * Math.sin(4 * meanLongitude * RAD) - 1.25 * eccentricity ** 2 * Math.sin(2 * anomaly * RAD));
  const minutes = (time / 60_000) % 1440;
  const hourAngle = ((minutes + equation + 4 * lon) / 4 - 180) * RAD;
  const sinHeight = Math.sin(lat * RAD) * Math.sin(declination)
    + Math.cos(lat * RAD) * Math.cos(declination) * Math.cos(hourAngle);
  const azimuth = Math.atan2(Math.sin(hourAngle),
    Math.cos(hourAngle) * Math.sin(lat * RAD) - Math.tan(declination) * Math.cos(lat * RAD));
  return { azimuth: (azimuth / RAD + 540) % 360, height: Math.asin(sinHeight) / RAD };
}

export const DAY_FROM = 5 * 60; // The sun chart runs from 5:00 to 21:00 in steps of 10 minutes.
export const DAY_TO = 21 * 60;
export const STEP = 10;
export const STEPS = (DAY_TO - DAY_FROM) / STEP;
const LOWEST_SUN = 3; // Degrees. Lower sun is behind haze, trees and the far bank.

// The sun over the middle of each month, plus the shortest and the longest day. One table serves every home.
let table = null;
export function sunTable(year = new Date().getFullYear()) {
  if (table && table.year === year) return table;
  const days = [...Array.from({ length: 12 }, (_, month) => [month, 15]), [11, 21], [5, 21]];
  const azimuth = new Float32Array(days.length * STEPS);
  const height = new Float32Array(days.length * STEPS);
  days.forEach(([month, day], d) => {
    for (let i = 0; i < STEPS; i += 1) {
      const sun = sunPosition(clockTime(year, month, day, DAY_FROM + (i + 0.5) * STEP));
      azimuth[d * STEPS + i] = sun.azimuth;
      height[d * STEPS + i] = sun.height;
    }
  });
  table = { year, days, azimuth, height };
  return table;
}

// Horizon ----------------------------------------------------------------------------------------------------------

const FIRST = 50; // Degrees. The sun never rises or sets outside this arc in New York.
const LAST = 310;
const TURN = 2;
export const HORIZON = { first: FIRST, last: LAST, turn: TURN, size: (LAST - FIRST) / TURN + 1 };
const FAR = 1500; // Metres. Beyond this even a tall tower is only a sliver.
const LOW = Math.tan(LOWEST_SUN * RAD);

// How high the roofs rise in every direction, seen from a point `z` metres above the sea.
// Returns tangents of the angle, one for each step of the arc.
export function horizonFrom(city, x, y, z, facing) {
  const out = new Float32Array(HORIZON.size);
  const [column, row] = city.tileOf(x, y);
  const size = 200;
  const reach = Math.ceil(FAR / size);
  for (let r = Math.max(0, row - reach); r <= Math.min(city.rows - 1, row + reach); r += 1) {
    for (let c = Math.max(0, column - reach); c <= Math.min(city.columns - 1, column + reach); c += 1) {
      const t = r * city.columns + c;
      const rise = city.tileTop[t] - z;
      if (rise <= 0) continue;
      const gap = Math.hypot(Math.max(0, Math.abs(c - column) - 1), Math.max(0, Math.abs(r - row) - 1)) * size;
      if (gap > 0 && rise < gap * LOW) continue;
      for (const b of city.tiles[t]) raise(city, b, x, y, z, facing, out);
    }
  }
  return out;
}

function raise(city, b, x, y, z, facing, out) {
  const rise = city.ground[b] + city.height[b] - z;
  if (rise <= 0) return;
  const k = b * 4;
  const dx = Math.max(city.box[k] - x, x - city.box[k + 2], 0);
  const dy = Math.max(city.box[k + 1] - y, y - city.box[k + 3], 0);
  const nearest = Math.hypot(dx, dy);
  if (rise < nearest * LOW) return;
  if (nearest > 40) { // Behind the wall: a window cannot see it.
    const mx = (city.box[k] + city.box[k + 2]) / 2 - x;
    const my = (city.box[k + 1] + city.box[k + 3]) / 2 - y;
    const reach = (city.box[k + 2] - city.box[k] + city.box[k + 3] - city.box[k + 1]) / 2;
    if (mx * Math.sin(facing * RAD) + my * Math.cos(facing * RAD) < -reach) return;
  }
  for (let s = city.firstSolid[b]; s < city.firstSolid[b + 1]; s += 1) {
    const height = city.ground[b] + city.top[s] - z;
    if (height <= 0) continue;
    const from = city.firstCorner[s];
    const to = city.firstCorner[s + 1];
    for (let i = from, j = to - 1; i < to; j = i, i += 1) {
      wall(city.x[j] - x, city.y[j] - y, city.x[i] - x, city.y[i] - y, height, out);
    }
  }
}

// One wall from (ax, ay) to (bx, by), seen from the origin, lifts the horizon over the arc it covers.
function wall(ax, ay, bx, by, height, out) {
  const cross = ax * by - ay * bx;
  if (Math.abs(cross) < 1e-6) return;
  let one = Math.atan2(ax, ay) / RAD;
  let two = Math.atan2(bx, by) / RAD;
  if (one < 0) one += 360;
  if (two < 0) two += 360;
  if (one > two) [one, two] = [two, one];
  if (two - one > 180) { // The wall crosses north, outside the sun's arc: take both ends.
    lift(two, 360, ax, ay, bx, by, cross, height, out);
    lift(0, one, ax, ay, bx, by, cross, height, out);
  } else {
    lift(one, two, ax, ay, bx, by, cross, height, out);
  }
}

function lift(from, to, ax, ay, bx, by, cross, height, out) {
  let first = Math.ceil((from - FIRST) / TURN);
  let last = Math.floor((to - FIRST) / TURN);
  if (first > last) { // Thinner than a step: count it on the nearest one.
    first = Math.round(((from + to) / 2 - FIRST) / TURN);
    last = first;
  }
  for (let i = Math.max(0, first); i <= Math.min(HORIZON.size - 1, last); i += 1) {
    const angle = (FIRST + i * TURN) * RAD;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const along = sin * (by - ay) - cos * (bx - ax);
    const distance = Math.abs(along) > 1e-6 ? Math.abs(cross / along) : Math.min(Math.hypot(ax, ay), Math.hypot(bx, by));
    const tangent = height / Math.max(distance, 0.5);
    if (tangent > out[i]) out[i] = tangent;
  }
}

// Sun on one wall --------------------------------------------------------------------------------------------------

const GRAZING = 0.05; // Sun almost along the wall does not get in.

export function litAt(horizon, facing, azimuth, height) {
  if (height < LOWEST_SUN) return false;
  if (Math.cos((azimuth - facing) * RAD) * Math.cos(height * RAD) < GRAZING) return false;
  const at = (azimuth - FIRST) / TURN;
  if (at < 0 || at > HORIZON.size - 1) return true;
  const i = Math.min(HORIZON.size - 2, Math.floor(at));
  const roof = horizon[i] + (horizon[i + 1] - horizon[i]) * (at - i);
  return Math.tan(height * RAD) > roof;
}

// One bit per 10 minutes for the 12 months, the shortest and the longest day.
export function litTable(horizon, facing, sun = sunTable()) {
  const out = new Uint8Array(sun.days.length * STEPS);
  for (let i = 0; i < out.length; i += 1) out[i] = litAt(horizon, facing, sun.azimuth[i], sun.height[i]) ? 1 : 0;
  return out;
}

export function hoursOf(lit) {
  const day = (d) => {
    let n = 0;
    for (let i = d * STEPS; i < (d + 1) * STEPS; i += 1) n += lit[i];
    return (n * STEP) / 60;
  };
  const months = Array.from({ length: 12 }, (_, m) => day(m));
  return { year: months.reduce((a, b) => a + b, 0) / 12, winter: day(12), summer: day(13), months };
}

const either = (tables) => tables[0].map((_, i) => (tables.some((t) => t[i]) ? 1 : 0));

// Sides of a building ----------------------------------------------------------------------------------------------

export const SIDES = ['N', 'E', 'S', 'W'];
export const SIDE_NAMES = { N: 'north', E: 'east', S: 'south', W: 'west' };
// Manhattan's streets lean 29 degrees, so its "south" side faces 209. Quarters keep the names people use.
export const sideOf = (azimuth) => SIDES[Math.floor((((azimuth + 45) % 360) + 360) % 360 / 90)];

const SHORT_WALL = 2.5;
const OPEN = 3; // Metres. A wall closer than this to the next building has no windows worth counting.

// The outside walls at a height: for each side, its longest open wall, and the length of all its open walls.
export function openSides(city, b, z) {
  const sides = {};
  const ground = city.ground[b];
  for (let s = city.firstSolid[b]; s < city.firstSolid[b + 1]; s += 1) {
    if (city.top[s] <= z || (city.base[s] > z && city.base[s] > 4)) continue;
    const from = city.firstCorner[s];
    const to = city.firstCorner[s + 1];
    for (let j = from; j < to; j += 1) {
      const i = j + 1 < to ? j + 1 : from;
      const dx = city.x[i] - city.x[j];
      const dy = city.y[i] - city.y[j];
      const length = Math.hypot(dx, dy);
      if (length < SHORT_WALL) continue;
      const nx = dy / length; // Outward: rings run anticlockwise.
      const ny = -dx / length;
      const x = (city.x[i] + city.x[j]) / 2;
      const y = (city.y[i] + city.y[j]) / 2;
      if (city.roofAt(x + nx * OPEN, y + ny * OPEN) > ground + z) continue;
      const azimuth = ((Math.atan2(nx, ny) / RAD) + 360) % 360;
      const side = sideOf(azimuth);
      const seen = sides[side] || (sides[side] = { side, length: 0, longest: 0 });
      seen.length += length;
      if (length > seen.longest) Object.assign(seen, { longest: length, azimuth, x: x + nx, y: y + ny });
    }
  }
  return SIDES.filter((side) => sides[side]).map((side) => sides[side]);
}

// A home -----------------------------------------------------------------------------------------------------------

const SIDE = '(?:north|south|east|west)(?:ern|erly)?';
const SIDE_LIST = `${SIDE}(?:(?:[\\s,&/-]|\\band\\b)*${SIDE})*`;
const FACING = [
  new RegExp(`\\b(${SIDE_LIST})[\\s-]*(?:facing|exposures?|light|sun|sunlight|windows?)\\b`, 'gi'),
  new RegExp(`\\bfac(?:e|es|ing)\\s+(?:due\\s+|both\\s+|to\\s+the\\s+)?(${SIDE_LIST})\\b`, 'gi'),
  new RegExp(`\\bexposures?(?:\\s*:|\\s+to\\s+the|\\s+to)?\\s+(${SIDE_LIST})\\b`, 'gi'),
];

// Sides the listing's own words name, such as "south and west exposures". Null when it says nothing.
export function sidesInText(text) {
  const words = String(text || '');
  const found = new Set();
  for (const pattern of FACING) {
    for (const match of words.matchAll(pattern)) {
      if (/^\s+(?:[A-Z][a-z]|\d)/.test(words.slice(match.index + match[0].length))) continue; // "facing East 72nd Street"
      for (const [word] of match[1].matchAll(/north|south|east|west/gi)) found.add(word[0].toUpperCase());
    }
  }
  return found.size && found.size < 4 ? SIDES.filter((s) => found.has(s)).join('') : null;
}

const WINDOW = 0.5; // A window's middle, as a share of its storey.

// The heights to measure from: one when the floor is known and fits the building, else low, middle and high.
export function levelsOf(city, b, home) {
  const storeys = city.storeys(b);
  const step = clamp(city.height[b] / storeys, 2.7, 4.6);
  const at = (floor) => ({ floor, z: Math.min(floor < 1 ? 1.5 : (floor - 1 + WINDOW) * step, Math.max(1.5, city.height[b] - 1.2)) });
  if (home.is_penthouse) return [at(storeys)];
  // A unit number can hide the floor ("1119" in a six-storey house), so it has to fit.
  if (isNum(home.floor) && home.floor <= Math.max(storeys + 2, storeys * 1.25)) return [at(home.floor)];
  const levels = storeys <= 2 ? [1, storeys] : [2, Math.max(1, Math.round((storeys + 1) / 2)), storeys];
  return [...new Set(levels)].map(at);
}

// Everything the page says about a home's sun. `known` = {side: 'S' or 'SW', level: 0..2} from the renter, if any.
export function homeLight(city, home, known = {}) {
  if (!hasPoint(home)) return null;
  const [px, py] = toXY(home.lat, home.lon);
  const b = city.buildingAt(px, py);
  if (b < 0) return null;
  const all = levelsOf(city, b, home);
  const levels = all.map((level) => ({ ...level, sides: measure(city, b, level.z) }));
  const light = {
    building: b, storeys: city.storeys(b), year: city.year[b] || null, height: city.height[b],
    levels, floorKnown: all.length === 1, words: (home.detail && home.detail.description) || '',
  };
  return settle(light, known, home);
}

function measure(city, b, z) {
  return openSides(city, b, z).map((wallSide) => {
    const horizon = horizonFrom(city, wallSide.x, wallSide.y, city.ground[b] + z, wallSide.azimuth);
    const lit = litTable(horizon, wallSide.azimuth);
    return { ...wallSide, horizon, lit, hours: hoursOf(lit) };
  });
}

// Turn the measured sides into the numbers to show and rank on, for what is known about side and floor.
export function settle(light, known = {}, home = {}) {
  const words = known.side ? null : sidesInText(home.detail && home.detail.description);
  const wanted = known.side || words;
  const chosen = isNum(known.level) && light.levels[known.level] ? [light.levels[known.level]] : light.levels;
  const has = (level) => (wanted ? level.sides.filter((s) => wanted.includes(s.side)) : []);
  const sided = Boolean(wanted) && chosen.every((level) => has(level).length > 0);
  const options = []; // Every home this could be: one per side, or the named sides together.
  for (const level of chosen) {
    if (sided) {
      options.push({ weight: 1, hours: hoursOf(either(has(level).map((s) => s.lit))) });
    } else {
      const total = level.sides.reduce((sum, s) => sum + s.length, 0);
      for (const s of level.sides) options.push({ weight: s.length / total, hours: s.hours });
    }
  }
  const total = options.reduce((sum, o) => sum + o.weight, 0);
  // No open wall at all is a gap in the map, not a home without windows: unknown, never zero.
  const mean = (key) => (total ? options.reduce((sum, o) => sum + o.weight * o.hours[key], 0) / total : null);
  const years = options.map((o) => o.hours.year);
  return {
    ...light,
    sides: sided ? wanted : null,
    sideFrom: sided ? (known.side ? 'you' : 'listing') : null,
    level: isNum(known.level) ? known.level : null,
    expected: mean('year'), winter: mean('winter'), summer: mean('summer'),
    low: years.length ? Math.min(...years) : null, high: years.length ? Math.max(...years) : null,
    exact: options.length === 1,
  };
}

// The lit table to draw for a level and side(s), or the share of sides that are lit when the side is open.
export function litShare(level, sides) {
  const picked = sides ? level.sides.filter((s) => sides.includes(s.side)) : level.sides;
  if (!picked.length) return null;
  if (sides) return Float32Array.from(either(picked.map((s) => s.lit)));
  const total = picked.reduce((sum, s) => sum + s.length, 0);
  const out = new Float32Array(picked[0].lit.length);
  for (const s of picked) for (let i = 0; i < out.length; i += 1) out[i] += (s.lit[i] * s.length) / total;
  return out;
}
