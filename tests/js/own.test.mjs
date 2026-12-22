// Homes a visitor adds: reading what was copied from a listing, and the record made from it. All listings are invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { buildAreas } from '../../apartment_hunter/static/js/areas.js';
import { fairRents } from '../../apartment_hunter/static/js/fair.js';
import { addressFinder, areaAt, floorOf, missingFacts, ownHome, webLink } from '../../apartment_hunter/static/js/own.js';
import { addressInLink, dateIn, readListing } from '../../apartment_hunter/static/js/paste.js';
import { parseAddresses } from '../../apartment_hunter/static/js/places.js';
import { DEFAULT_WEIGHTS, rank } from '../../apartment_hunter/static/js/rank.js';
import { explain } from '../../apartment_hunter/static/js/reasons.js';

const read = (name) => readFileSync(new URL(`../../apartment_hunter/static/data/${name}`, import.meta.url));
const outlines = JSON.parse(read('neighborhoods.json'));
const { stations } = JSON.parse(read('transit.json'));
const find = addressFinder(parseAddresses(JSON.parse(gunzipSync(read('addresses.json.gz')))), outlines);
const today = new Date(2026, 11, 23);
const from = (text) => readListing(text, { find, today });

const FIRST = `Skip to content
Buy  Rent  Sell
Studio apartments
1 bedroom apartments under $4,000
Saved searches

214 East 9th Street #4B
$4,650
for rent
NO FEE
$4,292 net effective rent
4 rooms
2 beds
1.5 baths
810 ft²
Rental unit in East Village
Available 01/15/2027
12-month lease, 1 month free

About
Sunny south-facing home on a quiet block with an updated kitchen, a dishwasher and tall windows over the gardens.
The building has an elevator and laundry in the building. No pets. Ask for the floor plan before you visit us.

Similar homes
99 Avenue B #2
$3,100
1 bed
1 bath
`;

const SECOND = `$3,400/mo
350 Clinton Ave APT 6C, Brooklyn, NY 11238
1
beds
1
baths
--
sqft
Apartment for rent
Available now
What's special
WALK-UP
Fees and deposits: $3,400 security deposit
`;

test('a copied page gives its own facts, not those of the menus above or the similar homes below', () => {
  const { hits, ...facts } = from(FIRST);
  assert.equal(hits.length, 1);
  assert.match(hits[0].label, /^214 E(ast)? 9(th)? St/);
  assert.equal(hits[0].borough, 'Manhattan');
  assert.match(facts.description, /^Sunny south-facing/);
  delete facts.description;
  assert.deepEqual(facts, {
    unit: '4B', price: 4650, net_effective: 4292, beds: 2, baths: 1.5, sqft: 810, available_at: '2027-01-15', months_free: 1, lease_months: 12,
    amenities: { elevator: true, laundry_building: true, dishwasher: true, pets: false },
  });
});

test('a page with the rent first and numbers on their own lines', () => {
  const { hits, ...facts } = from(SECOND);
  assert.equal(hits[0].borough, 'Brooklyn');
  assert.deepEqual(facts, { unit: '6C', price: 3400, beds: 1, baths: 1, available_at: '2026-12-23', amenities: { elevator: false } });
});

test('a link alone gives the address it spells out, and the link', () => {
  const zillow = from('https://www.zillow.com/homedetails/350-Clinton-Ave-APT-6C-Brooklyn-NY-11238/1234567_zpid/');
  assert.equal(zillow.unit, '6C');
  assert.equal(zillow.hits[0].borough, 'Brooklyn');
  assert.match(zillow.url, /^https:\/\/www\.zillow\.com\//);
  assert.equal(zillow.price, undefined);
  const streeteasy = from('https://streeteasy.com/building/214-east-9-street-new_york/4b');
  assert.equal(streeteasy.unit, '4B');
  assert.match(streeteasy.hits[0].label, /^214 /);
  assert.equal(from('https://streeteasy.com/rental/1234567').hits, undefined);
  assert.equal(addressInLink('not a link'), null);
});

test('an address alone, in the ways people write it', () => {
  for (const text of ['214 E 9th St', '214 east 9 street, apt 4b', '214 East Ninth Street #4B, New York, NY 10003', '214 E 9th St 4B New York']) assert.match(from(text).hits[0].label, /^214 /, text);
  assert.deepEqual(from('111 Broadway').hits.map((hit) => hit.borough).sort(), ['Brooklyn', 'Manhattan']); // The visitor picks.
  assert.deepEqual(from('70 Pine Street').hits.map((hit) => hit.label), ['70 Pine St']); // Not Pineapple St.
  assert.equal(from('111 Broadway\nRental unit in Williamsburg').hits[0].borough, 'Brooklyn');
  assert.equal(from('111 Broadway\nRental unit in Williamsburg').hits.length, 1);
  assert.equal(from('325 Central Park West, Brooklyn, NY 11201').hits, undefined);
  assert.equal(from('111 Broadway, Brooklyn, NY 11249').hits[0].borough, 'Brooklyn');
  assert.equal(from('214 E 9th St 4B, New York').unit, '4B');
  assert.equal(from('214 E 9th St 2 beds').unit, undefined);
  assert.equal(from('45 St Marks Place').hits[0].label.includes('45'), true);
});

test('nothing is made up from a text that says nothing', () => {
  assert.deepEqual(from(''), {});
  assert.deepEqual(from('Call me about the place, 3 people already asked'), {});
  assert.equal(from('Security deposit $5,000. Income of $180,000 needed. Broker fee $4,000').price, undefined);
  assert.equal(from('Lovely flat for $3,950 a month').price, 3950);
  assert.equal(from('Studio in a new building, $3,200/mo').beds, 0);
});

test('a date without a year is the next one', () => {
  assert.equal(dateIn('Jan 15', today), '2027-01-15');
  assert.equal(dateIn('Mon, February 1st, 2027', today), '2027-02-01');
  assert.equal(dateIn('12/20', today), '2026-12-20');
  assert.equal(dateIn('2/30/2027', today), null);
  assert.equal(dateIn('soon', today), null);
});

test('floors are read from the unit as the tool reads them', () => {
  const table = [['4B', 4], ['#11C', 11], ['801', 8], ['2406', 24], ['S9C', 9], ['4th Floor', 4], ['Garden', 0], ['C', null], ['', null], ['Apt 2F', 2], ['999X', null]];
  for (const [unit, floor] of table) assert.equal(floorOf(unit).floor, floor, unit);
  assert.equal(floorOf('PH2').penthouse, true);
});

test('only an ordinary secure address becomes a link', () => {
  assert.equal(webLink('https://example.com/a'), 'https://example.com/a');
  for (const bad of ['javascript:alert(1)', 'http://example.com', 'data:text/html,x', 'https://a:b@example.com', 'https://localhost', 'x', null]) assert.equal(webLink(bad), null, String(bad));
});

const made = (facts, before = null) => ownHome({ street: '214 E 9th St', lat: 40.7295, lon: -73.9872, price: 4650, beds: 2, ...facts }, { outlines, stations, now: '2026-12-23T10:00:00', id: 'own:1', before });

test('a home knows its neighborhood, its subway and only what it was told', () => {
  const home = made({ unit: '4B' });
  assert.equal(home.area_name, areaAt(outlines, 40.7295, -73.9872).name);
  assert.equal(home.borough, 'Manhattan');
  assert.ok(home.subway.walk_min > 0 && home.subway.walk_min < 6);
  assert.ok(home.lines_nearby.includes('6'));
  assert.equal(home.floor, 4);
  for (const key of ['baths', 'sqft', 'sqft_estimated', 'available_at', 'net_effective', 'url', 'detail', 'inspection']) assert.equal(home[key], null, key);
  assert.equal(made({ unit: '4B', floor: 6 }).floor, 6);
  assert.equal(made({ net_effective: 5000 }).net_effective, null);
  assert.deepEqual(missingFacts({ lat: 1, lon: 1 }), ['price', 'beds']);
  assert.throws(() => made({ price: null }));
});

test('a changed rent is remembered', () => {
  const home = made({});
  const cheaper = made({ price: 4400 }, home);
  assert.equal(cheaper.id, home.id);
  assert.deepEqual(cheaper.price_history.map((p) => p.price), [4650, 4400]);
  assert.equal(made({}, home).price_history.length, 1);
});

test('own homes rank without a budget, a site or a neighborhood the visitor never chose', () => {
  const areas = buildAreas(outlines.filter((a) => a.borough === 'Manhattan').map(({ id, name, level, borough }) => ({ id, name, level, borough, parent_id: null })));
  const queens = outlines.find((a) => a.borough === 'Queens');
  const homes = [made({}), { ...made({ price: 9000 }), id: 'own:2' }, { ...made({ lat: queens.lat, lon: queens.lon }), id: 'own:3' }];
  const limits = { price_min: 0, price_max: 7500, no_budget: true, beds_min: 0, beds_max: 4, areas: areas.roots.map((a) => a.id), sources: ['streeteasy', 'zillow'], max_walk_min: 99 };
  const ctx = { limits, weights: DEFAULT_WEIGHTS, tiers: {}, areas, light: new Map(), trips: new Map(), fair: fairRents(homes), places: [] };
  const result = rank(homes, ctx);
  assert.deepEqual(result.excluded, {});
  const words = result.homes.flatMap((home) => Object.values(explain(home, result.homes, ctx)).flat().map((r) => r.text)).join('; ');
  assert.doesNotMatch(words, /budget|You love|you like/i);
  const alone = rank([made({ months_free: 1 })], ctx).homes;
  assert.ok(explain(alone[0], alone, ctx).why.some((r) => r.text === '1 month free')); // One home alone still says what it has.
  assert.equal(rank(homes, { ...ctx, limits: { ...limits, no_budget: false } }).excluded['Over budget'], 1);
});
