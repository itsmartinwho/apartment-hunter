// The control over the city that colours every home by its sun, its trip or its rent, and sets the limit on it.

import { LENSES, columns, fromScale, gradient, lets, toScale } from '../lens.js';
import { h, icon, plural } from './dom.js';

// The homes in coloured columns over a slider that is their colour scale. `onset(id, limit)` may take a change over.
export function lensPlot(page, id, { onset = null } = {}) {
  const { model } = page;
  const lens = LENSES[id];
  const words = h('b');
  const bars = h('div', { class: 'lens-bars' });
  const handle = h('input', { type: 'range', class: 'lens-handle', min: lens.min, max: lens.max, step: lens.step });
  handle.style.setProperty('--scale', gradient(lens));
  const el = h('div', { class: `lens-plot is-${id}` }, h('p', { class: 'lens-words' }, icon(lens.icon, 18), words), bars,
    handle, h('p', { class: 'lens-ends' }, lens.ends.map((end) => h('span', null, end))));
  const limit = () => model.limits[lens.limit] ?? lens.off;
  function paint() {
    const { bars: list } = columns(lens, model.besides(lens.limit), model);
    const most = Math.max(1, ...list.map((bar) => bar.n));
    bars.replaceChildren(...list.map((bar) => {
      const middle = (bar.from + bar.to) / 2;
      return h('span', { class: lets(lens, limit(), middle) ? 'is-in' : null, 'data-tip': bar.n ? `${lens.one(middle)}|${plural(bar.n, 'home')}` : null },
        h('i', { style: { height: bar.n ? `${6 + (bar.n / most) * 94}%` : '0', '--tone': lens.colour(middle) } }));
    }));
    words.textContent = lens.words(limit(), model);
    if (document.activeElement !== handle || toScale(lens, limit()) !== +handle.value) handle.value = toScale(lens, limit());
    handle.setAttribute('aria-label', lens.words(lens.off, model));
    handle.setAttribute('aria-valuetext', lens.words(limit(), model));
  }
  handle.addEventListener('input', () => {
    const value = fromScale(lens, +handle.value);
    if (onset) onset(id, value);
    else model.setLimits({ [lens.limit]: value });
  });
  el.paint = paint;
  paint();
  return el;
}

export function mountLens(page, root) {
  const { model } = page;
  const place = h('div', { class: 'lens-place' });
  const tabs = h('div', { class: 'segments', role: 'group', 'aria-label': 'Colour the homes by' }, Object.entries(LENSES).map(([id, lens]) => h('button', {
    type: 'button', class: 'segment', 'data-lens': id, onclick: () => page.setLens(page.lens === id ? null : id),
  }, icon(lens.icon, 18), lens.label)));
  const box = h('section', { class: 'lens panel', 'aria-label': 'What the homes are coloured by' }, tabs, place);
  root.append(box);
  let plot = null;
  let shown = null;
  function paint() {
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.lens === page.lens));
    if (shown !== page.lens) {
      shown = page.lens;
      plot = shown ? lensPlot(page, shown) : null;
      place.replaceChildren(...(plot ? [plot] : []));
    } else plot?.paint();
  }
  page.setLens = (id) => {
    page.lens = id;
    paint();
    page.refreshStage();
  };
  page.lens = page.welcome ? null : 'sun';
  model.on('rank', paint);
  model.on('places', paint);
  paint();
}
