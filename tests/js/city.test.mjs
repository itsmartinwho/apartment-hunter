// The shipped model of the city against known places, and the meshes drawn from it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { City } from '../../apartment_hunter/static/js/city-data.js';
import { cityMesh, triangulate } from '../../apartment_hunter/static/js/city-mesh.js';
import { segmentDistance, toXY } from '../../apartment_hunter/static/js/geo.js';

const packed = gunzipSync(readFileSync(new URL('../../apartment_hunter/static/data/city.bin.gz', import.meta.url)));
const city = new City(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.length));

test('the Empire State Building stands where it should, as tall as it is', () => {
  const b = city.buildingAt(...toXY(40.74844, -73.98566));
  assert.ok(city.height[b] >= 380 && city.height[b] <= 450, `${city.height[b]}`);
  assert.equal(city.storeys(b), 102);
});

test('nothing is built in the middle of Central Park', () => {
  const [x, y] = toXY(40.7812, -73.9665);
  assert.equal(city.buildingAt(x, y, 30), -1);
  assert.equal(city.parkAt(x, y)?.name, 'Central Park');
});

test('Perry St runs through its place in the West Village', () => {
  const [x, y] = toXY(40.7354, -74.0035);
  let least = Infinity;
  for (const { name, points } of city.streets) {
    if (name !== 'Perry St') continue;
    for (let i = 0; i + 3 < points.length; i += 2) {
      least = Math.min(least, segmentDistance(x, y, points[i], points[i + 1], points[i + 2], points[i + 3]));
    }
  }
  assert.ok(least < 40, `${least}`);
});

const shoelace = (ring) => ring.reduce((sum, [x, y], i) => {
  const [nx, ny] = ring[(i + 1) % ring.length];
  return sum + (x * ny - nx * y) / 2;
}, 0);

function areaOfTriangles(x, y, index) {
  let sum = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    sum += Math.abs((x[b] - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (y[b] - y[a])) / 2;
  }
  return sum;
}

function cut(ring) {
  const x = Float32Array.from(ring, (p) => p[0]);
  const y = Float32Array.from(ring, (p) => p[1]);
  const out = new Uint32Array(ring.length * 3);
  const n = triangulate(x, y, 0, ring.length, out);
  return { area: areaOfTriangles(x, y, out.subarray(0, n)), triangles: n / 3 };
}

test('triangulate keeps the area of awkward rings', () => {
  const spiral = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 3], [6, 3], [6, 6], [4, 6], [4, 5], [5, 5], [5, 4], [2, 4],
    [2, 8], [8, 8], [8, 2], [0, 2]];
  const rings = {
    square: [[0, 0], [4, 0], [4, 4], [0, 4]],
    ell: [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]],
    comb: [[0, 0], [9, 0], [9, 5], [7, 5], [7, 1], [5, 1], [5, 5], [4, 5], [4, 1], [2, 1], [2, 5], [0, 5]],
    // A courtyard reached by a slit, as join_hole makes it.
    keyhole: [[0, 0], [3, 3], [3, 7], [7, 7], [7, 3], [3, 3], [0, 0], [10, 0], [10, 10], [0, 10]],
    straight: [[0, 0], [2, 0], [4, 0], [4, 4], [2, 4], [0, 4]],
    spiral,
  };
  for (const [name, ring] of Object.entries(rings)) {
    const want = shoelace(ring);
    assert.ok(want > 0, name);
    assert.ok(Math.abs(cut(ring).area - want) < 1e-6, `${name}: ${cut(ring).area} != ${want}`);
  }
});

const mesh = cityMesh(city);
// 300 buildings spread over the whole city.
const sample = Array.from({ length: 300 }, (_, i) => Math.floor((i * city.count) / 300));
const ringOf = (s) => {
  const ring = city.ring(s);
  return Array.from({ length: ring.length / 2 }, (_, i) => [ring[i * 2], ring[i * 2 + 1]]);
};
const solidsOf = (b) =>
  Array.from({ length: city.firstSolid[b + 1] - city.firstSolid[b] }, (_, i) => city.firstSolid[b] + i);

test('the roofs of 300 real buildings have the area of their outlines', () => {
  let want = 0;
  let got = 0;
  for (const b of sample) {
    for (const s of solidsOf(b)) want += shoelace(ringOf(s));
    got += areaOfTriangles(city.x, city.y, mesh.index.subarray(mesh.roofFrom[b], mesh.roofFrom[b + 1]));
  }
  assert.ok(Math.abs(got / want - 1) < 0.02, `${got} != ${want}`);
});

test('wall normals point out of their building', () => {
  let walls = 0;
  const wrong = [];
  for (const b of sample) {
    for (const s of solidsOf(b)) {
      const ring = ringOf(s);
      const edges = new Set(ring.map((p, i) => `${p} ${ring[(i + 1) % ring.length]}`));
      ring.forEach(([ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length];
        const length = Math.hypot(bx - ax, by - ay);
        // Slivers and the two faces of a courtyard's slit have no outside to speak of.
        if (length < 2 || edges.has(`${[bx, by]} ${[ax, ay]}`)) return;
        walls += 1;
        const nx = ((by - ay) / length) * 0.3;
        const ny = (-(bx - ax) / length) * 0.3;
        const x = (ax + bx) / 2;
        const y = (ay + by) / 2;
        if (city.solidContains(s, x + nx, y + ny) || !city.solidContains(s, x - nx, y - ny)) wrong.push([b, i]);
      });
    }
  }
  assert.ok(walls > 1000);
  // A handful of outlines cross themselves after rounding to half metres.
  assert.ok(wrong.length <= walls / 1000, `${wrong.length} of ${walls}: ${JSON.stringify(wrong.slice(0, 5))}`);
});

test('the mesh stores each wall where the model has it', () => {
  assert.equal(mesh.roofFrom[city.count], mesh.index.length);
  assert.equal(mesh.wallFrom[city.count], city.x.length);
  assert.equal(mesh.chunks.reduce((n, c) => n + c.walls, 0), city.x.length);
  assert.equal(mesh.chunks.reduce((n, c) => n + c.indices, 0), mesh.index.length);
  const c = mesh.wallFrom[sample[1]];
  assert.equal(mesh.walls[c * 6] * 0.5 - 16_000, city.x[c]);
});
