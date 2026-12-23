// What the renter will not go beyond, and where they would like to live, painted on a map.

import { hasExtension } from '../extension.js';
import { AMENITY_LABELS } from '../rank.js';
import { SITE, count, h, icon, info, plural, s } from './dom.js';
import { choices, field, layer, toast, toggle } from './layers.js';

const TOP = 15_000;
const STEP = 50;
export const TASTE = { 1: 'Love it', 2: 'Like it', 3: 'Fine', 4: 'Rather not' };

export function mountLimits(page) {
  const { model } = page;
  const set = (patch) => model.setLimits(patch);

  // Rent: every home found, as a skyline of prices, with the range on it.
  function rent() {
    const cell = 250;
    const values = model.homes.map((home) => home.price).filter(Boolean);
    const last = Math.min(TOP, Math.max(8000, Math.ceil(Math.max(0, ...values, model.limits.price_max) / 1000) * 1000 + 1000));
    const bins = Array.from({ length: last / cell }, () => 0);
    for (const v of values) if (v < last) bins[Math.floor(v / cell)] += 1;
    const tallest = Math.max(1, ...bins);
    const bars = bins.map((n) => h('span', { style: { height: `${n ? 4 + (n / tallest) * 96 : 0}%` } }));
    const low = h('input', { type: 'range', min: 0, max: last, step: STEP, value: model.limits.price_min, 'aria-label': 'Lowest rent' });
    const high = h('input', { type: 'range', min: 0, max: last, step: STEP, value: model.limits.price_max, 'aria-label': 'Highest rent' });
    const from = h('input', { type: 'number', min: 0, max: TOP, step: STEP, class: 'number', 'aria-label': 'Lowest rent in dollars' });
    const to = h('input', { type: 'number', min: 0, max: TOP, step: STEP, class: 'number', placeholder: 'Any', 'aria-label': 'Highest rent in dollars' });
    const open = () => Boolean(model.limits.no_budget); // Any rent, as a visitor's own homes start.
    const most = () => (open() ? last : model.limits.price_max);
    const paint = () => {
      const [a, b] = [model.limits.price_min, most()];
      bars.forEach((bar, i) => bar.classList.toggle('is-in', (i + 1) * cell > a && i * cell <= b));
      low.value = a;
      high.value = b;
      if (document.activeElement !== from) from.value = a;
      if (document.activeElement !== to) to.value = open() ? '' : b;
      track.style.setProperty('--from', `${(a / last) * 100}%`);
      track.style.setProperty('--to', `${(Math.min(b, last) / last) * 100}%`);
    };
    const change = (a, b, any = false) => {
      set({ price_min: Math.max(0, Math.min(a, b)), ...(any ? { no_budget: true } : { price_max: Math.min(TOP, Math.max(a, b)), ...(page.own ? { no_budget: false } : {}) }) });
      paint();
    };
    const track = h('div', { class: 'double' }, low, high);
    low.addEventListener('input', () => change(Math.min(+low.value, most()), most(), open()));
    high.addEventListener('input', () => change(model.limits.price_min, Math.max(+high.value, model.limits.price_min), page.own && +high.value >= last));
    from.addEventListener('change', () => change(+from.value || 0, most(), open()));
    to.addEventListener('change', () => change(model.limits.price_min, +to.value || most(), page.own && !+to.value));
    paint();
    return h('div', { class: 'rent-field' }, h('div', { class: 'skyline', 'aria-hidden': 'true' }, bars), track,
      h('div', { class: 'range-ends' }, h('label', null, '$', from), h('span', null, 'to'), h('label', null, '$', to)));
  }

  function beds() {
    const names = [[0, 'Studio'], [1, '1'], [2, '2'], [3, '3'], [4, '4+']];
    let fresh = true; // The first press picks one size, the next one stretches the range.
    return choices(names, (n) => n >= model.limits.beds_min && n <= model.limits.beds_max, (n) => {
      const { beds_min: a, beds_max: b } = model.limits;
      if (fresh || a !== b) set({ beds_min: n, beds_max: n });
      else set({ beds_min: Math.min(a, n), beds_max: Math.max(b, n) });
      fresh = false;
    }, 'Bedrooms');
  }

  function slide(label, key, { min, max, step, words, any = null }) { // `any`: what the far end stands for.
    const input = h('input', { type: 'range', min, max, step, value: model.limits[key], class: 'dialer', 'aria-label': label });
    const out = h('b', null, words(model.limits[key]));
    const paint = () => input.style.setProperty('--at', `${((input.value - min) / (max - min)) * 100}%`);
    input.addEventListener('input', () => {
      const value = any && +input.value >= max ? any : +input.value;
      set({ [key]: value });
      out.textContent = words(value);
      paint();
    });
    paint();
    return h('label', { class: 'slide' }, h('span', null, label, out), input);
  }

  function dates() {
    const from = h('input', { type: 'date', value: model.limits.move_in_from || '', class: 'date', 'aria-label': 'Move in from', onchange: () => set({ move_in_from: from.value || null }) });
    const by = h('input', { type: 'date', value: model.limits.move_in_by || '', class: 'date', 'aria-label': 'Move in by', onchange: () => set({ move_in_by: by.value || null }) });
    return h('div', { class: 'range-ends' }, from, h('span', null, 'to'), by);
  }

  const has = (list, item) => list.includes(item);
  const flip = (key, item) => set({ [key]: has(model.limits[key], item) ? model.limits[key].filter((x) => x !== item) : [...model.limits[key], item] });

  page.openLimits = () => {
    const fits = h('b');
    const paint = () => { fits.textContent = `${count(model.ranked.length)} of ${plural(model.homes.length, 'home')} fit`; };
    let live = true;
    model.on('rank', () => live && paint());
    paint();
    const build = (body) => {
      body.append(
        h('div', { class: 'limits-fields' },
          field('Rent', rent()),
          field('Bedrooms', beds()),
          field('Bathrooms', choices([[0, 'Any'], [1, '1+'], [1.5, '1.5+'], [2, '2+'], [3, '3+']], (n) => n === model.limits.baths_min, (n) => set({ baths_min: n }), 'Bathrooms')),
          field('Move in', dates(), toggle('Only homes that state a date', model.limits.strict_move_in, (on) => set({ strict_move_in: on }))),
          field('Size and distance',
            slide('Size', 'sqft_min', { min: 0, max: 1500, step: 50, words: (v) => (v ? `${count(v)} ft² or more` : 'Any') }),
            slide('Walk to the subway', 'max_walk_min', { min: 1, max: 20, step: 1, any: page.own ? 99 : null, words: (v) => (v > 20 ? 'Any' : `${v} min or less`) }),
            model.places.length ? slide(model.places.length > 1 ? 'Average trip to your places' : `Trip to ${model.places[0].label}`, 'max_travel_min', { min: 0, max: 90, step: 5, words: (v) => (v ? `${v} min or less` : 'Any') }) : null),
          field('Must have', h('div', { class: 'chips' }, Object.entries(AMENITY_LABELS).map(([id, label]) => {
            const chip = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(has(model.limits.must_have, id)), onclick: () => {
              flip('must_have', id);
              chip.setAttribute('aria-pressed', String(has(model.limits.must_have, id)));
            } }, label);
            return chip;
          })), toggle('Not on the ground floor', model.limits.no_ground_floor, (on) => set({ no_ground_floor: on }))),
          page.own && !hasExtension() ? null : field('Look in', h('div', { class: 'toggles' }, Object.entries(SITE).map(([id, name]) => toggle(name, has(model.limits.sources, id), () => flip('sources', id))),
            toggle('Whole buildings on Zillow', model.limits.include_building_groups, (on) => set({ include_building_groups: on }), 'Buildings that list a starting rent instead of single homes'),
            toggle('Count free months in the rent', model.limits.use_net_effective, (on) => set({ use_net_effective: on }), 'Ranks by the rent averaged over the lease, when a listing gives free months')))),
        h('div', { class: 'limits-map' }, areaPainter(page)));
    };
    const reset = h('button', {
      type: 'button', class: 'quiet-button', onclick: () => {
        const before = { limits: model.limits, tiers: model.tiers };
        model.change({ limits: { ...model.config.default_limits }, tiers: { ...model.config.default_tiers } });
        shown.close();
        page.openLimits();
        toast('Limits are back to the start', () => model.change(before));
      },
    }, icon('undo', 18), 'Start over');
    const shown = layer('What you are looking for', build, {
      wide: true, onclose: () => { live = false; },
      foot: [fits, reset, h('button', { type: 'button', class: 'button is-main', onclick: () => shown.close() }, 'Show them')],
    });
  };
}

// Neighbourhoods: pick a brush, then click or sweep over the map.
function areaPainter(page) {
  const { model } = page;
  const outlines = model.outlines || [];
  let brush = 1;
  const inside = (id) => model.areas.inSelection(id, model.limits.areas);
  const tier = (id) => model.areas.tierOf(id, model.tiers).tier;
  const counts = new Map();
  for (const home of model.homes) counts.set(home.area_id, (counts.get(home.area_id) || 0) + 1);

  // Leaving one part out of a whole borough: the borough is replaced by its other parts.
  function without(areas, id) {
    let list = areas.filter((a) => a !== id && !model.areas.descendants(id).includes(a));
    for (const parent of model.areas.ancestors(id).reverse()) {
      if (!list.includes(parent)) continue;
      const keep = new Set([id, ...model.areas.ancestors(id)]);
      list = [...list.filter((a) => a !== parent), ...(model.areas.children.get(parent) || []).map((c) => c.id).filter((c) => c !== id && !keep.has(c)),
        ...(model.areas.children.get(parent) || []).map((c) => c.id).filter((c) => c !== id && keep.has(c))];
    }
    return list.filter((a) => a !== id);
  }

  function paintArea(id) {
    if (brush === 0) {
      if (!inside(id)) return;
      model.setLimits({ areas: without(model.limits.areas, id) });
    } else {
      const patch = {};
      if (tier(id) !== brush || model.tiers[id] === undefined) patch.tiers = { ...model.tiers, [id]: brush };
      if (!inside(id)) patch.limits = { ...model.limits, areas: [...model.limits.areas, id] };
      if (!Object.keys(patch).length) return;
      model.change(patch);
    }
    refresh();
  }

  const turn = (-29 * Math.PI) / 180; // Manhattan upright.
  const spin = (x, y) => [x * Math.cos(-turn) - y * Math.sin(-turn), -(x * Math.sin(-turn) + y * Math.cos(-turn))];
  const shapes = new Map();
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  const picture = s('svg', { class: 'area-map', role: 'group', 'aria-label': 'Neighborhoods' });
  for (const area of [...outlines].sort((a, b) => a.level - b.level)) {
    const points = [];
    for (let i = 0; i < area.ring.length; i += 2) points.push(spin(area.ring[i], area.ring[i + 1]));
    for (const [x, y] of points) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    const shape = s('path', { d: `M${points.map((p) => p.map(Math.round).join(' ')).join('L')}Z`, 'data-id': area.id, tabindex: 0, role: 'button' });
    shape.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      paintArea(area.id);
    });
    shapes.set(area.id, { shape, area });
    picture.append(shape);
  }
  if (outlines.length) picture.setAttribute('viewBox', `${box[0] - 100} ${box[1] - 100} ${box[2] - box[0] + 200} ${box[3] - box[1] + 200}`);
  let sweeping = false;
  let last = null;
  const at = (event) => document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.area-map path');
  picture.addEventListener('pointerdown', (event) => {
    const shape = at(event);
    if (!shape) return;
    sweeping = event.pointerType !== 'touch'; // On a phone a finger that moves is scrolling.
    last = shape.dataset.id;
    if (sweeping) paintArea(+last);
  });
  picture.addEventListener('click', (event) => {
    const shape = at(event);
    if (shape && event.detail && !sweeping && last === shape.dataset.id) paintArea(+shape.dataset.id);
    sweeping = false;
  });
  picture.addEventListener('pointermove', (event) => {
    const shape = sweeping && event.buttons ? at(event) : null;
    if (!shape || shape.dataset.id === last) return;
    last = shape.dataset.id;
    paintArea(+last);
  });
  picture.addEventListener('pointerup', () => setTimeout(() => { sweeping = false; }));

  const brushes = choices([[1, TASTE[1]], [2, TASTE[2]], [3, TASTE[3]], [4, TASTE[4]], [0, 'Not here']], (n) => n === brush, (n) => { brush = n; }, 'Brush');
  brushes.classList.add('brushes');
  const find = h('input', { type: 'search', placeholder: 'Find a neighborhood', class: 'text', 'aria-label': 'Find a neighborhood' });
  const found = h('div', { class: 'found' });
  find.addEventListener('input', () => {
    const words = find.value.trim().toLowerCase();
    const list = words ? [...model.areas.byId.values()].filter((a) => a.name.toLowerCase().includes(words)).slice(0, 8) : [];
    found.replaceChildren(...list.map((area) => h('div', { class: 'found-row' }, h('span', null, area.name),
      h('select', {
        class: 'select', 'aria-label': `How you feel about ${area.name}`, onchange: (event) => {
          const old = brush;
          brush = +event.target.value;
          paintArea(area.id);
          brush = old;
        },
      }, [...Object.entries(TASTE), ['0', 'Not here']].map(([value, text]) => {
        const option = h('option', { value }, text);
        option.selected = String(inside(area.id) ? tier(area.id) : 0) === String(value);
        return option;
      })))));
    for (const { shape, area } of shapes.values()) shape.classList.toggle('is-found', Boolean(words) && list.some((a) => a.id === area.id));
  });

  function refresh() {
    for (const [id, { shape, area }] of shapes) {
      const on = inside(id);
      const n = tier(id);
      shape.setAttribute('class', `area is-${on ? n : 'out'}${on && n > model.limits.max_tier ? ' is-below' : ''}`);
      const homes = counts.get(id) || 0;
      const words = `${area.name}|${on ? TASTE[n] : 'Not here'}${homes ? `, ${plural(homes, 'home')} found` : ''}`;
      shape.dataset.tip = words;
      shape.setAttribute('aria-label', words.replace('|', ': '));
    }
  }
  refresh();
  return h('div', { class: 'painter' }, h('div', { class: 'painter-head' }, h('h3', null, 'Where'), info('Pick a feeling, then click or sweep over neighborhoods.|A part you never painted follows the area around it.')),
    brushes, h('div', { class: 'area-box' }, picture),
    h('div', { class: 'painter-foot' }, find, h('label', { class: 'lowest' }, 'Show homes in', h('select', { class: 'select', 'aria-label': 'Lowest feeling to show', onchange: (event) => {
      model.setLimits({ max_tier: +event.target.value });
      refresh();
    } }, [[1, 'Love it'], [2, 'Like it and up'], [3, 'Fine and up'], [4, 'All of them']].map(([value, text]) => {
      const option = h('option', { value }, text);
      option.selected = value === model.limits.max_tier;
      return option;
    })))), found);
}
