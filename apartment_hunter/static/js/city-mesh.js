// Turns the city model into the numbers a graphics card draws: walls, roofs, ground, parks and streets.

import { cityMeshUnit } from './geo.js';

const { unit, shift } = cityMeshUnit;
const store = (metres) => Math.max(0, Math.min(65_535, Math.round((metres + shift) / unit)));
const CHUNK_SPAN = 900; // Metres. Whole chunks are skipped when they are out of sight.
const CHUNK_WALLS = 30_000;

// Cuts a ring (anticlockwise, open) into triangles, one ear at a time. Writes corner numbers to `out`.
export function triangulate(x, y, from, to, out, at = 0) {
  const n = to - from;
  if (n < 3) return at;
  if (n === 3) {
    out[at] = from; out[at + 1] = from + 1; out[at + 2] = from + 2;
    return at + 3;
  }
  const next = new Int32Array(n);
  const prev = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    next[i] = (i + 1) % n;
    prev[i] = (i + n - 1) % n;
  }
  const turn = (a, b, c) => (x[from + b] - x[from + a]) * (y[from + c] - y[from + a])
    - (y[from + b] - y[from + a]) * (x[from + c] - x[from + a]);
  const same = (a, b) => x[from + a] === x[from + b] && y[from + a] === y[from + b];
  const isEar = (a, b, c) => {
    if (turn(a, b, c) <= 0) return false;
    for (let p = next[c]; p !== a; p = next[p]) {
      if (same(p, a) || same(p, b) || same(p, c)) continue;
      if (turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0) return false;
    }
    return true;
  };
  let left = n;
  let i = 0;
  let misses = 0;
  while (left > 3) {
    const a = prev[i];
    const c = next[i];
    const flat = turn(a, i, c) === 0;
    if (flat || misses > left || isEar(a, i, c)) {
      if (!flat) {
        out[at] = from + a; out[at + 1] = from + i; out[at + 2] = from + c;
        at += 3;
      }
      next[a] = c;
      prev[c] = a;
      left -= 1;
      misses = 0;
      i = next[c]; // Skipping one corner gives rounder triangles.
    } else {
      misses += 1;
      i = c;
    }
  }
  out[at] = from + prev[i]; out[at + 1] = from + i; out[at + 2] = from + next[i];
  return at + 3;
}

function flatMesh(rings) {
  const total = rings.reduce((n, ring) => n + ring.length / 2, 0);
  const points = new Uint16Array(total * 2);
  const x = new Float32Array(total);
  const y = new Float32Array(total);
  const index = new Uint32Array(total * 3);
  let corner = 0;
  let at = 0;
  for (const ring of rings) {
    const from = corner;
    for (let i = 0; i < ring.length; i += 2) {
      x[corner] = ring[i];
      y[corner] = ring[i + 1];
      points[corner * 2] = store(ring[i]);
      points[corner * 2 + 1] = store(ring[i + 1]);
      corner += 1;
    }
    at = triangulate(x, y, from, corner, index, at);
  }
  return { points, index: index.slice(0, at) };
}

export function cityMesh(city) {
  const corners = city.x.length;
  const walls = new Uint16Array(corners * 6); // x0 y0 x1 y1, base and top in decimetres.
  const roofs = new Uint16Array(corners * 4); // x y, top in decimetres, unused.
  const index = new Uint32Array(corners * 3);
  const roofFrom = new Uint32Array(city.count + 1); // Building -> its place in `index`; walls follow the corners.
  const wallFrom = new Uint32Array(city.count + 1);
  const chunks = [];
  let at = 0;
  let chunk = null;
  for (let b = 0; b < city.count; b += 1) {
    const [x0, y0, x1, y1] = city.box.subarray(b * 4, b * 4 + 4);
    const firstWall = city.firstCorner[city.firstSolid[b]];
    const lastWall = city.firstCorner[city.firstSolid[b + 1]];
    if (!chunk || lastWall - chunk.wall > CHUNK_WALLS || Math.max(chunk.maxX, x1) - Math.min(chunk.minX, x0) > CHUNK_SPAN
      || Math.max(chunk.maxY, y1) - Math.min(chunk.minY, y0) > CHUNK_SPAN) {
      chunk = { minX: x0, minY: y0, maxX: x1, maxY: y1, top: 0, wall: firstWall, walls: 0, index: at, indices: 0 };
      chunks.push(chunk);
    }
    chunk.minX = Math.min(chunk.minX, x0);
    chunk.minY = Math.min(chunk.minY, y0);
    chunk.maxX = Math.max(chunk.maxX, x1);
    chunk.maxY = Math.max(chunk.maxY, y1);
    chunk.top = Math.max(chunk.top, city.height[b]);
    roofFrom[b] = at;
    wallFrom[b] = firstWall;
    for (let s = city.firstSolid[b]; s < city.firstSolid[b + 1]; s += 1) {
      const from = city.firstCorner[s];
      const to = city.firstCorner[s + 1];
      const base = Math.round(city.base[s] * 10);
      const top = Math.round(city.top[s] * 10);
      for (let i = from; i < to; i += 1) {
        const j = i + 1 < to ? i + 1 : from;
        const x = store(city.x[i]);
        const y = store(city.y[i]);
        walls.set([x, y, store(city.x[j]), store(city.y[j]), base, top], i * 6);
        roofs[i * 4] = x;
        roofs[i * 4 + 1] = y;
        roofs[i * 4 + 2] = top;
      }
      at = triangulate(city.x, city.y, from, to, index, at);
    }
    chunk.walls = lastWall - chunk.wall;
    chunk.indices = at - chunk.index;
  }
  roofFrom[city.count] = at;
  wallFrom[city.count] = corners;
  return {
    walls, roofs, index: index.slice(0, at), roofFrom, wallFrom, chunks,
    land: flatMesh(city.land), parks: flatMesh(city.parks.map((park) => park.ring)), streets: streetMesh(city),
  };
}

// Streets as short straight pieces; the card gives them their width.
function streetMesh(city) {
  let pieces = 0;
  for (const { points } of city.streets) pieces += points.length / 2 - 1;
  const out = new Uint16Array(pieces * 4);
  let at = 0;
  for (const { points } of city.streets) {
    for (let i = 0; i + 3 < points.length; i += 2) {
      out[at] = store(points[i]);
      out[at + 1] = store(points[i + 1]);
      out[at + 2] = store(points[i + 2]);
      out[at + 3] = store(points[i + 3]);
      at += 4;
    }
  }
  return out;
}

export function buffersOf(mesh) {
  return [mesh.walls, mesh.roofs, mesh.index, mesh.roofFrom, mesh.wallFrom, mesh.streets,
    mesh.land.points, mesh.land.index, mesh.parks.points, mesh.parks.index].map((array) => array.buffer);
}
