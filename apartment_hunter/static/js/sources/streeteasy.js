// StreetEasy: the address of a search, and the homes its page and its map were given. As sources/streeteasy.py.

import { isNum } from '../geo.js';
import { findObjects, parseFlight } from './flight.js';

const BASE = 'https://streeteasy.com';
const ON_THE_MARKET = new Set(['ACTIVE', 'PREVIEW', 'COMING_SOON']);
const photoUrl = (key) => `https://photos.zillowstatic.com/fp/${key}-se_large_800_400.webp`;

function bedsPart(low, high) {
  if (isNum(high) && high < 4) {
    if (low === high) return `beds:${low}`;
    return low ? `beds:${low}-${high}` : `beds<=${high}`;
  }
  return low ? `beds>=${low}` : null;
}

// The same address the site itself builds, in its own order. `amenities`: config.amenities.
export function searchUrl(limits, { amenities }) {
  const low = limits.price_min || 0;
  const high = limits.price_max || 0;
  const need = limits.must_have || [];
  const codes = need.map((id) => amenities.find((a) => a.id === id)?.streeteasy).filter(Boolean);
  const parts = [
    low || high ? `price:${low || ''}-${high || ''}` : null,
    limits.sqft_min ? `sqft>=${limits.sqft_min}` : null,
    limits.areas?.length ? `area:${[...new Set(limits.areas)].filter(Boolean).sort((a, b) => a - b).join(',')}` : null,
    bedsPart(limits.beds_min || 0, limits.beds_max),
    limits.baths_min > 1 ? `baths>=${limits.baths_min}` : null,
    codes.length ? `amenities:${codes.join(',')}` : null,
    need.includes('pets') ? 'pets:allowed' : null,
    limits.move_in_by ? `available:${limits.move_in_by.replaceAll('-', '')}` : null,
  ];
  const path = parts.filter(Boolean).join('|').replaceAll('|', '%7C').replaceAll('>', '%3E').replaceAll('<', '%3C');
  return `${BASE}/for-rent/nyc/${path}?sort_by=listed_desc`;
}

const orNull = (value) => value ?? null;

function homeOf(node, level) {
  let photos = (node.photos || []).filter((p) => p && typeof p === 'object' && p.key).map((p) => photoUrl(p.key));
  const lead = node.leadMedia?.photo?.key;
  if (!photos.length && lead) photos = [photoUrl(lead)];
  const { price, netEffectivePrice: net } = node;
  const unit = node.displayUnit || node.unit || null;
  const url = node.urlPath ? BASE + node.urlPath : null;
  const full = node.fullBathroomCount;
  return {
    id: `se:${node.id}`, source: 'streeteasy', kind: 'unit', url, urls: { streeteasy: url },
    title: [node.street, unit].filter(Boolean).join(' '), street: orNull(node.street), unit, zip: orNull(node.zipCode),
    lat: orNull(node.geoPoint?.latitude), lon: orNull(node.geoPoint?.longitude), area_id: null, area_name: orNull(node.areaName),
    price: orNull(price), price_is_from: false, net_effective: isNum(net) && isNum(price) && net > 0 && net < price ? net : null,
    months_free: orNull(node.monthsFree), lease_months: orNull(node.leaseTermMonths), beds: orNull(node.bedroomCount),
    baths: isNum(full) ? full + 0.5 * (node.halfBathroomCount || 0) : null, sqft: node.livingAreaSize || null,
    available_at: orNull(node.availableAt), building_type: orNull(node.buildingType), is_new_development: orNull(node.isNewDevelopment),
    furnished: orNull(node.furnished), photos, photo_count: level === 'full' ? photos.length : null, status: orNull(node.status),
    broker: orNull(node.sourceGroupLabel), detail_level: level,
  };
}

function homesOf(nodes, level) {
  const homes = new Map();
  for (const node of nodes) {
    if (!node || typeof node !== 'object' || !node.id || !ON_THE_MARKET.has(node.status ?? 'ACTIVE')) continue;
    if (!homes.has(String(node.id))) homes.set(String(node.id), homeOf(node, level));
  }
  return [...homes.values()];
}

// The page's own list: 14 complete homes, and how many there are in all.
export function readPage(flight) {
  if (!flight) return { listings: [], total: null };
  const data = parseFlight(flight);
  const edges = findObjects(data, (o) => String(o.__typename || '').endsWith('RentalEdge'));
  const totals = findObjects(data, (o) => 'totalCount' in o && 'edges' in o).map((o) => o.totalCount).filter(Number.isInteger);
  return { listings: homesOf(edges.map((edge) => edge.node), 'full'), total: totals.length ? Math.max(...totals) : null };
}

// What the page's map was sent: up to 500 homes, each a little less complete.
export function readMap(body) {
  let result = null;
  try {
    result = JSON.parse(body)?.data?.searchRentals;
  } catch { /* Not an answer with homes. */ }
  if (!result || typeof result !== 'object') return { listings: [], total: null };
  return { listings: homesOf((result.edges || []).map((edge) => edge?.node), 'map'), total: orNull(result.totalCount) };
}

export const unverified = () => []; // Its search can ask for everything on the list.
