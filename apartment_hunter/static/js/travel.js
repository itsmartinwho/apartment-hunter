// Subway travel times from static/data/transit.json, worked out in the page: no server, no map service.
// Times are typical weekday daytime. The network keeps seconds; everything returned is in minutes.

import { metresForWalk, toXY, walkMinutes } from './geo.js';

const CHANGE_MIN = 3; // Walk between platforms inside one complex.
const FINAL_WALK_MIN = 25; // Longest walk from the last station to the place.
const HOME_WALK_MIN = 20; // Longest walk from home to the first station.
const WALK_ONLY_MIN = 45; // Beyond this nobody walks all the way.
const CELL = metresForWalk(HOME_WALK_MIN);

const NONE = 0;
const WALK = 1;
const CHANGE = 2;
const LINK = 3;

const round1 = (v) => Math.round(v * 10) / 10;
const cellKey = (cx, cy) => cx * 4096 + cy;

// Trains of one line that run between the same two stations are one choice: take whichever comes first.
// A slower one joins only while it shortens the expected trip (express and local under one letter).
function commonRide(options) {
  options.sort((a, b) => a.ride - b.ride);
  let rate = 0; // Trains per half-headway, so 1 / rate is the expected wait.
  let weighted = 0;
  let cost = Infinity;
  for (const o of options) {
    if (o.ride >= cost) break;
    rate += 1 / o.wait;
    weighted += o.ride / o.wait;
    cost = (1 + weighted) / rate;
  }
  return { wait: 1 / rate, ride: weighted / rate };
}

export function buildNetwork(transit) {
  const stations = transit.stations;
  const n = stations.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const grid = new Map();
  stations.forEach((s, i) => {
    [x[i], y[i]] = toXY(s.lat, s.lon);
    const key = cellKey(Math.floor(x[i] / CELL), Math.floor(y[i] / CELL));
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  });

  // Every station-to-station ride without changing, per line.
  const lines = new Map();
  for (const pattern of transit.patterns) {
    if (!lines.has(pattern.line)) lines.set(pattern.line, new Map());
    const pairs = lines.get(pattern.line);
    const { stops, secs } = pattern;
    const wait = Math.max(pattern.wait, 1) / 60;
    for (let a = 0; a < stops.length - 1; a += 1) {
      let ride = 0;
      for (let b = a + 1; b < stops.length; b += 1) {
        ride += secs[b - 1] / 60;
        const key = stops[a] * n + stops[b];
        const option = { pattern, a, b, ride, wait };
        const found = pairs.get(key);
        if (found) found.push(option);
        else pairs.set(key, [option]);
      }
    }
  }
  const into = Array.from({ length: n }, () => []);
  for (const [line, pairs] of lines) {
    for (const [key, options] of pairs) {
      const from = Math.floor(key / n);
      const to = key % n;
      const { wait, ride } = options.length === 1 ? options[0] : commonRide(options);
      const { pattern, a, b } = options[0]; // The fastest, for the stops passed on the way.
      into[to].push({ from, to, line, pattern, a, b, wait, ride, cost: wait + ride });
    }
  }

  const links = Array.from({ length: n }, () => []); // Walking links, listed under where they arrive.
  for (const [from, to, secs] of transit.changes) links[to].push({ from, minutes: secs / 60 });

  const tracks = new Map();
  for (const t of transit.tracks) {
    if (!tracks.has(t.line)) tracks.set(t.line, []);
    tracks.get(t.line).push(t.points);
  }
  return { stations, n, x, y, grid, into, links, tracks };
}

// One search backwards from the place. For each station: board = minutes from its platform entrance (waiting
// for a train first), after = minutes once you have just stepped off a train there.
export function reach(network, place) {
  const { n, x, y, into, links } = network;
  const [px, py] = toXY(place.lat, place.lon);
  const board = new Float64Array(n).fill(Infinity);
  const after = new Float64Array(n).fill(Infinity);
  const via = new Array(n).fill(null); // The ride that achieves board.
  const then = new Uint8Array(n).fill(NONE); // What achieves after: WALK, CHANGE or LINK.
  const linkTo = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const minutes = walkMinutes(Math.hypot(x[i] - px, y[i] - py));
    if (minutes <= FINAL_WALK_MIN) {
      after[i] = minutes;
      then[i] = WALK;
    }
  }
  // Dijkstra with a plain scan: a few hundred stations do not need a heap.
  for (;;) {
    let j = -1;
    let least = Infinity;
    for (let i = 0; i < n; i += 1) {
      if (!done[i] && after[i] < least) {
        least = after[i];
        j = i;
      }
    }
    if (j < 0) break;
    done[j] = 1;
    for (const edge of into[j]) {
      const i = edge.from;
      const minutes = least + edge.cost;
      if (minutes >= board[i]) continue;
      board[i] = minutes;
      via[i] = edge;
      if (minutes + CHANGE_MIN < after[i]) {
        after[i] = minutes + CHANGE_MIN;
        then[i] = CHANGE;
      }
      for (const link of links[i]) {
        const k = link.from;
        if (minutes + link.minutes < after[k]) {
          after[k] = minutes + link.minutes;
          then[k] = LINK;
          linkTo[k] = i;
        }
      }
    }
  }
  return { place: { lat: place.lat, lon: place.lon }, x: px, y: py, board, after, via, then, linkTo };
}

// The best way out of a home: {minutes, station, walk}, station -1 for walking all the way; null if neither.
function start(network, reached, home) {
  const { x, y, grid } = network;
  const [hx, hy] = toXY(home.lat, home.lon);
  let best = Infinity;
  let station = -1;
  let walk = 0;
  const direct = walkMinutes(Math.hypot(hx - reached.x, hy - reached.y));
  if (direct < WALK_ONLY_MIN) {
    best = direct;
    walk = direct;
  }
  const cx = Math.floor(hx / CELL);
  const cy = Math.floor(hy / CELL);
  for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
    for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
      for (const i of grid.get(cellKey(gx, gy)) ?? []) {
        const dx = x[i] - hx;
        const dy = y[i] - hy;
        if (dx * dx + dy * dy > CELL * CELL) continue;
        const toStation = walkMinutes(Math.sqrt(dx * dx + dy * dy));
        const total = toStation + reached.board[i];
        if (total < best) {
          best = total;
          station = i;
          walk = toStation;
        }
      }
    }
  }
  return best === Infinity ? null : { minutes: best, station, walk };
}

export function tripMinutes(network, reached, home) {
  const found = start(network, reached, home);
  return found ? round1(found.minutes) : null;
}

// The chain of rides and walks after the first station, unrounded.
function* steps(network, reached, station) {
  let s = station;
  for (;;) {
    const edge = reached.via[s];
    yield { kind: 'ride', edge };
    const j = edge.to;
    if (reached.then[j] === WALK) {
      yield { kind: 'walk', from: j, to: null, minutes: reached.after[j] };
      return;
    }
    if (reached.then[j] === CHANGE) {
      yield { kind: 'walk', from: j, to: j, minutes: CHANGE_MIN };
      s = j;
    } else {
      const k = reached.linkTo[j];
      yield { kind: 'walk', from: j, to: k, minutes: reached.after[j] - reached.board[k] };
      s = k;
    }
  }
}

// Legs add up to minutes: walks, plus each ride's wait and time aboard.
export function trip(network, reached, home) {
  const found = start(network, reached, home);
  if (!found) return null;
  const { minutes, station, walk } = found;
  if (station < 0) return { minutes: round1(minutes), walkOnly: true, legs: [{ kind: 'walk', minutes: round1(walk) }] };
  const name = (i) => network.stations[i].name;
  const legs = [{ kind: 'walk', minutes: walk, to: name(station) }];
  for (const step of steps(network, reached, station)) {
    if (step.kind === 'walk') {
      const leg = { kind: 'walk', minutes: step.minutes, from: name(step.from) };
      if (step.to !== null) leg.to = name(step.to);
      legs.push(leg);
      continue;
    }
    const { line, from, to, a, b, ride, wait } = step.edge;
    const [previous, change] = legs.slice(-2);
    if (previous?.kind === 'ride' && previous.line === line) {
      legs.pop(); // Staying with one line reads as one ride; the change time stays inside it.
      previous.minutes += change.minutes + wait + ride;
      previous.stops += b - a;
      previous.to = name(to);
    } else {
      legs.push({ kind: 'ride', line, from: name(from), to: name(to), stops: b - a, minutes: ride, wait });
    }
  }
  for (const leg of legs) {
    leg.minutes = round1(leg.minutes);
    if (leg.kind === 'ride') leg.wait = round1(leg.wait);
  }
  return { minutes: round1(minutes), walkOnly: false, legs };
}

// The closest point of a [lat, lon] polyline to a station: {i, t, d, point}.
function project(points, station) {
  const [px, py] = toXY(station.lat, station.lon);
  let best = { d: Infinity };
  let [ax, ay] = toXY(...points[0]);
  for (let i = 0; i < points.length - 1; i += 1) {
    const [bx, by] = toXY(...points[i + 1]);
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len2 ? Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2)) : 0;
    const d = Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay));
    if (d < best.d) {
      const [p, q] = [points[i], points[i + 1]];
      best = { i, t, d, point: [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])] };
    }
    [ax, ay] = [bx, by];
  }
  return best;
}

const lengthOf = (points) =>
  points.slice(1).reduce((sum, p, i) => {
    const [ax, ay] = toXY(...points[i]);
    const [bx, by] = toXY(...p);
    return sum + Math.hypot(bx - ax, by - ay);
  }, 0);

// Track geometry between two neighbouring stops, or a straight line where no single piece holds both.
function hop(network, line, a, b) {
  const straight = [
    [a.lat, a.lon],
    [b.lat, b.lon],
  ];
  const limit = 1.6 * lengthOf(straight) + 300; // A much longer slice has gone the wrong way round.
  for (const points of network.tracks.get(line) ?? []) {
    const from = project(points, a);
    const to = project(points, b);
    if (from.d > 300 || to.d > 300) continue; // A complex sits at the middle of its platforms.
    const forward = from.i + from.t <= to.i + to.t;
    const [first, last] = forward ? [from, to] : [to, from];
    const slice = [first.point, ...points.slice(first.i + 1, last.i + 1), last.point];
    if (lengthOf(slice) <= limit) return forward ? slice : slice.reverse();
  }
  return straight;
}

export function tripPath(network, reached, home) {
  const found = start(network, reached, home);
  if (!found) return [];
  const at = (p) => [p.lat, p.lon];
  const walkTo = (a, b) => ({ line: null, points: [at(a), at(b)] });
  if (found.station < 0) return [walkTo(home, reached.place)];
  const { stations } = network;
  const segments = [walkTo(home, stations[found.station])];
  for (const step of steps(network, reached, found.station)) {
    if (step.kind === 'walk') {
      if (step.to === null) segments.push(walkTo(stations[step.from], reached.place));
      else if (step.to !== step.from) segments.push(walkTo(stations[step.from], stations[step.to]));
      continue;
    }
    const { line, pattern, a, b } = step.edge;
    const points = [];
    for (let i = a; i < b; i += 1) {
      const part = hop(network, line, stations[pattern.stops[i]], stations[pattern.stops[i + 1]]);
      points.push(...(points.length ? part.slice(1) : part));
    }
    segments.push({ line, points });
  }
  return segments;
}
