// Zillow: the address of a search, and the homes its page and its map were given. As sources/zillow.py.

import { isNum } from '../geo.js';

const BASE = 'https://www.zillow.com';
const MANHATTAN = { regionId: 12530, regionType: 17 };
const EVERYWHERE = [40.68, -74.03, 40.88, -73.9];
const PHOTO = /https:\/\/photos\.zillowstatic\.com\/fp\/([0-9a-f]{32})-[A-Za-z0-9_]+\.(?:jpg|jpeg|webp|png)/g;
const UNIT = /\s+((?:APT|UNIT|#|PH|FL|STE)\b.*|#.*)$/i;
const photoUrl = (key) => `https://photos.zillowstatic.com/fp/${key}-cc_ft_768.webp`;
const orNull = (value) => value ?? null;
const round = (v) => Math.round(v * 1e5) / 1e5;

export function money(text) {
  if (isNum(text)) return Math.trunc(text);
  const digits = /\$?\s*([\d,]+)/.exec(text || '')?.[1].replaceAll(',', '');
  return digits ? Number(digits) : null;
}

// Must-haves its search cannot ask for, a doorman for example.
export const unverified = (limits, { amenities }) => (limits.must_have || []).map((id) => amenities.find((a) => a.id === id)).filter((a) => a && !a.zillow).map((a) => a.label);

// `areas`: config.areas, each with its box [south, west, north, east].
export function searchUrl(limits, { amenities, areas }) {
  const selected = (limits.areas || []).map(Number);
  const boxes = areas.filter((a) => selected.includes(a.id) && a.box).map((a) => a.box);
  const [south, west, north, east] = boxes.length
    ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))] : EVERYWHERE;
  const no = { value: false };
  const filter = { fr: { value: true }, fsba: no, fsbo: no, nc: no, cmsn: no, auc: no, fore: no, sort: { value: 'days' } };
  const low = limits.price_min || null;
  const high = limits.price_max || null;
  if (low || high) filter.mp = { min: low, max: high };
  filter.beds = { min: limits.beds_min || null, max: isNum(limits.beds_max) && limits.beds_max < 4 ? limits.beds_max : null };
  if (limits.baths_min > 1) filter.baths = { min: limits.baths_min };
  if (limits.sqft_min) filter.sqft = { min: limits.sqft_min };
  for (const id of limits.must_have || []) {
    const code = amenities.find((a) => a.id === id)?.zillow;
    if (code) filter[code] = { value: true };
  }
  const query = {
    pagination: {}, isMapVisible: true, isListVisible: true,
    mapBounds: { west: round(west), east: round(east), south: round(south), north: round(north) }, filterState: filter,
  };
  let path = '/homes/for_rent/';
  if (selected.length === 1 && selected[0] === 100) {
    query.regionSelection = [MANHATTAN];
    path = '/manhattan-new-york-ny/rentals/';
  }
  return `${BASE}${path}?searchQueryState=${encodeURIComponent(JSON.stringify(query))}`;
}

function photosOf(result) {
  let keys = (result.carouselPhotosComposable?.photoData || []).map((p) => p?.photoKey).filter(Boolean);
  if (!keys.length) keys = [...new Set([...(result.imgSrc || '').matchAll(PHOTO)].map((m) => m[1]))];
  return keys.map(photoUrl);
}

function splitUnit(street) {
  if (!street) return [null, null];
  const m = UNIT.exec(street);
  return m ? [street.slice(0, m.index).trim(), m[1].trim()] : [street.trim(), null];
}

// A building stands for its homes: one entry for each number of bedrooms, from its lowest rent.
function buildingHomes(result, common) {
  const key = (common.url || '').replace(/\/+$/, '').split('/').at(-1) || String(result.lotId || result.zpid);
  const street = (result.address || '').split(',')[0].trim() || null;
  return (result.units || []).flatMap((unit) => {
    const price = money(unit.price);
    if (unit.roomForRent || price === null || !/^\d+$/.test(String(unit.beds ?? ''))) return [];
    return [{
      ...common, id: `zb:${key}:${Number(unit.beds)}`, kind: 'building_group', title: result.buildingName || street, street, unit: null,
      zip: orNull(result.addressZipcode), price, price_is_from: true, beds: Number(unit.beds), baths: null, sqft: null, building_type: 'BUILDING',
      units_available: orNull(result.availabilityCount),
    }];
  });
}

function homesOf(result) {
  const { latitude: lat, longitude: lon } = result.latLong || {};
  const photos = photosOf(result);
  const url = !result.detailUrl ? null : result.detailUrl.startsWith('http') ? result.detailUrl : BASE + result.detailUrl;
  const common = {
    source: 'zillow', url, urls: { zillow: url }, building_name: orNull(result.buildingName), lat: orNull(lat), lon: orNull(lon), area_id: null, area_name: null,
    net_effective: null, months_free: null, lease_months: null, available_at: null, is_new_development: null, furnished: null,
    photos, photo_count: photos.length, status: orNull(result.statusType), broker: null, detail_level: 'full',
  };
  if (result.isBuilding) return buildingHomes(result, common);
  const home = result.hdpData?.homeInfo || {};
  const price = result.unformattedPrice || home.price || money(result.price);
  const [street, said] = splitUnit(result.addressStreet || home.streetAddress);
  const unit = home.unit || said;
  const zpid = result.zpid || home.zpid;
  if (!zpid || !price) return [];
  return [{
    ...common, id: `z:${zpid}`, kind: 'unit', title: [street, unit].filter(Boolean).join(' ') || orNull(result.address), street, unit,
    zip: result.addressZipcode || home.zipcode || null, lat: lat || home.latitude || null, lon: lon || home.longitude || null,
    price: Math.trunc(price), price_is_from: String(result.price || '').includes('+'), beds: orNull(result.beds ?? home.bedrooms),
    baths: orNull(result.baths ?? home.bathrooms), sqft: result.area || home.livingArea || null, building_type: orNull(home.homeType),
    days_on_market: orNull(home.daysOnZillow),
  }];
}

function collect(results) {
  const homes = new Map();
  for (const key of ['listResults', 'mapResults']) {
    for (const result of results?.[key] || []) for (const home of homesOf(result)) if (!homes.has(home.id)) homes.set(home.id, home);
  }
  return [...homes.values()];
}

const totalOf = (state) => [state?.cat1?.searchList?.totalResultCount, state?.categoryTotals?.cat1?.totalResultCount].find(Number.isInteger) ?? null;

function read(text, stateOf) {
  let state = null;
  try {
    state = stateOf(JSON.parse(text));
  } catch { /* Not an answer with homes. */ }
  return { listings: collect(state?.cat1?.searchResults), total: totalOf(state) };
}

export const readPage = (text) => read(text, (data) => data?.props?.pageProps?.searchPageState);
export const readMap = (body) => read(body, (data) => data);
