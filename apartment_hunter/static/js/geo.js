// One flat coordinate system for the city: metres east (x) and north (y) of a point in Manhattan.
// Everything that measures, draws or casts a shadow uses it. Good to about 0.1% inside the map.

export const ORIGIN = { lat: 40.74, lon: -73.97 };
const M_PER_LAT = 111_049;
const M_PER_LON = 84_460; // At 40.74 degrees north.

// Positions on the graphics card are whole numbers of half metres, moved so they are never negative.
export const cityMeshUnit = { unit: 0.5, shift: 16_000 };

export const WALK_FACTOR = 1.25; // Street grid detour over straight-line distance.
export const WALK_M_PER_MIN = 80;

export const toXY = (lat, lon) => [(lon - ORIGIN.lon) * M_PER_LON, (lat - ORIGIN.lat) * M_PER_LAT];
export const toLatLon = (x, y) => [ORIGIN.lat + y / M_PER_LAT, ORIGIN.lon + x / M_PER_LON];

export function metresBetween(a, b) {
  const [ax, ay] = toXY(a.lat, a.lon);
  const [bx, by] = toXY(b.lat, b.lon);
  return Math.hypot(ax - bx, ay - by);
}

export const walkMinutes = (metres) => (metres * WALK_FACTOR) / WALK_M_PER_MIN;
export const metresForWalk = (minutes) => (minutes * WALK_M_PER_MIN) / WALK_FACTOR;

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export function hasPoint(p) {
  return Boolean(p) && isNum(p.lat) && isNum(p.lon);
}

// Ray casting on a flat [x0, y0, x1, y1, ...] ring; the ring is open.
export function insideRing(x, y, ring) {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const yi = ring[i + 1];
    const yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < ring[i] + ((y - yi) * (ring[j] - ring[i])) / (yj - yi)) inside = !inside;
  }
  return inside;
}

export function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
