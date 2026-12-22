// The rent that similar homes nearby ask, and how far each home is from it.

import { hasPoint, isNum, toXY } from './geo.js';

const RADIUS_M = 2000;
const CELL_M = 1000;
const REACH = Math.ceil(RADIUS_M / CELL_M);
const NEAREST = 12;
const AT_LEAST = 6;

const rentOf = (h) => (isNum(h.net_effective) && h.net_effective > 0 ? h.net_effective : h.price);

// Weights fall with distance, so the closest matches count most.
function weightedMedian(items) {
  const sorted = [...items].sort((a, b) => a.rent - b.rent);
  const half = sorted.reduce((sum, i) => sum + i.weight, 0) / 2;
  let seen = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    seen += sorted[i].weight;
    if (Math.abs(seen - half) < 1e-9 && i + 1 < sorted.length) return (sorted[i].rent + sorted[i + 1].rent) / 2;
    if (seen > half) return sorted[i].rent;
  }
  return sorted[sorted.length - 1].rent;
}

export function fairRents(homes) {
  const units = [];
  const grid = new Map(); // "beds:cellX:cellY" -> units
  for (const home of homes) {
    // Building groups and "from" prices are not the rent of one home.
    if (home.kind === 'building_group' || home.price_is_from || !hasPoint(home) || !isNum(home.beds)) continue;
    const rent = rentOf(home);
    if (!isNum(rent) || rent <= 0) continue;
    const [x, y] = toXY(home.lat, home.lon);
    const unit = {
      id: home.id, x, y, rent, beds: Math.min(home.beds, 4), baths: home.baths,
      logSize: home.sqft > 0 ? Math.log(home.sqft) : null,
      cx: Math.floor(x / CELL_M), cy: Math.floor(y / CELL_M),
    };
    units.push(unit);
    const key = `${unit.beds}:${unit.cx}:${unit.cy}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(unit);
  }

  const out = new Map();
  for (const unit of units) {
    const near = []; // The closest so far, nearest first.
    for (let dx = -REACH; dx <= REACH; dx += 1) {
      for (let dy = -REACH; dy <= REACH; dy += 1) {
        for (const other of grid.get(`${unit.beds}:${unit.cx + dx}:${unit.cy + dy}`) || []) {
          if (other.id === unit.id) continue;
          const ex = other.x - unit.x;
          const ey = other.y - unit.y;
          const square = ex * ex + ey * ey;
          if (square > RADIUS_M * RADIUS_M) continue;
          let distance = Math.sqrt(square) / 800;
          if (unit.logSize !== null && other.logSize !== null) distance += 2 * Math.abs(unit.logSize - other.logSize);
          if (isNum(unit.baths) && isNum(other.baths)) distance += 0.5 * Math.abs(unit.baths - other.baths);
          if (near.length === NEAREST && distance >= near[NEAREST - 1].distance) continue;
          let at = near.length;
          while (at > 0 && near[at - 1].distance > distance) at -= 1;
          near.splice(at, 0, { distance, id: other.id, rent: other.rent });
          if (near.length > NEAREST) near.pop();
        }
      }
    }
    if (near.length < AT_LEAST) continue;
    const fair = weightedMedian(near.map((n) => ({ rent: n.rent, weight: 1 / (0.25 + n.distance) })));
    const rents = near.map((n) => n.rent);
    out.set(unit.id, {
      fair, gap: (fair - unit.rent) / fair, count: near.length, similar: near.map((n) => n.id),
      low: Math.min(...rents), high: Math.max(...rents),
    });
  }
  return out;
}
