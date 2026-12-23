// "One bedroom under $5,000, 3 hours of sun, 25 minutes to Union Square" becomes filters, here in the page: nothing is
// sent anywhere. Only what the words say outright counts; the rest is left alone, never guessed.

import { metresBetween } from './geo.js';
import { AMENITY_LABELS } from './rank.js';
import { findPlaces, streetName } from './places.js';

const COUNT = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const N = '\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const TOP_RENT = 20_000;
const TOP_LIMIT = 15_000; // As far as the rent slider goes.
const NEAR_M = 700; // Two stations of one name this close are one place.
const WINDOW_DAYS = 42;

const number = (word) => COUNT[word.toLowerCase()] ?? Number(word);
const dollars = (text) => {
  const value = Number(text.replace(/[$,\s]/g, '').replace(/k$/i, ''));
  return Math.round(/k$/i.test(text.trim()) ? value * 1000 : value);
};
const money = (n) => `$${n.toLocaleString('en-US')}`;
const two = (n) => String(n).padStart(2, '0');
const iso = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const said = (text) => `${text.slice(5, 7).replace(/^\d+$/, (m) => MONTHS[m - 1].replace(/^./, (c) => c.toUpperCase()))} ${Number(text.slice(8))}`;

// Places people name that are neither a station nor a neighborhood on the map.
const LANDMARKS = [
  ['Downtown', 40.7102, -74.0079, 'downtown', 'downtown manhattan', 'lower manhattan'], ['World Trade Center', 40.7127, -74.0134, 'wtc', 'world trade'],
  ['NYU', 40.7295, -73.9965], ['Columbia', 40.8075, -73.9626, 'columbia university'], ['Rockefeller Center', 40.7587, -73.9787, 'rock center'],
  ['Bryant Park', 40.7536, -73.9832], ['Herald Square', 40.7497, -73.9878], ['Columbus Circle', 40.7681, -73.9819], ['Penn Station', 40.7506, -73.9935],
  ['Washington Square', 40.7308, -73.9973, 'washington square park'], ['Barclays Center', 40.6829, -73.9754], ['Empire State Building', 40.7484, -73.9857],
  ['Central Park', 40.774, -73.9708], ['Prospect Park', 40.6602, -73.969], ['McCarren Park', 40.7206, -73.9515], ['Tompkins Square', 40.7265, -73.9815, 'tompkins square park'],
  ['Madison Square', 40.7422, -73.988, 'madison square park'], ['Fort Greene Park', 40.6913, -73.9756], ['Brooklyn Bridge Park', 40.7003, -73.9967], ['High Line', 40.748, -74.0048],
].map(([label, lat, lon, ...more]) => ({ label, lat, lon, names: [label, ...more].map(streetName) }));

const NICKNAMES = {
  uws: 137, ues: 140, les: 109, fidi: 104, 'bed-stuy': 310, 'hells kitchen': 152, stuytown: 106, gramercy: 113, seaport: 114, 'financial district': 104,
};

const AMENITIES = [
  ['laundry_in_unit', /\b(?:in[- ]unit (?:laundry|washer(?:\s*(?:\/|and|&)\s*dryer)?)|(?:laundry|washer(?:\s*(?:\/|and|&)\s*dryer)?|w\/d) in[- ](?:the )?unit|washer\s*(?:\/|and|&)\s*dryer|w\/d)\b/gi],
  ['laundry_building', /\blaundry(?: room)?(?: in (?:the )?building)?\b/gi],
  ['elevator', /\belevator\b/gi], ['doorman', /\bdoorman\b/gi], ['dishwasher', /\bdishwasher\b/gi],
  ['outdoor_space', /\b(?:(?:private )?outdoor space|balcony|terrace|patio|backyard)\b/gi],
  ['pets', /\b(?:pets?(?:[- ](?:friendly|allowed|ok))?|(?:a |my |our )?(?:dog|cat)s?(?:[- ]friendly)?)\b/gi],
  ['gym', /\b(?:gym|fitness (?:room|center))\b/gi],
];

// Words that say what counts most, without a number to hold a home against.
const FIRST = [
  ['sunlight', 'light', 'More sun', /\b(?:(?:lots of|plenty of|a lot of|as much|good|great) (?:natural |direct )?(?:light|sun|sunlight|sunshine|daylight)|sunny|sun[- ]filled|sunlight|sunshine|natural light|bright|sun|daylight)\b/gi],
  ['subway', 'train', 'By the subway', /\b(?:near|close to|next to|by) (?:the |a )?(?:subway|train)\b/gi],
  ['travel', 'train', 'Short trips', /\b(?:(?:short|quick|easy) (?:commutes?|trips?)|(?:no|hate|avoid) long (?:commutes?|trips?))\b/gi],
  ['size', 'space', 'More space', /\b(?:big|large|spacious|roomy)\b(?! windows?)/gi],
  ['price', 'cost', 'Lower rent', /\b(?:cheap(?:est|er)?|low(?:est|er)? rent|affordable)\b/gi],
  ['floor', 'window', 'Higher up', /\bhigh(?:er)?[- ]floor\b/gi],
  ['deal', 'cost', 'Free months', /\bfree (?:months?|rent)\b/gi],
  ['views', 'eye', 'Better view', /\b(?:(?:great|good|nice|open) )?views?\b/gi],
  ['windows', 'window', 'Big windows', /\b(?:big|large|huge) windows?\b/gi],
  ['renovation', 'ready', 'Renovated', /\b(?:(?:newly |just )?renovated|modern|brand new)\b/gi],
];

const NOT = /\b(?:no|not|without|don'?t (?:need|want|care about)|never)\s+(?:an?\s+|the\s+|any\s+)?$/i;
const MAYBE = /\b(?:if possible|ideally|preferably|nice to have|would be nice|maybe)\b/i;

// The longest run of words from the start of `words` that names one known place.
export function placeIn(words, { stations = [], neighborhoods = [], addresses = null }) {
  const list = [...words.matchAll(/[^\s]+/g)].slice(0, 7);
  for (let n = list.length; n > 0; n -= 1) {
    const end = list[n - 1].index + list[n - 1][0].length;
    const typed = words.slice(0, end).replace(/[^\w)]+$/, '');
    const key = streetName(typed);
    if (key.length < 3) continue;
    const known = LANDMARKS.find((l) => l.names.includes(key));
    if (known) return { label: known.label, lat: known.lat, lon: known.lon, length: typed.length };
    const hood = neighborhoods.find((a) => streetName(a.name) === key);
    if (hood) return { label: hood.name, lat: hood.lat, lon: hood.lon, length: typed.length };
    const stops = stations.filter((st) => [st.name, ...st.name.split(/[-/]/)].some((name) => streetName(name) === key));
    if (stops.length && stops.every((st) => metresBetween(st, stops[0]) < NEAR_M)) {
      return { label: typed.replace(/(^|\s)[a-z]/g, (c) => c.toUpperCase()), lat: stops[0].lat, lon: stops[0].lon, length: typed.length };
    }
    if (/^\d+\S*\s+\S/.test(typed) && addresses) {
      const [hit] = findPlaces(typed, { addresses }, 1);
      const street = (text) => streetName(text.replace(/^\d+\S*\s+/, ''));
      if (hit && street(hit.label) === street(typed)) return { label: hit.label, lat: hit.lat, lon: hit.lon, length: typed.length };
    }
  }
  return null;
}

// text -> the parts of it that are filters: [{key, at: [from, to], icon, text, lens?, needs?, limits?, weights?, place?, areas?, without?}]
export function readWishes(text, { areas, places = [], unjudged = [], today = new Date(), ...map }) {
  const parts = [];
  let left = text;
  const add = (index, length, part) => {
    left = left.slice(0, index) + '\u0001'.repeat(length) + left.slice(index + length);
    parts.push({ ...part, at: [index, index + length] });
  };
  const each = (pattern, take) => {
    for (const m of left.matchAll(pattern)) if (!left.slice(m.index, m.index + m[0].length).includes('\u0001')) take(m);
  };
  const trimmed = (m) => m[0].replace(/\s+$/, '').length;
  const denied = (m) => NOT.test(left.slice(Math.max(0, m.index - 26), m.index));
  const clause = (m) => {
    const from = Math.max(...[',', '.', ';', '\n'].map((c) => text.lastIndexOf(c, m.index))) + 1;
    const to = /[,.;\n]/.exec(text.slice(m.index + m[0].length));
    return text.slice(from, to ? m.index + m[0].length + to.index : undefined);
  };

  // Where the days are spent.
  const JOB = { school: 'School', campus: 'School', study: 'School', class: 'School', gym: 'Gym' };
  each(/\b(?:my\s+)?(work|office|job|school|campus|study|class)\s+(?:is\s+)?(?:in|at|near|on|by)\s+(?:the\s+)?/gi, (m) => {
    const place = placeIn(left.slice(m.index + m[0].length), map);
    const label = JOB[m[1].toLowerCase()] || 'Work';
    if (place) add(m.index, m[0].length + place.length, { key: 'place', icon: 'location', lens: 'trip', text: `${label}: ${place.label}`, place: { label, lat: place.lat, lon: place.lon } });
  });
  const spots = [...parts.map((p) => p.place), ...places];

  each(new RegExp(`\\b(?:(?:within|under|at most|up to|less than|max)\\s+)?(?:a\\s+)?(${N})\\s*-?\\s*min(?:ute)?s?\\.?(?:\\s+or less)?(?:\\s+walk(?:ing)?)?\\s+(?:to|from|of)\\s+(?:the\\s+|a\\s+)?(?:subway|train|metro)\\b`, 'gi'), (m) => {
    const n = number(m[1]);
    if (n >= 1 && n <= 20) add(m.index, m[0].length, { key: 'walk', icon: 'walk', text: `${n} min to the subway`, limits: { max_walk_min: n } });
  });
  each(new RegExp(`\\b(?:subway|train)\\b[^,.;]{0,24}?\\b(${N})\\s*min(?:ute)?s?(?:\\s+away)?(?:\\s+(?:at most|or less|max))?(?!\\w)`, 'gi'), (m) => {
    const n = number(m[1]);
    if (n >= 1 && n <= 20 && !parts.some((p) => p.key === 'walk')) add(m.index, m[0].length, { key: 'walk', icon: 'walk', text: `${n} min to the subway`, limits: { max_walk_min: n } });
  });
  each(new RegExp(`\\b(?:(?:within|under|at most|up to|less than|max)\\s+)?(?:an?\\s+)?(${N})\\s*-?\\s*min(?:ute)?s?\\.?(?:\\s+or less)?(?:\\s+(?:by (?:subway|train)|commute|trip|ride|subway ride|train ride|door to door|away))*\\s+(?:to|from|of)\\s+(?:the\\s+)?`, 'gi'), (m) => {
    const n = number(m[1]);
    if (n < 1 || n > 90) return;
    const after = left.slice(m.index + m[0].length);
    const mine = /^(?:my\s+)?(work|office|job|school|campus|gym)\b/i.exec(after);
    if (mine) {
      const label = JOB[mine[1].toLowerCase()] || 'Work';
      const here = spots.find((p) => p?.label === label);
      add(m.index, m[0].length + mine[0].length, { key: 'trip', icon: 'train', lens: 'trip', text: `${n} min to ${label}`, ...(here ? { limits: { max_travel_min: n } } : { needs: label }) });
      return;
    }
    const place = placeIn(after, map);
    if (!place && /^\w/.test(after)) add(m.index, m[0].length, { key: 'trip', icon: 'train', lens: 'trip', text: `${n} min to`, needs: 'Work' }); // "86th St" is four stations.
    if (place) add(m.index, m[0].length + place.length, { key: 'trip', icon: 'train', lens: 'trip', text: `${n} min to ${place.label}`, limits: { max_travel_min: n }, place: { label: place.label, lat: place.lat, lon: place.lon } });
  });

  each(new RegExp(`\\b(?:(?:at least|more than|over|min(?:imum)?)\\s+)?(${N})\\s*\\+?\\s*(?:h|hrs?|hours?)(?:\\s+or more)?\\s+(?:of\\s+)?(?:direct\\s+|real\\s+|natural\\s+)?(?:sun|sunlight|sunshine|daylight|light)\\b(?:\\s+(?:a|per|every|each)\\s+day)?`, 'gi'), (m) => {
    const n = number(m[1]);
    if (n > 0 && n <= 8) add(m.index, m[0].length, { key: 'sun', icon: 'light', lens: 'sun', text: `${n}+ h of sun`, limits: { sun_min: n } });
  });

  each(/\b(\d,\d{3}|\d{3,4})\s*\+?\s*(?:sq\.?\s*(?:ft|feet)\.?|square feet|ft²|sqft|sf)(?!\w)/gi, (m) => {
    const n = dollars(m[1]);
    add(m.index, m[0].length, { key: 'size', icon: 'space', text: `${n.toLocaleString('en-US')}+ ft²`, limits: { sqft_min: n } });
  });

  // Bedrooms: "studio or one-bedroom", "2 or 3 bedrooms", "2+ beds", "at least two bedrooms".
  const BED = '(?:bed(?:room)?s?|brs?|bdrms?|bds?)';
  each(new RegExp(`\\b(at least\\s+)?(?:(studio|${N})\\s*(?:or|to|-|–)\\s*)?(${N})\\s*(\\+|or more)?\\s*-?\\s*${BED}(\\s+or more)?(?!\\w)`, 'gi'), (m) => {
    const high = Math.min(4, number(m[3]));
    const low = m[2] ? (/studio/i.test(m[2]) ? 0 : number(m[2])) : high;
    if (!Number.isInteger(low) || !Number.isInteger(high) || low > high || high < 0) return;
    const open = Boolean(m[1] || m[4] || m[5]) || high === 4;
    const beds = `${high} bed${high === 1 ? '' : 's'}`;
    const words = open ? `${low}+ beds` : low === high ? beds : `${low || 'Studio'} ${high - low === 1 ? 'or' : 'to'} ${beds}`;
    add(m.index, m[0].length, { key: 'beds', icon: 'bed', text: words, limits: { beds_min: low, beds_max: open ? 4 : high } });
  });
  each(/\bsecond bedroom\b/gi, (m) => add(m.index, m[0].length, { key: 'beds', icon: 'bed', text: '2+ beds', limits: { beds_min: 2, beds_max: 4 } }));
  each(/\bstudios?\b/gi, (m) => !denied(m) && add(m.index, m[0].length, { key: 'beds', icon: 'bed', text: 'Studio', limits: { beds_min: 0, beds_max: 0 } }));
  each(new RegExp(`\\b(${N})\\s*\\+?\\s*-?\\s*bath(?:room)?s?\\b`, 'gi'), (m) => {
    const n = number(m[1]);
    if (n >= 1 && n <= 3) add(m.index, m[0].length, { key: 'baths', icon: 'space', text: `${n}+ bath${n === 1 ? '' : 's'}`, limits: { baths_min: n } });
  });

  each(/\b(?:rents?\s+)?(?:(?:at most|up to|at least|no more than)\s+)?(\d{1,2})\s?%\s+(under|below|over|above|more than)\s+(?:the\s+)?(?:similar (?:homes|ones|rents?)|market(?: rent)?|average)\b/gi, (m) => {
    const n = Number(m[1]) * (/under|below/i.test(m[2]) ? -1 : 1);
    if (Math.abs(n) <= 40) add(m.index, m[0].length, { key: 'fair', icon: 'fair', lens: 'rent', text: n ? `${Math.abs(n)}% ${n < 0 ? 'under' : 'over'} similar` : 'Fair rent', limits: { fair_max: n } });
  });
  each(/\b(?:(?:at |a |for )?(?:a )?fair(?:ly)?[- ]?(?:rent|priced?)|not over-?priced|(?:at or )?(?:below|under) (?:the )?market(?: rent| rate| price)?)\b/gi, (m) => {
    add(m.index, m[0].length, { key: 'fair', icon: 'fair', lens: 'rent', text: 'Fair rent', limits: { fair_max: 0 } });
  });

  // Rent. A bare "$5,000" is the most someone would pay.
  const SUM = '\\$\\s?\\d+(?:,\\d{3})*(?:\\.\\d+)?k?|\\d+,\\d{3}|\\d{4,}|\\d+(?:\\.\\d+)?k';
  const rent = (value) => value >= 500 && value <= TOP_RENT;
  each(new RegExp(`\\b(?:between\\s+|from\\s+)?(${SUM})\\s*(?:-|–|to|and)\\s*(${SUM})(?![\\w])`.replace('\\b(?:between', '(?<!\\w)(?:between'), 'gi'), (m) => {
    const [low, high] = [dollars(m[1]), dollars(m[2])];
    if (rent(low) && rent(high) && low < high) add(m.index, trimmed(m), { key: 'rent', icon: 'cost', text: `${money(low)} to ${money(high)}`, limits: { price_min: low, price_max: high, no_budget: false } });
  });
  each(new RegExp(`(?<!\\w)(over|above|more than|at least)\\s+(${SUM})(?!\\w)`, 'gi'), (m) => {
    const n = dollars(m[2]);
    if (rent(n)) add(m.index, m[0].length, { key: 'rent_min', icon: 'cost', text: `${money(n)} or more`, limits: { price_min: n } });
  });
  each(new RegExp(`(?<!\\w)(?:(?:under|below|less than|up to|at most|no more than|max(?:imum)?(?: of)?|budget(?: of| is|:)?)\\s+)?(${SUM})(?:\\s+(?:or less|max|tops|a month|per month|rent))?(?!\\w)`, 'gi'), (m) => {
    const n = dollars(m[1]);
    if (rent(n) && !parts.some((p) => p.key === 'rent')) add(m.index, m[0].length, { key: 'rent', icon: 'cost', text: `Up to ${money(n)}`, limits: { price_max: n, no_budget: false } });
  });

  each(/\b(?:not (?:on )?(?:the )?(?:ground|first) floor|no (?:ground|first) floor|no basements?)\b/gi, (m) => {
    add(m.index, m[0].length, { key: 'ground', icon: 'window', text: 'Not ground floor', limits: { no_ground_floor: true } });
  });
  for (const [id, pattern] of AMENITIES) {
    each(pattern, (m) => {
      if (denied(m) || MAYBE.test(clause(m)) || parts.some((p) => p.key === id)) return;
      add(m.index, m[0].length, { key: id, icon: 'check', text: AMENITY_LABELS[id], need: id });
    });
  }

  // When. A month alone is that whole month.
  const dated = (m, month, day) => {
    const at = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
    const date = new Date(today.getFullYear(), at, day ? Number(day) : 1);
    if (date.getMonth() !== at) return null;
    if (new Date(date.getFullYear(), at + 1, 0) < today) date.setFullYear(date.getFullYear() + 1);
    return date;
  };
  const DAY = '(?:\\s+(\\d{1,2})(?:st|nd|rd|th)?)?';
  each(new RegExp(`\\b(?:move[- ]?in\\s+)?(?:by|before)\\s+${MONTH}${DAY}\\b`, 'gi'), (m) => {
    const date = dated(m, m[1], m[2]);
    if (!date) return;
    const by = iso(m[2] ? date : new Date(date.getFullYear(), date.getMonth() + 1, 0));
    add(m.index, m[0].length, { key: 'when', icon: 'calendar', text: `Move in by ${said(by)}`, limits: { move_in_from: iso(today), move_in_by: by } });
  });
  each(new RegExp(`\\b(?:mov(?:e|ing)[- ]?in(?:\\s+(?:in|on|from|around))?|from|starting(?:\\s+in)?|available(?:\\s+(?:in|from|on))?|in)\\s+${MONTH}${DAY}\\b`, 'gi'), (m) => {
    const date = dated(m, m[1], m[2]);
    if (!date || parts.some((p) => p.key === 'when')) return;
    const from = iso(date);
    const by = iso(m[2] ? new Date(date.getFullYear(), date.getMonth(), date.getDate() + WINDOW_DAYS) : new Date(date.getFullYear(), date.getMonth() + 1, 0));
    add(m.index, m[0].length, { key: 'when', icon: 'calendar', text: `Move in ${said(from)} to ${said(by)}`, limits: { move_in_from: from, move_in_by: by } });
  });

  for (const [id, sign, words, pattern] of FIRST) {
    if (unjudged.includes(id)) continue;
    each(pattern, (m) => {
      if (denied(m) || parts.some((p) => p.key === `first:${id}`)) return;
      add(m.index, m[0].length, { key: `first:${id}`, icon: sign, text: words, lens: { sunlight: 'sun', travel: 'trip', price: 'rent' }[id], weights: { [id]: 10 } });
    });
  }

  each(/\b(?:near|close to|next to|around|by)\s+(?:the\s+)?/gi, (m) => {
    const place = placeIn(left.slice(m.index + m[0].length), map);
    if (place) add(m.index, m[0].length + place.length, { key: 'near', icon: 'location', lens: 'trip', text: `Close to ${place.label}`, weights: { travel: 10 }, place: { label: place.label, lat: place.lat, lon: place.lon } });
  });

  if (areas) {
    const names = [...areas.byId.values()].filter((a) => ['Manhattan', 'Brooklyn'].includes(a.borough || a.name) && a.name.length > 3).map((a) => [a.name, a.id])
      .concat(Object.entries(NICKNAMES).filter(([, id]) => areas.byId.has(id))).sort((a, b) => b[0].length - a[0].length);
    for (const [name, id] of names) {
      const loose = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]?").replace(/[- ]/g, '[- ]');
      each(new RegExp(`(?:\\b(?:in|the|in the)\\s+)?(?<![\\w])${loose}(?!\\w)`, 'gi'), (m) => {
        const out = /\b(?:not|no|avoid|except|but not|never|nothing)\s+(?:in\s+)?(?:the\s+)?$/i.test(left.slice(Math.max(0, m.index - 20), m.index));
        if (!parts.some((p) => p.area === id)) add(m.index, m[0].length, { key: `area:${id}`, icon: out ? 'close' : 'location', text: out ? `Not ${areas.byId.get(id).name}` : areas.byId.get(id).name, area: id, out });
      });
    }
  }
  return parts.sort((a, b) => a.at[0] - b.at[0]);
}

// The settings the parts ask for, over what is set now: {limits: {}, weights: {}, places?}
export function wishesToSettings(parts, { limits, areas }) {
  const out = { limits: {}, weights: {} };
  for (const part of parts) {
    Object.assign(out.limits, part.limits);
    Object.assign(out.weights, part.weights);
  }
  const { price_min: low = limits.price_min, price_max: high = limits.price_max } = out.limits;
  if (low > high) Object.assign(out.limits, 'price_max' in out.limits ? { price_min: 0 } : { price_max: TOP_LIMIT });
  const needs = parts.filter((p) => p.need).map((p) => p.need);
  if (needs.length) out.limits.must_have = [...new Set([...(limits.must_have || []), ...needs])];
  const chosen = parts.filter((p) => p.area && !p.out).map((p) => p.area);
  const without = parts.filter((p) => p.area && p.out).map((p) => p.area);
  if (chosen.length || without.length) out.limits.areas = without.reduce((list, id) => areas.leaveOut(list, id), chosen.length ? chosen : limits.areas);
  const places = parts.filter((p) => p.place).map((p) => p.place);
  if (places.length) out.places = places.slice(0, 3).map((p, i) => ({ id: `said-${i}`, ...p }));
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Lays the parts over the state, and takes back what an earlier version of the sentence had set, unless it was changed by
// hand since. `held` is what the last call returned. Gives {patch, held}.
export function layWishes(parts, state, held = new Map()) {
  const before = (id) => (held.has(id) ? held.get(id).was : valueAt(state, id));
  const limits = { ...state.limits };
  for (const [id, { was }] of held) if (id.startsWith('limits.')) limits[id.slice(7)] = was;
  const wanted = wishesToSettings(parts, { limits, areas: state.areas });
  const next = new Map([...Object.entries(wanted.limits).map(([k, v]) => [`limits.${k}`, v]), ...Object.entries(wanted.weights).map(([k, v]) => [`weights.${k}`, v]),
    ...(wanted.places ? [['places', wanted.places]] : [])]);
  const out = { limits: { ...state.limits }, weights: { ...state.weights }, places: state.places };
  const put = (id, value) => {
    if (id === 'places') out.places = value;
    else out[id.split('.')[0]][id.slice(id.indexOf('.') + 1)] = value;
  };
  const now = new Map();
  for (const [id, { was, set }] of held) if (!next.has(id) && same(valueAt(state, id), set)) put(id, was);
  for (const [id, value] of next) {
    now.set(id, { was: before(id), set: value });
    put(id, value);
  }
  const patch = {};
  for (const key of ['limits', 'weights', 'places']) if (!same(out[key], state[key])) patch[key] = out[key];
  return { patch, held: now };
}
function valueAt(state, id) {
  return id === 'places' ? state.places : state[id.split('.')[0]][id.slice(id.indexOf('.') + 1)];
}
