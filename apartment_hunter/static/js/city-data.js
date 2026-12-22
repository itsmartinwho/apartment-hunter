// The model of the city: every building's outline and height, the shoreline, parks and streets.
// scripts/build_city.py writes the pack; this file opens it and answers "what stands here?".

import { insideRing, segmentDistance } from './geo.js';

const TILE = 200; // Metres. Small enough that a lookup touches few buildings.

async function gunzip(buffer) {
  const head = new Uint8Array(buffer, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer; // Some hosts open .gz files on the way.
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export async function fetchPacked(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return gunzip(await response.arrayBuffer());
}

export async function loadCity(url) {
  return new City(await fetchPacked(url));
}

// Reads the variable-length numbers that build_city.py writes.
class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.at = 0;
  }

  next() {
    let shift = 0;
    let value = 0;
    let byte;
    do {
      byte = this.bytes[this.at++];
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte > 127);
    return value & 1 ? -((value + 1) >> 1) : value >> 1;
  }
}

function planes(bytes) {
  const n = bytes.length / 2;
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i += 1) out[i] = bytes[i] | (bytes[n + i] << 8);
  return out;
}

export class City {
  constructor(buffer) {
    const size = new DataView(buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
    const part = (name) => new Uint8Array(buffer, 4 + size + header.sections[name][0], header.sections[name][1]);
    this.header = header;
    this.count = header.buildings;
    this.year = planes(part('year'));
    this.floors = part('floors');
    this.ground = part('ground');
    this.readSolids(part('solids'), part('corners'), planes(part('tops')), planes(part('bases')), part('shape'));
    this.land = this.readRings(part('land'));
    this.parks = this.readRings(part('parks')).map((ring, i) => ({ ring, name: header.parks[i] }));
    this.streets = this.readStreets(part('streets'));
    this.index();
  }

  readSolids(perBuilding, corners, tops, bases, shape) {
    const { unit, shift, solids, corners: total } = this.header;
    this.solidCount = solids;
    this.firstSolid = new Uint32Array(this.count + 1); // Building -> its blocks.
    this.firstCorner = new Uint32Array(solids + 1); // Block -> its corners.
    this.owner = new Uint32Array(solids);
    this.top = new Float32Array(solids); // Metres above the ground of the building.
    this.base = new Float32Array(solids);
    this.x = new Float32Array(total);
    this.y = new Float32Array(total);
    let solid = 0;
    for (let b = 0; b < this.count; b += 1) {
      this.firstSolid[b] = solid;
      for (let i = 0; i < perBuilding[b]; i += 1) this.owner[solid++] = b;
    }
    this.firstSolid[this.count] = solid;
    const reader = new Reader(shape);
    let corner = 0;
    let ringX = 0;
    let ringY = 0;
    for (let s = 0; s < solids; s += 1) {
      this.firstCorner[s] = corner;
      this.top[s] = tops[s] / 10;
      this.base[s] = bases[s] / 10;
      let x = ringX;
      let y = ringY;
      for (let i = 0; i < corners[s]; i += 1) {
        x += reader.next();
        y += reader.next();
        if (i === 0) {
          ringX = x;
          ringY = y;
        }
        this.x[corner] = x * unit - shift;
        this.y[corner] = y * unit - shift;
        corner += 1;
      }
    }
    this.firstCorner[solids] = corner;
  }

  readRings(bytes) {
    const { unit, shift } = this.header;
    const reader = new Reader(bytes);
    const rings = [];
    let ringX = 0;
    let ringY = 0;
    for (let left = reader.next(); left > 0; left -= 1) {
      const n = reader.next();
      const ring = new Float32Array(n * 2);
      let x = ringX;
      let y = ringY;
      for (let i = 0; i < n; i += 1) {
        x += reader.next();
        y += reader.next();
        if (i === 0) {
          ringX = x;
          ringY = y;
        }
        ring[i * 2] = x * unit - shift;
        ring[i * 2 + 1] = y * unit - shift;
      }
      rings.push(ring);
    }
    return rings;
  }

  readStreets(bytes) {
    const { shift, streets: names } = this.header;
    const reader = new Reader(bytes);
    const out = [];
    let lineX = 0;
    let lineY = 0;
    for (let left = reader.next(); left > 0; left -= 1) {
      const name = names[reader.next()];
      const n = reader.next();
      const points = new Float32Array(n * 2);
      let x = lineX;
      let y = lineY;
      for (let i = 0; i < n; i += 1) {
        x += reader.next();
        y += reader.next();
        if (i === 0) {
          lineX = x;
          lineY = y;
        }
        points[i * 2] = x - shift;
        points[i * 2 + 1] = y - shift;
      }
      out.push({ name, points });
    }
    return out;
  }

  // Tiles hold the buildings whose box touches them, so a lookup never misses a neighbour.
  index() {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const n = this.count;
    this.height = new Float32Array(n);
    this.box = new Float32Array(n * 4);
    for (let b = 0; b < n; b += 1) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let top = 0;
      for (let s = this.firstSolid[b]; s < this.firstSolid[b + 1]; s += 1) {
        if (this.top[s] > top) top = this.top[s];
        for (let c = this.firstCorner[s]; c < this.firstCorner[s + 1]; c += 1) {
          const x = this.x[c];
          const y = this.y[c];
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      this.height[b] = top;
      this.box.set([x0, y0, x1, y1], b * 4);
      if (x0 < minX) minX = x0;
      if (y0 < minY) minY = y0;
      if (x1 > maxX) maxX = x1;
      if (y1 > maxY) maxY = y1;
    }
    this.bounds = { minX, minY, maxX, maxY };
    this.columns = Math.ceil((maxX - minX) / TILE) + 1;
    this.rows = Math.ceil((maxY - minY) / TILE) + 1;
    this.tiles = Array.from({ length: this.columns * this.rows }, () => []);
    this.tileTop = new Float32Array(this.tiles.length); // The highest roof above sea level in each tile.
    for (let b = 0; b < n; b += 1) {
      const [c0, r0] = this.tileOf(this.box[b * 4], this.box[b * 4 + 1]);
      const [c1, r1] = this.tileOf(this.box[b * 4 + 2], this.box[b * 4 + 3]);
      const roof = this.ground[b] + this.height[b];
      for (let r = r0; r <= r1; r += 1) {
        for (let c = c0; c <= c1; c += 1) {
          const t = r * this.columns + c;
          this.tiles[t].push(b);
          if (roof > this.tileTop[t]) this.tileTop[t] = roof;
        }
      }
    }
  }

  tileOf(x, y) {
    return [Math.floor((x - this.bounds.minX) / TILE), Math.floor((y - this.bounds.minY) / TILE)];
  }

  // Buildings whose box comes within `reach` metres of the point.
  near(x, y, reach = 0) {
    const [c0, r0] = this.tileOf(x - reach, y - reach);
    const [c1, r1] = this.tileOf(x + reach, y + reach);
    const found = new Set();
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r += 1) {
      for (let c = Math.max(0, c0); c <= Math.min(this.columns - 1, c1); c += 1) {
        for (const b of this.tiles[r * this.columns + c]) {
          if (x > this.box[b * 4] - reach && x < this.box[b * 4 + 2] + reach
            && y > this.box[b * 4 + 1] - reach && y < this.box[b * 4 + 3] + reach) found.add(b);
        }
      }
    }
    return [...found];
  }

  ring(solid) {
    const from = this.firstCorner[solid];
    const to = this.firstCorner[solid + 1];
    const out = new Float32Array((to - from) * 2);
    for (let c = from, i = 0; c < to; c += 1, i += 2) {
      out[i] = this.x[c];
      out[i + 1] = this.y[c];
    }
    return out;
  }

  solidContains(solid, x, y) {
    let inside = false;
    const from = this.firstCorner[solid];
    const to = this.firstCorner[solid + 1];
    for (let i = from, j = to - 1; i < to; j = i, i += 1) {
      const yi = this.y[i];
      const yj = this.y[j];
      if ((yi > y) !== (yj > y) && x < this.x[i] + ((y - yi) * (this.x[j] - this.x[i])) / (yj - yi)) inside = !inside;
    }
    return inside;
  }

  // The highest roof above sea level at a point; 0 on open ground.
  roofAt(x, y) {
    let roof = 0;
    for (const b of this.near(x, y)) {
      for (let s = this.firstSolid[b]; s < this.firstSolid[b + 1]; s += 1) {
        const top = this.ground[b] + this.top[s];
        if (top > roof && this.solidContains(s, x, y)) roof = top;
      }
    }
    return roof;
  }

  // The building at a listing's map point. Points often sit on the kerb, so a near miss counts.
  buildingAt(x, y, reach = 30) {
    let best = -1;
    let bestDistance = reach;
    for (const b of this.near(x, y, reach)) {
      for (let s = this.firstSolid[b]; s < this.firstSolid[b + 1]; s += 1) {
        if (this.solidContains(s, x, y)) return b;
        const from = this.firstCorner[s];
        const to = this.firstCorner[s + 1];
        for (let i = from, j = to - 1; i < to; j = i, i += 1) {
          const d = segmentDistance(x, y, this.x[j], this.y[j], this.x[i], this.y[i]);
          if (d < bestDistance) {
            bestDistance = d;
            best = b;
          }
        }
      }
    }
    return best;
  }

  parkAt(x, y) {
    return this.parks.find((park) => insideRing(x, y, park.ring)) || null;
  }

  // Storeys: the city's own count, else one per 3.2 m.
  storeys(b) {
    return this.floors[b] || Math.max(1, Math.round(this.height[b] / 3.2));
  }
}
