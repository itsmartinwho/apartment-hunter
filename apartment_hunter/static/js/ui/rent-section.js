// A home's rent: against similar homes, and what it really costs.

import { isNum } from '../geo.js';
import { bedsWord, count, day, h, icon, info, money, placeName, plural, s, short } from './dom.js';

const W = 520;

// Dots that would overlap stand on each other.
function swarm(values, x, size) {
  const placed = [];
  return values.map((value) => {
    const cx = x(value);
    let level = 0;
    while (placed.some((p) => Math.abs(p.cx - cx) < size && p.level === level)) level += 1;
    placed.push({ cx, level });
    return { cx, level };
  });
}

export function rentSection(page, home) {
  const { model } = page;
  const own = isNum(home.net_effective) && home.net_effective > 0 ? home.net_effective : home.price;
  const fair = model.fair.get(home.id);
  const gap = fair ? Math.round(fair.fair - own) : 0;
  const title = !fair ? money(home.price) : Math.abs(gap) < 0.02 * fair.fair ? 'Priced like similar homes' : `${money(Math.abs(gap))} ${gap > 0 ? 'under' : 'over'} similar homes`;

  const rows = [['Rent asked', `${home.price_is_from ? 'from ' : ''}${money(home.price)}`]];
  if (home.net_effective && home.net_effective < home.price) {
    rows.push([`With ${home.months_free ? `${short(home.months_free)} ${home.months_free === 1 ? 'month' : 'months'} free` : 'the free months'}${home.lease_months ? ` on ${home.lease_months} months` : ''}`, `${money(home.net_effective)} a month`]);
  } else if (home.months_free) {
    rows.push(['Free months', short(home.months_free)]);
  }
  rows.push(['Cash to move in', money(home.price * 2), 'First month and one month of deposit.|A broker fee, if there is one, comes on top.']);
  if (home.sqft) rows.push(['A year, per square foot', `$${Math.round((home.price * 12) / home.sqft)}`]);
  const history = (home.price_history || []).filter((entry) => isNum(entry.price));
  if (history.length > 1) rows.push(['Rent before', history.slice(0, -1).map((entry) => `${money(entry.price)} until ${day(history[history.indexOf(entry) + 1].t)}`).join(', ')]);

  return h('section', { class: 'part-of-home' },
    h('div', { class: 'part-head' }, icon('cost', 24), h('h3', null, title),
      fair ? info(`The ${fair.count} closest homes found, by place, size, bedrooms and bathrooms.|The dark line is what they ask in the middle.`) : null),
    fair ? strip(page, home, own, fair) : null,
    h('dl', { class: 'ledger' }, rows.map(([name, value, note]) => h('div', null, h('dt', null, name, note ? info(note) : null), h('dd', null, value)))));
}

function strip(page, home, own, fair) {
  const { model } = page;
  const others = fair.similar.map((id) => model.byId.get(id)).filter(Boolean);
  const rentOf = (other) => (isNum(other.net_effective) && other.net_effective > 0 ? other.net_effective : other.price);
  const values = others.map(rentOf);
  const low = Math.min(own, ...values);
  const high = Math.max(own, ...values);
  const room = Math.max(150, (high - low) * 0.08);
  const x = (v) => 14 + ((v - low + room) / (high - low + 2 * room)) * (W - 28);
  const spots = swarm(values, x, 15);
  const tall = Math.max(1, ...spots.map((spot) => spot.level + 1));
  const base = 38 + tall * 15;
  const tickStep = [100, 250, 500, 1000, 2000].find((step) => (high - low + 2 * room) / step <= 5) || 5000;
  const ticks = [];
  for (let v = Math.ceil((low - room) / tickStep) * tickStep; v <= high + room; v += tickStep) ticks.push(v);
  return s('svg', { viewBox: `0 0 ${W} ${base + 26}`, class: 'strip', role: 'img', 'aria-label': `This home asks ${money(own)}; similar homes ask ${money(fair.low)} to ${money(fair.high)}` },
    s('line', { x1: 0, x2: W, y1: base, y2: base, class: 'strip-axis' }),
    ticks.map((v) => s('text', { x: x(v), y: base + 18, class: 'strip-tick' }, money(v))),
    s('rect', { x: Math.min(x(own), x(fair.fair)), y: base - 3, width: Math.abs(x(own) - x(fair.fair)), height: 6, class: own <= fair.fair ? 'strip-gap is-under' : 'strip-gap is-over' }),
    s('line', { x1: x(fair.fair), x2: x(fair.fair), y1: 24, y2: base, class: 'strip-middle' }),
    s('text', { x: x(fair.fair), y: 16, class: 'strip-label' }, `${money(fair.fair)} in the middle`),
    others.map((other, i) => s('circle', {
      cx: spots[i].cx, cy: base - 11 - spots[i].level * 15, r: 6, class: 'strip-home', tabindex: 0, role: 'button',
      'data-tip': `${money(rentOf(other))}|${placeName(other)}|${[bedsWord(other), other.sqft ? `${count(other.sqft)} ft²` : null, other.area_name].filter(Boolean).join(', ')}`,
      'aria-label': `${placeName(other)}, ${money(rentOf(other))}`, onclick: () => page.openHome(other.id),
      onkeydown: (event) => event.key === 'Enter' && page.openHome(other.id),
    })),
    s('circle', { cx: x(own), cy: base, r: 9, class: 'strip-own', 'data-tip': `This home|${money(own)}${own < home.price ? ' with the free months' : ''}` }));
}

export const unitsWord = (home) => (home.units_available > 1 ? plural(home.units_available, 'home') : null);
