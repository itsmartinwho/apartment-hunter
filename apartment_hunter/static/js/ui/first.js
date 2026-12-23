// The very first start, with nothing found yet: the few things a search needs, or a look around.

import { hasExtension } from '../extension.js';
import { leastRent, usualBeds } from '../rank.js';
import { SITE, h, icon, money } from './dom.js';
import { homeForm } from './add.js';
import { choices, field } from './layers.js';

const FIRST_RENT = 5000; // Where the rent starts for somebody who has not said anything yet.

export function mountFirst(page, root) {
  const { model } = page;
  if (page.demo) return;
  if (page.own && !hasExtension()) return mountFirstOwn(page, root);
  const card = h('section', { class: 'first panel', 'aria-label': 'Your first search' });
  root.append(card);
  function paint() {
    const empty = !model.homes.length;
    document.body.classList.toggle('is-first', empty);
    card.hidden = !empty;
    if (!empty) return;
    const most = model.limits.no_budget ? FIRST_RENT : model.limits.price_max;
    const rent = h('input', { type: 'range', class: 'dialer', min: 1000, max: 12000, step: 100, value: most, 'aria-label': 'Highest rent' });
    const words = () => (page.own ? `${money(leastRent(+rent.value))} to ${money(+rent.value)}` : `Up to ${money(+rent.value)}`);
    const out = h('b', { class: 'rent' }, words());
    let size = [model.limits.beds_min, model.limits.beds_max];
    // The bedrooms go with the rent until they are chosen.
    let follows = page.own && (model.limits.no_budget || String(size) === String(usualBeds(most)));
    if (follows) size = usualBeds(most);
    const keepRent = () => model.setLimits({ beds_min: size[0], beds_max: size[1], price_max: +rent.value, ...(page.own ? { price_min: leastRent(+rent.value), no_budget: false } : { price_min: Math.min(model.limits.price_min, +rent.value) }) });
    const fill = () => rent.style.setProperty('--at', `${((rent.value - 1000) / 11000) * 100}%`);
    const beds = choices([[0, 'Studio'], [1, '1'], [2, '2'], [3, '3'], [4, '4+']], (n) => n >= size[0] && n <= size[1], (n) => {
      size = size[0] === size[1] && n !== size[0] ? [Math.min(n, size[0]), Math.max(n, size[1])] : [n, n];
      follows = false;
      keepRent();
    }, 'Bedrooms');
    rent.addEventListener('input', () => {
      out.textContent = words();
      if (follows) {
        size = usualBeds(+rent.value);
        beds.paint();
      }
      fill();
    });
    rent.addEventListener('change', keepRent);
    fill();
    const place = model.places[0];
    card.replaceChildren(...[
      h('h2', null, 'What are you looking for?'),
      field('Rent', out, rent),
      field('Bedrooms', beds),
      h('div', { class: 'first-more' },
        h('button', { type: 'button', class: 'button', onclick: () => page.openLimits() }, icon('location'), 'Neighborhoods and more'),
        h('button', { type: 'button', class: 'button', onclick: () => page.openPlaces() }, icon('train'), place ? `${model.places.map((p) => p.label).join(', ')}` : 'Where you work')),
      page.problem ? h('p', { class: 'flag first-problem', role: 'alert' }, icon('warn'), page.problem) : null,
      h('div', { class: 'first-go' },
        h('button', { type: 'button', class: 'button is-main is-big', 'data-tip': page.own ? 'Opens one StreetEasy page and one Zillow page, reads them and comes back.' : 'Opens one StreetEasy page and one Zillow page in your Chrome.|Chrome first asks if it may: press Allow.', onclick: () => {
          keepRent(); // What the card shows is what is looked for.
          page.search();
        } }, icon('search', 22), 'Search'),
        page.own ? null : h('a', { class: 'button is-big', href: './?demo' }, icon('eye', 22), 'See an example')),
      page.own ? h('p', { class: 'first-else' }, h('a', { href: './?demo' }, 'See an example'), h('button', { type: 'button', onclick: () => page.openAdd() }, 'Add one yourself')) : null,
    ].filter(Boolean));
  }
  // The first search takes a minute or so: say which site it is at.
  model.on('job', (job) => {
    if (model.homes.length) return;
    card.classList.toggle('is-searching', Boolean(job));
    if (!job) return paint();
    const { done = 0 } = job.progress || {};
    const sites = Object.keys(SITE).filter((site) => (model.limits.sources || Object.keys(SITE)).includes(site));
    card.replaceChildren(h('h2', null, 'Looking for your homes'), h('ul', { class: 'first-sites' }, sites.map((site, i) => h('li', { class: i > done ? 'is-next' : null },
      i < done ? icon('check', 24) : i === done ? h('span', { class: 'spinner' }) : h('span', { class: 'is-waiting' }), h('b', null, SITE[site]), i === done ? h('span', null, job.status === 'waiting_for_user' ? 'Waiting for you' : job.message || '') : null))),
      h('div', { class: 'first-go' }, h('button', { type: 'button', class: 'button', onclick: () => model.backend.cancel().catch(() => {}) }, 'Stop')));
    return undefined;
  });
  model.on('homes', paint);
  model.on('places', () => !model.homes.length && paint());
  model.on('change', (patch) => patch.limits && !model.homes.length && !card.contains(document.activeElement) && paint());
  paint();
  return undefined;
}

// On the website, with no home added yet: the form itself.
function mountFirstOwn(page, root) {
  const { model } = page;
  const card = h('section', { class: 'first panel is-adding', 'aria-label': 'Add your first home' });
  root.append(card);
  const fresh = () => {
    const empty = !model.homes.length;
    document.body.classList.toggle('is-first', empty);
    card.hidden = !empty;
    if (!empty) return card.replaceChildren();
    return card.replaceChildren(h('h2', null, 'Add an apartment'),
      homeForm(page, { done: page.added }),
      h('p', { class: 'first-else' }, h('a', { href: './?demo' }, 'See an example'), h('button', { type: 'button', onclick: () => page.offer() }, 'Search StreetEasy and Zillow')));
  };
  model.on('homes', fresh);
  fresh();
}
