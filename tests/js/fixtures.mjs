// Synthetic homes and a small piece of the area tree.

import { buildAreas } from '../../apartment_hunter/static/js/areas.js';
import { DEFAULT_WEIGHTS } from '../../apartment_hunter/static/js/rank.js';

export const AREA_LIST = [
  { id: 1, name: 'New York City', level: 0, parent_id: null, borough: null },
  { id: 100, name: 'Manhattan', level: 1, parent_id: 1, borough: 'Manhattan' },
  { id: 102, name: 'All Downtown', level: 2, parent_id: 100, borough: 'Manhattan' },
  { id: 157, name: 'West Village', level: 3, parent_id: 102, borough: 'Manhattan' },
  { id: 115, name: 'Chelsea', level: 3, parent_id: 102, borough: 'Manhattan' },
  { id: 154, name: 'Washington Heights', level: 3, parent_id: 100, borough: 'Manhattan' },
  { id: 300, name: 'Brooklyn', level: 1, parent_id: 1, borough: 'Brooklyn' },
  { id: 302, name: 'Williamsburg', level: 3, parent_id: 300, borough: 'Brooklyn' },
  { id: 321, name: 'Cobble Hill', level: 3, parent_id: 300, borough: 'Brooklyn' },
];

export const areas = buildAreas(AREA_LIST);
export const TIERS = { 157: 1, 115: 1, 302: 2, 321: 2, 154: 4 };

export const LIMITS = {
  price_min: 0, price_max: 7500, beds_min: 1, beds_max: 4, baths_min: 1, sqft_min: 0,
  move_in_from: '2026-10-20', move_in_by: '2026-11-15', strict_move_in: false, areas: [100, 300], max_tier: 4,
  max_walk_min: 15, max_travel_min: 0, no_ground_floor: false, must_have: [],
  sources: ['streeteasy', 'zillow'], include_building_groups: true, use_net_effective: false,
};

export const context = (limits = {}, extra = {}) => ({
  limits: { ...LIMITS, ...limits }, weights: DEFAULT_WEIGHTS, tiers: TIERS, areas, ...extra,
});

export const listing = (extra = {}) => ({
  id: 'se:1', source: 'streeteasy', kind: 'unit', price: 5000, beds: 1, baths: 1, area_id: 157,
  subway: { walk_min: 4 }, lines_nearby: ['1', '2', '3'], ...extra,
});

// A repeatable random number from 0 to 1.
export function random(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}
