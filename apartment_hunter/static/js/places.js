// Finds an address, a subway station or a neighborhood from what the renter types, with no map service.

import { insideRing, toLatLon, toXY } from './geo.js';

const NEAR_NUMBER = 40; // How far a known house number may be from the typed one.
const APART = 600; // Metres. Further than this, one street name means two different streets.

// Each group is one word, canonical form first. A typed word may be the start of any of them.
const SAME = [
  ['st', 'street', 'saint'], ['av', 'ave', 'avenue', 'avnue'], ['e', 'east'], ['w', 'west'], ['n', 'north'],
  ['s', 'south'], ['pl', 'place'], ['sq', 'square'], ['blvd', 'boulevard'], ['rd', 'road'], ['dr', 'drive'],
  ['ln', 'lane'], ['ter', 'terrace'], ['pkwy', 'parkway'], ['ct', 'court'], ['hwy', 'highway'], ['wash', 'washington'],
  ...['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth']
    .map((word, i) => [String(i + 1), word]),
];
const FORMS = new Map(SAME.flatMap((group) => group.map((word) => [word, group])));
// A house number is never read from "5 av" or "72 st", where nothing but the kind of street follows.
const KINDS = new Set(SAME.slice(0, 16).filter((g) => !['e', 'w', 'n', 's'].includes(g[0])).flat()
  .concat('th', 'nd', 'rd'));

const GLUED = /^(\w{3,}?)(street|avenue|square|place|boulevard)$/;

function words(text) {
  return String(text ?? '').toLowerCase()
    .replace(/['’]/g, '')
    .replace(/(\d)(?:st|nd|rd|th)(?=$|[^a-z]|av|st)/g, '$1 ')
    .replace(/(\d)(?=[a-z])|([a-z])(?=\d)/g, '$1$2 ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .flatMap((word) => GLUED.exec(word)?.slice(1) ?? [word]);
}

function keyOf(name) {
  const forms = words(name).map((word) => FORMS.get(word) ?? [word]);
  const raw = words(name);
  // "stmarkspl", "stmarksplace" and the name as written; and the same from every later word on.
  const spell = (from) => [...new Set([0, 1, 2].map((v) => forms.slice(from).map((f) => f[Math.min(v, f.length - 1)])
    .join('')).concat(raw.slice(from).join('')))];
  return { forms, squash: spell(0), later: forms.flatMap((_, i) => (i ? spell(i) : [])) };
}

// One letter wrong, missing, extra or swapped with its neighbour.
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

// 0 the whole word, 1 its start, 3 a typing error; 9 no match.
function wordScore(typed, forms, last) {
  if (forms.includes(typed)) return 0;
  const number = typed >= '0' && typed <= '9~';
  if ((last || !number) && forms.some((f) => f.startsWith(typed))) return 1;
  if (typed.length > 3 && !number) { // The name's word has more than 4 letters; one may be missing.
    const n = typed.length;
    if (forms.some((f) => f.length > 4 && (oneOff(typed, f) || oneOff(typed, f.slice(0, n))
      || oneOff(typed, f.slice(0, n + 1)) || oneOff(typed, f.slice(0, n - 1))))) return 3;
  }
  return 9;
}

// How well the typed words name this key: {tier, exact}, lower tier first; null when they do not.
function match(query, key, anyOrder) {
  const { list, squash } = query;
  const n = list.length;
  if (key.squash.includes(squash)) return { tier: 0, exact: n };
  if (n <= key.forms.length) {
    let exact = 0;
    let i = 0;
    for (; i < n; i += 1) {
      const score = wordScore(list[i], key.forms[i], i === n - 1);
      if (score > 1) break;
      if (score === 0) exact += 1;
    }
    if (i === n) return { tier: exact === key.forms.length ? 0 : 1, exact };
  }
  if (key.squash.some((s) => s.startsWith(squash))) return { tier: 1, exact: 0 };

  const used = new Set();
  let tier = 2;
  let exact = 0;
  let from = 0;
  for (let i = 0; i < n; i += 1) {
    let best = 9;
    let at = -1;
    for (let k = anyOrder ? 0 : from; k < key.forms.length && best > 0; k += 1) {
      if (used.has(k)) continue;
      const score = wordScore(list[i], key.forms[k], i === n - 1);
      if (score < best) {
        best = score;
        at = k;
      }
    }
    if (at < 0) {
      return squash.length > 3 && key.later.some((s) => s.startsWith(squash)) ? { tier: 2, exact: 0 } : null;
    }
    used.add(at);
    from = at + 1;
    if (best === 3) tier = 3;
    if (best === 0) exact += 1;
  }
  return { tier, exact };
}

const queryOf = (list) => ({ list, squash: list.join('') });

// The one spelling of a street that all its spellings share: "East Ninth Street" and "E 9th St" are one.
export const streetName = (name) => keyOf(name).forms.map((f) => f[0]).join(' ');

// Streets: one entry per name as typed ("Fifth Av" and "5th Av" are one), numbers decoded only when asked for.
export function parseAddresses(json) {
  const table = typeof json === 'string' ? JSON.parse(json) : json;
  const byName = new Map();
  for (const [name, flat] of Object.entries(table)) {
    const plain = name.replace(/^1\/2\s+/, '');
    const id = streetName(plain);
    let street = byName.get(id);
    if (!street) byName.set(id, (street = { name: plain, key: null, parts: [], count: 0, biggest: 0, rows: null }));
    street.parts.push(flat);
    street.count += flat.length / 3;
    if (flat.length > street.biggest && plain === name) {
      street.biggest = flat.length;
      street.name = plain; // The most used spelling is the label.
    }
  }
  return { streets: [...byName.values()] };
}

function rowsOf(street) {
  if (!street.rows) {
    street.rows = [];
    for (const flat of street.parts) {
      let number = 0;
      let x = 0;
      let y = 0;
      for (let i = 0; i < flat.length; i += 3) {
        number += flat[i];
        x += flat[i + 1];
        y += flat[i + 2];
        street.rows.push({ number, x, y });
      }
    }
  }
  return street.rows;
}

// The known numbers on the same side nearest to the typed one, one for each place the street runs.
function nearest(street, number) {
  const found = [];
  for (const row of rowsOf(street)) {
    const off = Math.abs(row.number - number);
    if (off <= NEAR_NUMBER && off % 2 === 0) found.push({ ...row, off });
  }
  found.sort((a, b) => a.off - b.off || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
  const spots = [];
  const seen = []; // Every number of a place already answered, so a long run of them stays one place.
  for (const row of found) {
    const close = (s) => Math.hypot(s.x - row.x, s.y - row.y) < APART;
    if (!seen.some(close)) spots.push(row);
    seen.push(row);
  }
  return spots;
}

// Where to show a street with no number: the middle of each separate stretch, the one nearer Manhattan first.
function stretchesOf(street) {
  const cells = new Map();
  for (const row of rowsOf(street)) {
    const id = `${Math.floor(row.x / APART)},${Math.floor(row.y / APART)}`;
    if (!cells.has(id)) cells.set(id, []);
    cells.get(id).push(row);
  }
  const groups = [];
  for (const id of [...cells.keys()]) {
    if (!cells.has(id)) continue;
    const group = [];
    const queue = [id];
    const take = (next) => {
      group.push(...cells.get(next));
      cells.delete(next);
    };
    take(id);
    while (queue.length) {
      const [cx, cy] = queue.pop().split(',').map(Number);
      for (let x = cx - 1; x <= cx + 1; x += 1) {
        for (let y = cy - 1; y <= cy + 1; y += 1) {
          const next = `${x},${y}`;
          if (!cells.has(next)) continue;
          take(next);
          queue.push(next);
        }
      }
    }
    groups.push(group);
  }
  const most = Math.max(...groups.map((g) => g.length));
  const middle = (rows) => {
    const median = (key) => rows.map((r) => r[key]).sort((a, b) => a - b)[rows.length >> 1];
    const x = median('x');
    const y = median('y');
    return rows.reduce((best, r) => (Math.hypot(r.x - x, r.y - y) < Math.hypot(best.x - x, best.y - y) ? r : best));
  };
  return groups.filter((g) => g.length >= most / 4).sort((a, b) => b.length - a.length).slice(0, 2).map(middle)
    .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
}

const cached = new WeakMap(); // Keys and outlines of the station and neighborhood lists.

function keyed(list) {
  if (!cached.has(list)) cached.set(list, list.map((item) => ({ item, key: keyOf(item.name) })));
  return cached.get(list);
}

function neighborhoodAt(neighborhoods, x, y) {
  let inside = null;
  for (const hood of neighborhoods) {
    if (insideRing(x, y, hood.ring) && (!inside || hood.level > inside.level)) inside = hood;
  }
  if (inside) return inside.name;
  let name = '';
  let least = 1200;
  for (const hood of neighborhoods) {
    const [hx, hy] = toXY(hood.lat, hood.lon);
    const d = Math.hypot(hx - x, hy - y);
    if (d < least) {
      least = d;
      name = hood.name;
    }
  }
  return name;
}

const AREA = 0;
const STATION = 1;
const ADDRESS = 2;

export function findPlaces(query, { addresses, stations = [], neighborhoods = [] }, limit = 6) {
  const typed = String(query ?? '').trim();
  const whole = queryOf(words(typed));
  if (!whole.list.length) return [];

  const hits = [];
  for (const [kind, list] of [[AREA, neighborhoods], [STATION, stations]]) {
    for (const { item, key } of keyed(list)) {
      const found = match(whole, key, true);
      if (found) hits.push({ ...found, kind, item, size: item.name.length });
    }
  }
  const numbered = /^(\d+)(?:-(\d+))?[a-z]?\s+(.+)$/i.exec(typed);
  let rest = numbered && queryOf(words(numbered[3]));
  if (rest && (!rest.list.length || rest.list.every((w) => KINDS.has(w)))) rest = null;
  for (const street of addresses?.streets ?? []) {
    street.key ??= keyOf(street.name);
    const found = match(whole, street.key, false);
    if (found) hits.push({ ...found, kind: ADDRESS, street, size: -street.count });
    const onStreet = rest && match(rest, street.key, false);
    if (onStreet) hits.push({ ...onStreet, kind: ADDRESS, street, size: -street.count, numbered: true });
  }
  // Typing errors are only worth guessing at when nothing matches as typed.
  const sure = hits.some((hit) => hit.tier < 2);
  const kept = sure ? hits.filter((hit) => hit.tier < 3) : hits;
  kept.sort((a, b) => a.tier - b.tier || b.exact - a.exact || a.kind - b.kind || a.size - b.size);

  const out = [];
  const place = (kind, label, detail, x, y) => {
    const [lat, lon] = toLatLon(x, y);
    out.push({ kind, label, detail, lat, lon });
  };
  for (const hit of kept) {
    if (out.length >= limit) break;
    if (hit.kind === STATION) {
      const { name, lines, lat, lon } = hit.item;
      out.push({ kind: 'station', label: name, detail: '', lines, lat, lon });
    } else if (hit.kind === AREA) {
      const { name, lat, lon } = hit.item;
      out.push({ kind: 'area', label: name, detail: '', lat, lon });
    } else if (hit.numbered) {
      const [, first, second] = numbered;
      const number = second ? Number(first) * 100 + Number(second) : Number(first);
      const label = `${second ? `${first}-${second}` : first} ${hit.street.name}`;
      for (const { x, y } of nearest(hit.street, number)) {
        place('address', label, neighborhoodAt(neighborhoods, x, y), x, y);
      }
    } else {
      for (const { x, y } of stretchesOf(hit.street)) {
        place('address', hit.street.name, neighborhoodAt(neighborhoods, x, y), x, y);
      }
    }
  }
  return out.slice(0, limit);
}
