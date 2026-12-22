// Turns the homes the renter kept into one visiting day, and writes it as a message or a calendar file.

import { isNum } from './geo.js';
import { DAY_FROM, STEP, STEPS, sunTable, utcOffset } from './sun.js';

const UNKNOWN_MIN = 60;
const EXACT_UP_TO = 8;
const SLACK = 0.12; // An order this much longer than the shortest may win by seeing more homes in the sun,
const SLACK_MIN = 6; // or this many minutes longer, whichever is more.
const SHORTEST_SUN = 20;

export function clock(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'am' : 'pm'}`;
}

// The times direct sun comes in, as [from, to] minutes on that date's clock. `lit` is litTable's output, or one day of it.
export function sunnyTimes(lit, year, month, day) {
  const wanted = Date.UTC(year, month, day);
  let row = 0;
  let least = Infinity;
  let shift = 0;
  sunTable().days.forEach(([m, d], i) => {
    for (const y of [year - 1, year, year + 1]) {
      const apart = Math.abs(Date.UTC(y, m, d) - wanted);
      if (apart < least) {
        least = apart;
        row = i;
        shift = utcOffset(y, m, d) - utcOffset(year, month, day); // The clocks may have changed in between.
      }
    }
  });
  const from = lit.length === STEPS ? 0 : row * STEPS;
  const ranges = [];
  for (let i = 0; i < STEPS; i += 1) {
    if (!(lit[from + i] >= 0.5)) continue;
    const start = DAY_FROM + i * STEP + shift;
    const last = ranges[ranges.length - 1];
    if (last && start - last[1] <= STEP) last[1] = start + STEP;
    else ranges.push([start, start + STEP]);
  }
  return ranges.filter(([a, b]) => b - a >= SHORTEST_SUN);
}

const ceil5 = (minutes) => Math.ceil(minutes / 5 - 1e-9) * 5;
const overlap = (range, a, b) => Math.min(range[1], b) - Math.max(range[0], a);

function sunDuring(ranges, arrive, leave) {
  if (!ranges) return { sun: null, sunAt: null };
  const lit = ranges.reduce((sum, r) => sum + Math.max(0, overlap(r, arrive, leave)), 0);
  // The range this visit meets, else the closest one, so the renter can see what was missed.
  const sunAt = ranges.reduce((best, r) => (!best || overlap(r, arrive, leave) > overlap(best, arrive, leave) ? r : best), null);
  return { sun: lit >= (leave - arrive) / 2 && lit > 0 ? 'in' : 'out', sunAt };
}

export function planVisits(homes, { date, start = 10 * 60, visit = 25, from = null, travel, sunny }) {
  const n = homes.length;
  const ask = (a, b) => {
    const found = travel(a, b);
    return found && isNum(found.minutes)
      ? { minutes: found.minutes, legs: found.legs ?? [], unknown: false }
      : { minutes: UNKNOWN_MIN, legs: [], unknown: true };
  };
  // legs[a + 1][b]: from home a (or from `from` when a is -1) to home b.
  const legs = [-1, ...homes.keys()].map((a) => {
    const origin = a < 0 ? from : homes[a];
    return homes.map((home, b) => (origin && a !== b ? ask(origin, home) : null));
  });
  const light = homes.map((home) => sunny?.(home, date) ?? null);

  const total = (order) => order.reduce((sum, b, i) => sum + (legs[(i ? order[i - 1] : -1) + 1][b]?.minutes ?? 0), 0);
  const walk = (order) => {
    let time = start;
    return order.map((b, i) => {
      const trip = legs[(i ? order[i - 1] : -1) + 1][b];
      const arrive = ceil5(time + (trip?.minutes ?? 0));
      time = arrive + visit;
      return { home: homes[b], arrive, leave: time, trip, ...sunDuring(light[b], arrive, time) };
    });
  };
  const measure = (order) => {
    const stops = walk(order);
    return { order, travel: total(order), sun: stops.filter((s) => s.sun === 'in').length, end: stops[n - 1]?.leave ?? start };
  };
  const limitOver = (best) => best + Math.max(SLACK_MIN, SLACK * best) + 1e-9;
  const better = (a, b) => a.sun - b.sun || b.travel - a.travel || b.end - a.end;

  const order = n > EXACT_UP_TO ? nearby() : exact();
  const stops = walk(order);
  return { stops, travelMinutes: Math.round(total(order) * 10) / 10, end: n ? stops[n - 1].leave : start };

  function exact() {
    const all = [...permutations([...homes.keys()])];
    const limit = limitOver(Math.min(...all.map(total)));
    let chosen = null;
    for (const candidate of all) {
      if (total(candidate) > limit) continue;
      const found = measure(candidate);
      if (!chosen || better(found, chosen) > 0) chosen = found;
    }
    return chosen.order;
  }

  // Nearest neighbour from every first home, then turn stretches round and move single homes while that helps.
  function nearby() {
    let shortest = null;
    for (const first of homes.keys()) {
      const path = [first];
      const left = new Set(homes.keys());
      left.delete(first);
      while (left.size) {
        const at = path[path.length - 1];
        const next = [...left].reduce((a, b) => (legs[at + 1][b].minutes < legs[at + 1][a].minutes ? b : a));
        path.push(next);
        left.delete(next);
      }
      if (!shortest || total(path) < total(shortest)) shortest = path;
    }
    shortest = improve(shortest, (a, b) => total(a) < total(b) - 1e-9);
    const limit = limitOver(total(shortest));
    return improve(shortest, (a, b) => total(a) <= limit && better(measure(a), measure(b)) > 0);
  }

  function improve(path, wins) {
    let best = path;
    for (let again = true; again;) {
      again = false;
      for (const next of neighbours(best)) {
        if (!wins(next, best)) continue;
        best = next;
        again = true;
        break;
      }
    }
    return best;
  }
}

function* neighbours(path) {
  for (let i = 0; i < path.length; i += 1) {
    for (let j = 0; j < path.length; j += 1) {
      if (i < j) yield [...path.slice(0, i), ...path.slice(i, j + 1).reverse(), ...path.slice(j + 1)];
      if (i !== j) {
        const moved = [...path];
        moved.splice(j, 0, ...moved.splice(i, 1));
        yield moved;
      }
    }
  }
}

function* permutations(items) {
  if (items.length < 2) {
    yield items;
    return;
  }
  for (const first of items) {
    for (const rest of permutations(items.filter((x) => x !== first))) yield [first, ...rest];
  }
}

// Words ------------------------------------------------------------------------------------------------------------

const nameOf = (home) => [home.street, home.unit].filter(Boolean).join(' ') || home.title || 'Home';

function rentOf(home) {
  const price = home.price_used ?? home.price;
  return isNum(price) ? `$${Math.round(price).toLocaleString('en-US')}` : null;
}

function wayOf(trip) {
  if (trip.unknown) return 'Travel time unknown';
  const rides = trip.legs.filter((leg) => leg.kind === 'ride')
    .map((leg) => `${leg.line} train from ${leg.from} to ${leg.to}`);
  const how = rides.join(', then ') || (trip.legs.length ? 'walk' : '');
  return `${Math.round(trip.minutes)} min${how && `: ${how}`}`;
}

const dayOf = (date) => new Date(`${date}T12:00:00Z`)
  .toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

export function planText(plan, { date }) {
  const lines = [dayOf(date), ''];
  for (const { home, arrive, trip } of plan.stops) {
    if (trip) lines.push(wayOf(trip));
    lines.push(`${clock(arrive)}  ${[nameOf(home), home.area_name, rentOf(home)].filter(Boolean).join(', ')}`);
  }
  return `${lines.join('\n')}\n`;
}

// Calendar ---------------------------------------------------------------------------------------------------------

const ZONE = [
  'BEGIN:VTIMEZONE', 'TZID:America/New_York',
  'BEGIN:DAYLIGHT', 'DTSTART:20070311T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'TZOFFSETFROM:-0500',
  'TZOFFSETTO:-0400', 'TZNAME:EDT', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'DTSTART:20071104T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'TZOFFSETFROM:-0400',
  'TZOFFSETTO:-0500', 'TZNAME:EST', 'END:STANDARD',
  'END:VTIMEZONE',
];

const escaped = (text) => String(text).replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n');
const stampOf = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');

// A line holds 75 bytes; a longer one goes on after a space, never cutting a character in two.
function folded(line) {
  const bytes = new TextEncoder();
  let out = '';
  let used = 0;
  for (const char of line) {
    const size = bytes.encode(char).length;
    if (used + size > 75) {
      out += '\r\n ';
      used = 1;
    }
    out += char;
    used += size;
  }
  return out;
}

// `stamp` is when the file was made (a Date or milliseconds); without it the visit's own date is used.
export function planICS(plan, { date, stamp = Date.parse(`${date}T00:00:00Z`) }) {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const local = (minutes) => stampOf(midnight + minutes * 60_000).slice(0, -1);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apartment Hunter//Visit plan//EN', 'CALSCALE:GREGORIAN',
    ...ZONE];
  for (const { home, arrive, leave, trip } of plan.stops) {
    const name = nameOf(home);
    const rent = rentOf(home);
    const url = String(home.url || '').replace(/[\r\n]/g, '');
    const notes = [trip && wayOf(trip), url].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${date}-${String(home.id).replace(/[^\w.-]/g, '-')}@apartment-hunter`,
      `DTSTAMP:${stampOf(+stamp)}`,
      `DTSTART;TZID=America/New_York:${local(arrive)}`,
      `DTEND;TZID=America/New_York:${local(leave)}`,
      `SUMMARY:${escaped(`See ${name}${rent ? ` (${rent})` : ''}`)}`,
      `LOCATION:${escaped([name, home.area_name, 'New York'].filter(Boolean).join(', '))}`,
    );
    if (isNum(home.lat) && isNum(home.lon)) lines.push(`GEO:${home.lat};${home.lon}`);
    if (notes) lines.push(`DESCRIPTION:${escaped(notes)}`);
    if (url) lines.push(`URL:${url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(folded).join('\r\n')}\r\n`;
}
