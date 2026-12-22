// Reads what someone copied from a listing: the whole page, its link, or just the address.
// It works on the copied text only and opens no page. What it cannot read with certainty it leaves out.

import { streetName } from './places.js';

const KINDS = 'street|st|avenue|ave|av|road|rd|place|pl|boulevard|blvd|drive|dr|lane|ln|court|ct|parkway|pkwy|square|sq|terrace|ter|broadway|bowery|park row|slip|plaza|way|alley|mews|crescent|circle|oval|loop|walk|highway|hwy|esplanade|west end|central park (?:west|south|north)|avenue of the americas';
const KIND_END = new RegExp(`(?:^|\\s)(?:${KINDS})\\.?(?:\\s+(?:north|south|east|west|[a-dn-z]))?$`, 'i');
const UNIT = /^[\s,]*(?:(?:#|apt\.?|apartment|unit|suite|ste\.?)\s*#?\s*([a-z0-9][a-z0-9/-]{0,9})|(ph[a-z0-9-]{0,5}|penthouse(?: [a-z0-9]{1,4})?|\d{1,3}[a-z]))(?![a-z0-9])/i; // "#4B", "Apt 12", "PH2", or a plain "4B".
const CITIES = [['Manhattan', /\bnew[ _-]york[ ,_-]+ny\b|\bmanhattan\b|-new_york\b/i], ['Brooklyn', /\bbrooklyn\b/i], ['Queens', /\bqueens\b|\blong island city\b|\bastoria\b|\bridgewood\b/i], ['Bronx', /\bbronx\b/i]];
const ZIPS = [['Manhattan', /^10[0-2]/], ['Bronx', /^104/], ['Brooklyn', /^112/], ['Queens', /^11[0134]/]];
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, half: 0.5 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const boroughIn = (text) => {
  const zip = /\b(1[01]\d{3})(?:-\d{4})?\b/.exec(text)?.[1];
  return (zip && ZIPS.find(([, pattern]) => pattern.test(zip))?.[0]) || CITIES.find(([, pattern]) => pattern.test(text))?.[0] || null;
};

// "123 East 10th Street" at the start of a text, longest first, and what follows it.
function* streetsAt(text) {
  const m = /^(\d{1,5}(?:-\d{1,4})?)\s+(.*)$/s.exec(text);
  if (!m) return;
  const words = [...m[2].split(/[\n,#|·•(]/)[0].matchAll(/\S+/g)].slice(0, 6);
  for (let n = words.length; n; n -= 1) {
    const end = words[n - 1].index + words[n - 1][0].length;
    const name = m[2].slice(0, end);
    if (KIND_END.test(name)) yield { query: `${m[1]} ${name.replace(/\.$/, '')}`, rest: m[2].slice(end) };
  }
}

// One street name can be in two boroughs. The borough beside the address decides, then a neighborhood named near it;
// otherwise all of them stay, for the visitor to pick.
function rightOnes(hits, borough, around) {
  if (borough) return hits.filter((hit) => hit.borough === borough);
  const named = hits.filter((hit) => hit.detail && around.toLowerCase().includes(hit.detail.toLowerCase()));
  return named.length ? named : hits;
}

// The first address in the text that is a real one. `find` looks a typed address up in the city's own list.
function addressIn(text, find, borough = null) {
  for (const m of text.matchAll(/(?<![\d$.,-])\d{1,5}(?:-\d{1,4})?(?=\s+[a-z0-9])/gi)) {
    for (const { query, rest } of streetsAt(text.slice(m.index, m.index + 160))) {
      const street = streetName(query.replace(/^\S+\s+/, '')); // This street, not one that is only spelled like it.
      const hits = find(query).filter((hit) => /^\d/.test(hit.label) && streetName(hit.label.replace(/^\S+\s+/, '')) === street);
      if (!hits.length) continue;
      const right = rightOnes(hits, boroughIn(rest.slice(0, 80)) || borough, text.slice(Math.max(0, m.index - 300), m.index + 900));
      if (!right.length) continue;
      const unit = UNIT.exec(rest);
      return { at: m.index, hits: right, unit: (unit?.[1] || unit?.[2] || '').toUpperCase() || null };
    }
  }
  return null;
}

// The address a listing's link spells out, as text; null when the link only holds a number or a name.
export function addressInLink(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
  const slug = parts.find((part) => /^\d+-[a-z0-9]/i.test(part) && /[a-z]{2}/i.test(part) && !/^\d+_/.test(part));
  if (!slug) return null;
  const next = parts[parts.indexOf(slug) + 1];
  const city = CITIES.find(([, pattern]) => pattern.test(slug))?.[0] || boroughIn(slug.replace(/-/g, ' '));
  const words = slug.replace(/_/g, ' ').replace(/-/g, ' ')
    .replace(/\s(?:new york|brooklyn|queens|bronx|manhattan|long island city|astoria)(?:\s+ny)?(?:\s+\d{5})?$/i, '');
  const inside = /^(.*?)\s(?:apt|unit|ste|suite|#)\s*([a-z0-9]{1,8})$/i.exec(words);
  const unit = inside?.[2] || (next && /^[a-z0-9-]{1,8}$/i.test(next) && !/zpid/i.test(next) ? next : null);
  return { street: inside?.[1] || words, unit: unit && unit.toUpperCase(), borough: city || null };
}

const amount = (digits) => Number(digits.replace(/,/g, ''));

function rentIn(text) {
  const seen = [];
  for (const m of text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})(?:\.\d\d)?(?![\d,]*\d)/g)) {
    const value = amount(m[1]);
    const before = text.slice(Math.max(0, m.index - 34), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 34);
    if (value < 500 || value > 100_000) continue;
    if (/^\s*(?:\/|per)?\s*(?:sq|ft)|^\s*(?:security|deposit|fee|application|off\b|discount|credit|net\b|a year|\/\s*(?:yr|year))/i.test(after)) continue;
    if (/(?:net(?: effective)?|deposit|fees?|income|was|saves?|down|security|concession|zestimate|over|under|last (?:sold|rented))[^$\n]{0,16}$/i.test(before)) continue;
    const strong = /^\+?\s*(?:\/\s*mo|per month|a month|monthly|for rent|month\b)/i.test(after) || /(?:rent|price|asking)[^$\n]{0,12}$/i.test(before);
    seen.push({ value, strong });
  }
  return (seen.find((s) => s.strong) || seen[0])?.value ?? null;
}

function first(text, pattern) {
  const m = pattern.exec(text);
  return m && { at: m.index, value: WORDS[m[1].toLowerCase()] ?? amount(m[1]) };
}

function bedsIn(text) {
  const beds = first(text, /(?<![\d.$,])(\d{1,2}|one|two|three|four|five)\s*[- ]?(?:beds?|bedrooms?|bdrms?|bds?|br)(?![a-z])/i);
  const studio = /\bstudio\b/i.exec(text);
  if (studio && (!beds || studio.index < beds.at)) return 0;
  return beds && beds.value <= 12 ? beds.value : null;
}

const pad = (n) => String(n).padStart(2, '0');

// "Jan 15", "January 15th, 2027", "1/15/27", "2027-01-15". Without a year: the next time that day comes.
export function dateIn(text, today) {
  let m = /^\D{0,6}?(\d{4})-(\d{2})-(\d{2})/.exec(text);
  let parts = m && [+m[1], +m[2], +m[3]];
  if (!parts && (m = /^\D{0,6}?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?!\d)/.exec(text))) parts = [m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null, +m[1], +m[2]];
  if (!parts && (m = /^[\s,:]*(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/i.exec(text))) {
    const month = MONTHS.indexOf(m[1].toLowerCase());
    if (month >= 0) parts = [m[3] ? +m[3] : null, month + 1, +m[2]];
  }
  if (!parts || parts[1] < 1 || parts[1] > 12 || parts[2] < 1 || parts[2] > 31) return null;
  let [year] = parts;
  if (!year) {
    year = today.getFullYear();
    if (new Date(year, parts[1] - 1, parts[2]) < today - 45 * 86_400_000) year += 1;
  }
  const date = new Date(year, parts[1] - 1, parts[2]);
  return date.getMonth() === parts[1] - 1 ? `${year}-${pad(parts[1])}-${pad(parts[2])}` : null;
}

function availableIn(text, today) {
  for (const m of text.matchAll(/\b(?:available|availability|move[- ]in(?: date)?|date available)\b[\s:]*(?:on|from|starting|as of|by)?[\s:]*/gi)) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/^(?:now|immediately|today)\b/i.test(after)) return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const date = dateIn(after, today);
    if (date) return date;
  }
  return null;
}

// Only what the text says outright, yes or no; the rest stays unknown.
const AMENITIES = {
  elevator: [/\belevator\b/i, /\bno elevator\b|\bwalk[- ]?up\b/i],
  doorman: [/\b(?:doorman|concierge)\b/i, /\bno doorman\b/i],
  laundry_in_unit: [/\bin[- ]unit (?:laundry|washer|w\/d)|\bwasher\s*(?:\/|and|&)\s*dryer in (?:the )?(?:unit|apartment|home)|\blaundry in (?:the )?(?:unit|apartment)|\bw\/d in unit/i, null],
  laundry_building: [/\blaundry (?:in|room|on)[- ]?(?:the )?(?:building|site)?|\bshared laundry/i, null],
  dishwasher: [/\bdishwasher\b/i, /\bno dishwasher\b/i],
  outdoor_space: [/\b(?:private (?:outdoor|terrace|balcony|patio|garden|roof)|balcony|terrace)\b/i, null],
  pets: [/\bpets? (?:allowed|friendly|ok|welcome)|\bpet[- ]friendly\b|\bcats? and dogs? (?:allowed|ok)/i, /\bno pets\b|\bpets? not allowed\b/i],
  gym: [/\b(?:gym|fitness (?:center|room|centre))\b/i, null],
};
function amenitiesIn(text) {
  const out = {};
  for (const [id, [yes, no]] of Object.entries(AMENITIES)) {
    if (no?.test(text)) out[id] = false;
    else if (yes.test(text)) out[id] = true;
  }
  return out;
}

// The listing's own words: the longest run of long lines.
function descriptionIn(text) {
  let best = '';
  let run = [];
  const close = () => {
    const whole = run.join('\n');
    if (whole.length > best.length) best = whole;
    run = [];
  };
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (line.length >= 70) run.push(line);
    else if (line) close();
  }
  close();
  return best.length >= 90 ? best.slice(0, 6000) : null;
}

// {hits, unit, price, beds, ...}: only what was found. Two hits mean two streets share the name.
export function readListing(pasted, { find, today = new Date() }) {
  const text = String(pasted || '').replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/\r\n?/g, '\n').slice(0, 60_000);
  const link = /https:\/\/[^\s<>"')\]]+/i.exec(text)?.[0].replace(/[.,;]+$/, '') || null;
  const spelled = link && addressInLink(link);
  const words = link ? text.replace(link, ' ') : text;

  let address = null;
  if (spelled) {
    address = addressIn(`${spelled.street}${spelled.unit ? ` #${spelled.unit}` : ''}`, find, spelled.borough);
    if (address) address.at = -1;
  }
  const written = addressIn(words, find);
  if (!address || (written && !address.unit)) address = written || address;

  // Around the address first: a copied page also holds menus above it and similar homes below it.
  const at = address && address.at >= 0 ? address.at : 0;
  const around = words.slice(Math.max(0, at - 160));
  const after = words.slice(Math.max(0, at - 40));
  const either = (read) => read(after) ?? read(words);
  const net = /net(?: effective)?(?: rent)?[^$\n]{0,24}\$\s?([\d,]{4,7})|\$\s?([\d,]{4,7})(?:\s*\/\s*mo\w*)?\s*net/i.exec(around);
  const size = (part) => {
    const m = /(?<![\d$,.])(\d{1,2},\d{3}|\d{3,4})\s*(?:sq\.?\s*(?:ft|feet)|sqft|ft²|ft2|square f(?:ee|oo)t|sf)(?![a-z])/i.exec(part);
    return m ? amount(m[1]) : null;
  };
  const baths = (part) => first(part, /(?<![\d.$,])(\d{1,2}(?:\.\d)?|one|two|three)\s*[- ]?(?:full\s+)?(?:baths?|bathrooms?|ba)(?![a-z])/i)?.value ?? null;
  const found = {
    hits: address?.hits || null, unit: address?.unit || null, url: link,
    price: rentIn(around) ?? rentIn(words), net_effective: net ? amount(net[1] || net[2]) : null,
    beds: either(bedsIn), baths: either(baths), sqft: either(size), available_at: either((part) => availableIn(part, today)),
    months_free: first(around, /(?<![\d.])(\d(?:\.\d)?|one|two|three|half)\s*(?:a\s+)?months?\s*(?:of\s+)?(?:free|rent free)/i)?.value ?? null,
    lease_months: first(around, /(?<!\d)(\d{2})[- ]months?\s*lease/i)?.value ?? null,
    amenities: amenitiesIn(words), description: descriptionIn(words),
  };
  if (!found.price || !(found.net_effective < found.price)) found.net_effective = null;
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null && !(typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length)));
}
