// "What matters": five dials that rank the homes again as they move, each opening into its parts.

import { DEFAULT_WEIGHTS, GROUPS, groupWeight, scaleGroup } from '../rank.js';
import { h, icon } from './dom.js';

const sameWeights = (a, b) => Object.keys(DEFAULT_WEIGHTS).every((id) => a[id] === b[id]);

export function mountMatters(page, root) {
  const { model } = page;
  const byId = new Map(model.config.criteria.map((c) => [c.id, c]));
  let openGroup = null;
  let pending = 0;

  const set = (weights) => {
    model.weights = weights;
    paint();
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => model.change({ weights }));
  };

  const slider = (label, value, onValue, extra = {}) => {
    const input = h('input', { type: 'range', min: 0, max: 10, step: extra.step || 1, value, 'aria-label': label, class: 'dialer' });
    input.style.setProperty('--at', `${value * 10}%`);
    input.addEventListener('input', () => onValue(Number(input.value)));
    return input;
  };

  const inputs = new Map();
  const rows = GROUPS.map((group) => {
    const main = slider(group.label, groupWeight(model.weights, group.id), (v) => set(scaleGroup(model.weights, group.id, v)), { step: 0.5 });
    inputs.set(group.id, [main, () => groupWeight(model.weights, group.id)]);
    const parts = h('div', { class: 'parts', hidden: true }, group.criteria.map((id) => {
      const input = slider(byId.get(id).label, model.weights[id], (v) => set({ ...model.weights, [id]: v }));
      inputs.set(id, [input, () => model.weights[id]]);
      return h('label', { class: 'part', 'data-tip': byId.get(id).help }, h('span', null, byId.get(id).label), input);
    }));
    const more = h('button', { type: 'button', class: 'more', 'aria-expanded': 'false', 'aria-label': `Parts of ${group.label}` }, icon('down', 18));
    more.addEventListener('click', () => {
      openGroup = openGroup === group.id ? null : group.id;
      paint();
    });
    const row = h('div', { class: 'matter' }, h('div', { class: 'matter-top' },
      icon(group.id, 22), h('span', { class: 'matter-name' }, group.label), main, more), parts);
    return { group, row, parts, more };
  });

  const presets = h('select', { class: 'select preset', 'aria-label': 'Start from', onchange: () => {
    const preset = model.config.presets[presets.value];
    if (preset) set({ ...preset.weights });
  } });

  const places = h('div', { class: 'my-places' });
  const paintPlaces = () => places.replaceChildren(h('span', { class: 'my-places-name' }, 'Close to'), ...model.places.map((place) => h('button', { type: 'button', class: 'chip', onclick: () => page.openPlaces() }, icon('location', 16), place.label)),
    ...(model.places.length < 3 ? [h('button', { type: 'button', class: 'chip is-add', onclick: () => page.openPlaces(), 'aria-label': 'Add a place you go to' }, icon('plus', 16), model.places.length ? '' : 'Work, school')] : []));
  paintPlaces();
  model.on('places', paintPlaces);
  model.on('change', (patch) => patch.places && paintPlaces());

  const panel = h('section', { class: 'matters panel', 'aria-label': 'What matters to you' },
    h('div', { class: 'panel-head' }, h('h2', null, 'What matters'), presets,
      h('button', { type: 'button', class: 'icon-button only-narrow', 'aria-label': 'Close', onclick: () => document.body.classList.remove('show-matters') }, icon('close'))),
    rows.map((r) => r.row), places,
    page.own ? null : h('button', { type: 'button', class: 'quiet-button say', onclick: () => page.openWords?.() }, icon('words'), 'Say it in your own words'));
  root.append(panel, h('button', { type: 'button', class: 'button only-narrow open-matters', onclick: () => document.body.classList.add('show-matters') }, icon('settings'), 'What matters'));

  function paint() {
    for (const [input, value] of inputs.values()) {
      const now = value();
      if (document.activeElement !== input || Number(input.value) !== now) input.value = now;
      input.style.setProperty('--at', `${now * 10}%`);
    }
    for (const { group, parts, more, row } of rows) {
      const on = openGroup === group.id;
      parts.hidden = !on;
      more.setAttribute('aria-expanded', String(on));
      row.classList.toggle('is-open', on);
      row.classList.toggle('is-off', groupWeight(model.weights, group.id) === 0);
    }
    const now = model.config.presets.findIndex((preset) => sameWeights(preset.weights, model.weights));
    presets.replaceChildren(...(now < 0 ? [h('option', { value: '' }, 'Your own mix')] : []), ...model.config.presets.map((preset, i) => h('option', { value: i }, preset.label)));
    presets.value = now < 0 ? '' : String(now);
  }
  model.on('change', (patch) => patch.weights && paint());
  paint();
}
