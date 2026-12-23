// The top line: what is being looked for, the three views, and the search.

import { CENTRAL_AREAS } from '../areas.js';
import { canInstall, hasExtension } from '../extension.js';
import { isNum } from '../geo.js';
import { AMENITY_LABELS, ANY_RENT } from '../rank.js';
import { bedsWord, count, day, h, icon, money, stamp } from './dom.js';

const VIEWS = [['five', 'Top 5'], ['all', 'All'], ['plan', 'Visits']];

// The limits as a renter would say them.
export function limitsWords(model) {
  const { limits } = model;
  const words = [limits.no_budget ? 'Any rent' : limits.price_min > 0 ? `${money(limits.price_min)} to ${money(limits.price_max)}` : `Up to ${money(limits.price_max)}`];
  const low = limits.beds_min;
  const high = limits.beds_max;
  words.push(high >= 4 ? (low ? `${low}+ beds` : 'Any size') : low === high ? bedsWord({ beds: low }) : `${low || 'Studio'} to ${high} beds`);
  if (limits.baths_min > 1) words.push(`${limits.baths_min}+ baths`);
  const names = limits.areas.map((id) => model.areas.byId.get(id)?.name).filter(Boolean);
  const central = limits.areas.length === CENTRAL_AREAS.length && CENTRAL_AREAS.every((id) => limits.areas.includes(id));
  words.push(central ? 'Central areas' : names.length === 2 ? names.join(' and ') : names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0] || 'Everywhere');
  if (limits.move_in_from && limits.move_in_by) words.push(`${day(limits.move_in_from)} to ${day(limits.move_in_by)}`);
  for (const need of limits.must_have) words.push(AMENITY_LABELS[need]);
  if (isNum(limits.max_travel_min) && limits.max_travel_min > 0) words.push(`Trips under ${limits.max_travel_min} min`);
  if (limits.sun_min > 0) words.push(`${limits.sun_min}+ h of sun`);
  if (limits.fair_max < ANY_RENT) words.push(limits.fair_max === 0 ? 'Fair rent' : `${Math.abs(limits.fair_max)}% ${limits.fair_max < 0 ? 'under' : 'over'} similar`);
  return words;
}

export function mountHeader(page, root) {
  const { model } = page;
  const wish = h('button', { type: 'button', class: 'wish', 'aria-haspopup': 'dialog', onclick: () => page.openLimits?.() });
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Views' }, VIEWS.map(([id, label]) => h('button', {
    type: 'button', class: 'tab', 'data-view': id, onclick: () => page.show(id),
  }, h('span', null, label), h('span', { class: 'tab-count' }))));
  const byHand = page.own && !hasExtension() && canInstall() !== 'yes'; // This browser cannot search.
  const forReal = page.demo && page.only; // The example is there to be left: its one button goes to real homes.
  const search = byHand ? h('button', { type: 'button', class: 'button is-main search', onclick: () => page.openAdd() }, icon('plus'), h('span', null, 'Add a home'))
    : h('button', { type: 'button', class: 'button is-main search', onclick: () => page.search?.() }, icon('search'), h('span', null, forReal ? 'Search real homes' : 'Search'));

  page.jobSlot = h('div', { class: 'job', role: 'status', hidden: true }); // Work under way takes the button's place.

  root.append(...[
    h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '', width: 32, height: 32 }), h('h1', null, 'Apartment Hunter')),
    page.demo ? h('div', { class: 'demo-chip' }, 'Example homes', page.only
      ? h('button', { type: 'button', class: 'is-go', onclick: () => page.search() }, icon('search', 16), 'Search real ones')
      : h('a', { href: './' }, 'Use real ones')) : null,
    wish, tabs,
    h('div', { class: 'top-end' }, page.jobSlot, search,
      page.own && !byHand ? h('button', { type: 'button', class: 'icon-button add-one', 'aria-label': 'Add one yourself', 'data-tip': 'Add one yourself', onclick: () => page.openAdd() }, icon('plus')) : null,
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Settings', 'data-tip': 'Settings', onclick: () => page.openSettings?.() }, icon('settings')))].filter(Boolean));

  // Only the limits that fit are named; the rest are one click away.
  function fitWords() {
    const words = [...wish.querySelectorAll('.wish-word')];
    for (const word of words) word.hidden = false;
    for (const word of words.slice(1).reverse()) {
      if (wish.firstChild.scrollHeight <= 26) break;
      word.hidden = true;
    }
  }
  const sizes = new ResizeObserver(fitWords);
  sizes.observe(root);
  sizes.observe(tabs); // They come in after the first screen.

  function paint() {
    wish.replaceChildren(h('span', { class: 'wish-words' }, limitsWords(model).map((word) => h('span', { class: 'wish-word' }, word))), icon('down', 18));
    fitWords();
    const counts = { five: '', all: count(model.ranked.length), plan: String(model.kept().length || '') };
    for (const tab of tabs.children) {
      tab.setAttribute('aria-current', String(tab.dataset.view === model.view));
      tab.lastChild.textContent = counts[tab.dataset.view];
    }
    if (byHand || forReal) return;
    const finished = model.lastSearch?.finished || model.lastSearch?.started;
    const wider = model.needsSearch();
    search.dataset.tip = finished ? `Last searched ${stamp(finished)}${wider ? '|You now look wider than that search did' : ''}` : 'Opens one page of each site, reads it and comes back';
    search.lastChild.textContent = wider ? 'Search again' : 'Search';
    search.classList.toggle('is-due', wider);
  }
  model.on('rank', paint);
  model.on('view', paint);
  model.on('mark', paint);
  paint();
}
