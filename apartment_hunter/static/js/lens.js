// Three things a listing does not say about a home: its hours of sun, the way to where the renter goes, and its rent
// beside similar homes. Each is a number, a colour on the city and a limit, so one control can show it and set it.

import { isNum } from './geo.js';
import { ANY_RENT } from './rank.js';

const mix = (a, b, t) => `#${[1, 3, 5].map((i) => {
  const [p, q] = [a, b].map((c) => parseInt(c.slice(i, i + 2), 16));
  return Math.round(p + (q - p) * t).toString(16).padStart(2, '0');
}).join('')}`;
// stops: [[value, colour], ...] in order.
const ramp = (stops) => (value) => {
  const i = stops.findIndex(([at]) => value <= at);
  if (i < 0) return stops[stops.length - 1][1];
  if (i === 0) return stops[0][1];
  const [[from, a], [to, b]] = [stops[i - 1], stops[i]];
  return mix(a, b, (value - from) / (to - from));
};

// Stronger is better for sun and trips. Rent has a middle: grey is what similar homes ask, blue is under it.
const SUN = [[0, '#f1e3b4'], [2, '#ffd257'], [5, '#f0a000'], [8, '#b86200']];
const TRIP = [[10, '#0d3f8a'], [25, '#2f74cc'], [40, '#8fb7e6'], [60, '#d3e1f1']];
const RENT = [[-30, '#0f4a99'], [-8, '#6f9ad0'], [0, '#a3adbb'], [8, '#d8926f'], [30, '#ad3d17']];

const percent = (n) => `${Math.abs(Math.round(n))}%`;

// min to max is the scale; `bin` a column of it; `off` the limit that rules nothing out; `keeps` the side that stays.
export const LENSES = {
  sun: {
    label: 'Sun', icon: 'light', limit: 'sun_min', off: 0, keeps: 'above', min: 0, max: 8, bin: 0.5, step: 0.5, stops: SUN,
    value: (home, model) => model.light.get(home.id)?.expected,
    words: (v) => (v > 0 ? `${v}+ h of sun a day` : 'Hours of sun a day'),
    one: (v) => (v < 0.05 ? 'No sun' : `${Math.round(v * 10) / 10} h of sun`),
    ends: ['0 h', '8 h'],
    say: (v) => `${v} hours of sun`,
  },
  trip: {
    label: 'Trip', icon: 'train', limit: 'max_travel_min', off: 0, keeps: 'below', min: 0, max: 60, bin: 4, step: 5, stops: TRIP,
    value: (home, model) => model.tripOf(home),
    words: (v, model) => {
      const [first, ...more] = model.places;
      const to = !first ? 'Midtown and Downtown' : more.length ? 'your places' : first.label;
      return v > 0 ? `${v} min to ${to}` : `Minutes to ${to}`;
    },
    one: (v) => `${Math.round(v)} min`,
    ends: ['0 min', '60 min'],
    say: (v, model) => `${v} minutes to ${model.places[0]?.label || 'work'}`,
  },
  rent: {
    label: 'Rent', icon: 'fair', limit: 'fair_max', off: ANY_RENT, keeps: 'below', min: -40, max: 40, bin: 5, step: 5, stops: RENT,
    value: (home, model) => {
      const gap = model.fair.get(home.id)?.gap;
      return isNum(gap) ? -gap * 100 : null;
    },
    words: (v) => (v >= ANY_RENT ? 'Rent beside similar homes' : v === 0 ? 'Fair rent, or less' : v < 0 ? `${percent(v)} under similar homes` : `Up to ${percent(v)} over similar homes`),
    one: (v) => (Math.abs(v) < 1 ? 'Fair rent' : `${percent(v)} ${v < 0 ? 'under' : 'over'} similar`),
    ends: ['40% under', '40% over'],
    say: (v) => (v === 0 ? 'fair rent' : `rent up to ${percent(v)} ${v < 0 ? 'under' : 'over'} similar homes`),
  },
};
for (const lens of Object.values(LENSES)) lens.colour = ramp(lens.stops);

// The limit on the control's scale, and back: its loose end stands for no limit.
export const loose = (lens) => (lens.keeps === 'above' ? lens.min : lens.max);
export const toScale = (lens, limit) => (limit === lens.off || !isNum(limit) ? loose(lens) : Math.min(lens.max, Math.max(lens.min, limit)));
export const fromScale = (lens, at) => (at === loose(lens) ? lens.off : at);
export const lets = (lens, limit, value) => !isNum(value) || limit === lens.off || (lens.keeps === 'above' ? value >= limit : value <= limit);

// The homes in columns along the scale; what lies beyond it counts in the last column.
export function columns(lens, homes, model) {
  const count = Math.round((lens.max - lens.min) / lens.bin);
  const out = Array.from({ length: count }, (_, i) => ({ from: lens.min + i * lens.bin, to: lens.min + (i + 1) * lens.bin, n: 0 }));
  let unknown = 0;
  for (const home of homes) {
    const value = lens.value(home, model);
    if (isNum(value)) out[Math.min(count - 1, Math.max(0, Math.floor((value - lens.min) / lens.bin)))].n += 1;
    else unknown += 1;
  }
  return { bars: out, unknown };
}
export const gradient = (lens) => `linear-gradient(90deg, ${lens.stops.map(([at, colour]) => `${colour} ${(((at - lens.min) / (lens.max - lens.min)) * 100).toFixed(1)}%`).join(', ')})`;
