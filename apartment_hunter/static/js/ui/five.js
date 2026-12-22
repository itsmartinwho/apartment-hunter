// The answer: five homes to go and see, each with why it is here and what it gives up.

import { bedsWord, count, floorWord, glide, h, icon, isText, money, placeName, plural, short, sizeWord } from './dom.js';
import { hasPoint, isNum } from '../geo.js';

export const photoOf = (home) => (home.photos || []).find(isText) || null;

// In the place of a photo that does not exist: the home's own sun: blue for mostly shade, gold for more light.
export function sunTile(model, home) {
  const hours = model.light.get(home.id)?.expected;
  if (!isNum(hours)) return h('span', { class: 'no-photo' }, 'No photo');
  return h('span', { class: `no-photo is-sun${hours < 2 ? ' is-shady' : ''}`, style: { '--sunny': `${Math.round(Math.min(1, hours / 6) * 100)}%` } }, icon('light', 34), h('b', null, `${short(hours)} h`));
}

export function reasonsList(model, home, most = { why: 3, cost: 2 }) {
  const { why, cost } = model.explain(home);
  return [
    h('ul', { class: 'reasons is-why', 'aria-label': 'Why' }, why.slice(0, most.why).map((r) => h('li', null, icon(r.group, 17), r.text))),
    cost.length ? h('ul', { class: 'reasons is-cost', 'aria-label': 'Gives up' }, cost.slice(0, most.cost).map((r) => h('li', null, icon(r.group, 17), r.text))) : null,
  ];
}

export function badges(model, home) {
  const news = model.news(home);
  return [
    news.isNew ? h('span', { class: 'badge is-new' }, 'New') : null,
    news.drop ? h('span', { class: 'badge is-drop', 'data-tip': `Was ${money(news.drop.was)}` }, `${money(news.drop.was - news.drop.now)} less`) : null,
    news.rise ? h('span', { class: 'badge is-rise', 'data-tip': `Was ${money(news.rise.was)}` }, `${money(news.rise.now - news.rise.was)} more`) : null,
  ];
}

export function keepButton(page, id, label = false) {
  const { model } = page;
  const on = model.marks[id]?.state === 'keep';
  return h('button', {
    type: 'button', class: `${label ? 'button' : 'icon-button'} keep`, 'aria-pressed': String(on),
    'aria-label': on ? 'Take out of the plan' : 'Keep for the plan', 'data-tip': label ? null : on ? 'In your plan' : 'Keep for your plan',
    onclick: (event) => {
      event.stopPropagation();
      model.mark(id, { state: on ? null : 'keep' });
    },
  }, icon('keep'), label ? (on ? 'In your plan' : 'Keep') : null);
}

export function passButton(page, id, label = false) {
  const { model } = page;
  const on = model.marks[id]?.state === 'pass';
  return h('button', {
    type: 'button', class: `${label ? 'button' : 'icon-button'} pass`, 'aria-pressed': String(on),
    'aria-label': on ? 'Bring it back' : 'Not for me', 'data-tip': label ? null : 'Not for me: bring the next one',
    onclick: (event) => {
      event.stopPropagation();
      model.mark(id, { state: on ? null : 'pass' });
      if (!on) page.passed?.(id);
    },
  }, icon(on ? 'undo' : 'close'), label ? (on ? 'Bring it back' : 'Not for me') : null);
}

export function mountFive(page, root) {
  const { model } = page;
  const title = h('h2', null, 'Five to see');
  const sub = h('p', { class: 'side-sub' });
  const cards = h('div', { class: `cards${page.own ? ' is-own' : ''}` });
  const stretch = h('div', { class: 'side-foot stretch', hidden: true });
  const panel = h('section', { class: 'side five-side panel', 'aria-label': 'Five to see' }, h('div', { class: 'side-head' }, title, sub), cards, stretch);
  root.append(panel);

  function card(home, i) {
    const photo = photoOf(home);
    const facts = [home.area_name, bedsWord(home), sizeWord(home), floorWord(home)].filter(Boolean);
    return h('article', {
      class: `card${page.hover === home.id ? ' is-hot' : ''}`, 'data-key': home.id, 'data-home': home.id,
      onpointerenter: () => page.setHover(home.id), onpointerleave: () => page.setHover(null),
    },
    h('button', { type: 'button', class: 'card-open', 'aria-label': `Open ${placeName(home)}, ${money(home.price)}`, onclick: () => page.openHome(home.id) }),
    h('div', { class: 'card-photo' },
      photo ? h('img', { src: photo, alt: '', decoding: 'async' }) : sunTile(model, home),
      h('span', { class: 'num' }, String(i + 1)), h('div', { class: 'badges' }, badges(model, home))),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-line' }, h('b', { class: 'rent' }, `${money(home.price)}${home.price_is_from ? '+' : ''}`), h('span', { class: 'place' }, placeName(home)),
        h('div', { class: 'card-actions' }, keepButton(page, home.id), passButton(page, home.id))),
      h('div', { class: 'facts' }, facts.join('  ·  ')), h('div', { class: 'why-lists' }, reasonsList(model, home))));
  }

  const another = () => h('button', { type: 'button', class: 'card-another', 'data-key': 'another', onclick: () => page.openAdd() }, icon('plus', 26), 'Add a home');

  function paint() {
    panel.hidden = model.view !== 'five' || Boolean(model.open);
    const { ranked, five, homes } = model;
    title.textContent = five.length === 5 ? 'Five to see' : five.length ? `${plural(five.length, 'home')} to see` : 'Nothing fits yet';
    if (page.own) sub.textContent = five.length < homes.length ? `best of your ${plural(homes.length, 'home')}` : 'best first';
    else sub.textContent = five.length ? `best of ${count(ranked.length)} that fit, ${count(homes.length)} found` : `${count(homes.length)} homes found, none inside your limits`;
    glide(cards, () => cards.replaceChildren(...five.map(card), ...(page.own && five.length < 5 ? [another()] : [])));
    const fresh = page.fresh && [...cards.children].find((el) => el.dataset.home === page.fresh);
    if (!fresh) return;
    page.fresh = null;
    fresh.scrollIntoView({ block: 'nearest', inline: 'center' });
    fresh.querySelector('.card-body').animate([{ backgroundColor: '#ffd766' }, { backgroundColor: 'transparent' }], { duration: 1800, easing: 'ease-out' });
  }

  function paintStretch() {
    const kinds = new Set(); // One step of each kind: "$250 more" next to "$500 more" says nothing new.
    const steps = model.relax.filter((step) => (step.top || !model.five.length || step.opens > 2) && !kinds.has(step.key.split(':')[0]) && kinds.add(step.key.split(':')[0])).slice(0, 3);
    stretch.hidden = !steps.length;
    stretch.replaceChildren(h('span', { class: 'stretch-label' }, 'If you stretch'), h('div', { class: 'steps' }, steps.map((step) => h('button', {
      type: 'button', class: 'step', 'data-tip': step.top ? `${step.top} of them would join your five` : null, onclick: () => {
        model.setLimits(step.patch);
        page.toast?.(step.label, () => model.setLimits(step.undo));
      },
    }, h('b', null, step.label), h('span', null, `+${plural(step.opens, 'home')}`)))));
    for (const step of steps) step.undo = Object.fromEntries(Object.keys(step.patch).map((key) => [key, model.limits[key]]));
  }

  // On a phone the cards are swiped; the city follows the one in view.
  let settling;
  cards.addEventListener('scroll', () => {
    clearTimeout(settling);
    settling = setTimeout(() => {
      if (cards.scrollWidth <= cards.clientWidth + 4) return;
      const middle = cards.getBoundingClientRect().left + cards.clientWidth / 2;
      const near = [...cards.children].sort((a, b) => Math.abs(a.getBoundingClientRect().left + a.offsetWidth / 2 - middle) - Math.abs(b.getBoundingClientRect().left + b.offsetWidth / 2 - middle))[0];
      if (near) page.setHover(near.dataset.home || null);
    }, 90);
  }, { passive: true });

  page.passed = (id) => page.toast?.(`${placeName(model.home(id))} passed`, () => model.mark(id, { state: null }));
  model.on('rank', () => model.lightDone && paint());
  model.on('light', paint);
  model.on('view', paint);
  model.on('mark', () => model.lightDone && paint());
  model.on('relax', paintStretch);
  model.on('rank', () => {
    const key = model.five.filter(hasPoint).map((home) => home.id).sort().join();
    if (page.framed && !model.open && model.view === 'five' && key !== page.framedFor) page.frame({ ms: 1100 });
    page.framedFor = key;
  });
}
