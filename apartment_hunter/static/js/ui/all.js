// Every home that fits, best first, in the same order as the five; what was left out and why; and three side by side.

import { isNum } from '../geo.js';
import { GROUPS, groupWeight } from '../rank.js';
import { badges, keepButton, photoOf, reasonsList, sunTile } from './five.js';
import { SITE, bedsWord, count, floorWord, h, icon, info, money, placeName, plural, short, sizeWord } from './dom.js';
import { layer, toast } from './layers.js';

const TIERS = { 1: 'Best matches', 2: 'Strong', 3: 'Possible', 4: 'Weak' };
const PAGE = 24;
const SORTS = {
  rank: ['Best first', (a, b) => a.rank - b.rank],
  price: ['Lowest rent', (a, b) => a.price_used - b.price_used],
  sun: ['Most sun', null],
  trip: ['Shortest trip', null],
  size: ['Largest', (a, b) => (b.sqft || b.sqft_estimated || 0) - (a.sqft || a.sqft_estimated || 0)],
  deal: ['Furthest under similar homes', null],
  fresh: ['Newest', (a, b) => String(b.first_seen).localeCompare(String(a.first_seen))],
};
const REASON = { 'Neighborhood tier too low': 'In a neighborhood you like less', 'Outside selected areas': 'In another neighborhood', 'Zillow building group': 'Whole buildings', 'Source turned off': 'On a site you turned off' };

// How a home does on each of the five dials: the mean of what is known, weighted like the ranking.
export function groupScores(model, home) {
  return GROUPS.map((group) => {
    let sum = 0;
    let all = 0;
    for (const id of group.criteria) {
      const weight = model.weights[id] || 0.01;
      if (!isNum(home.scores?.[id])) continue;
      sum += weight * home.scores[id];
      all += weight;
    }
    return { group, score: all ? sum / all : null, weight: groupWeight(model.weights, group.id) };
  });
}

export const groupBars = (model, home) => h('div', { class: 'bars' }, groupScores(model, home).map(({ group, score, weight }) => h('span', {
  class: `bar${score === null ? ' is-unknown' : ''}${weight ? '' : ' is-off'}`, 'data-tip': `${group.label}|${score === null ? 'Not known yet' : `${Math.round(score * 100)} of 100`}`,
}, h('span', null, h('i', { style: { height: `${Math.max(6, (score ?? 0.5) * 100)}%` } })), icon(group.id, 13))));

export function mountAll(page, root) {
  const { model } = page;
  let sort = 'rank';
  let shown = PAGE;
  const list = h('div', { class: 'rows' });
  const select = h('select', { class: 'select', 'aria-label': 'Order', onchange: () => {
    sort = select.value;
    shown = PAGE;
    paint();
  } });
  const checking = h('button', { type: 'button', class: 'button check-many', onclick: () => page.inspect(unchecked().slice(0, model.safety.inspect_top_n).map((home) => home.id)) });
  const panel = h('section', { class: 'side all-side panel', 'aria-label': 'All homes' }, h('div', { class: 'side-head' }, h('h2'), select, checking), list);
  root.append(panel);
  const unchecked = () => (page.own ? [] : model.ranked).slice(0, model.safety.inspect_top_n).filter((home) => !home.inspection && home.photos?.length);

  const sorters = {
    sun: (a, b) => (model.light.get(b.id)?.expected ?? -1) - (model.light.get(a.id)?.expected ?? -1),
    trip: (a, b) => (model.averageTrip(a) ?? 999) - (model.averageTrip(b) ?? 999),
    deal: (a, b) => gap(b) - gap(a),
  };
  const gap = (home) => {
    const fair = model.fair.get(home.id);
    return fair ? fair.fair - (home.net_effective || home.price) : -1e6;
  };

  function row(home) {
    const photo = photoOf(home);
    const trip = model.averageTrip(home);
    const sun = model.light.get(home.id)?.expected;
    return h('article', { class: `row${model.marks[home.id]?.state === 'pass' ? ' is-passed' : ''}`, 'data-home': home.id, onpointerenter: () => page.setHover(home.id), onpointerleave: () => page.setHover(null) },
      h('button', { type: 'button', class: 'card-open', 'aria-label': `Open ${placeName(home)}, ${money(home.price)}`, onclick: () => page.openHome(home.id) }),
      h('div', { class: 'row-photo' }, photo ? h('img', { src: photo, alt: '', loading: 'lazy', decoding: 'async' }) : sunTile(model, home), h('span', { class: 'row-rank' }, String(home.rank))),
      h('div', { class: 'row-body' },
        h('div', { class: 'card-line' }, h('b', { class: 'rent' }, `${money(home.price)}${home.price_is_from ? '+' : ''}`), h('span', { class: 'place' }, placeName(home)), badges(model, home)),
        h('div', { class: 'facts' }, [home.area_name, bedsWord(home), sizeWord(home), floorWord(home)].filter(Boolean).join('  ·  ')),
        h('div', { class: 'row-notes' }, isNum(sun) ? h('span', null, icon('light', 16), `${short(sun)} h`) : null, trip !== null && trip !== undefined ? h('span', null, icon('train', 16), `${Math.round(trip)} min`) : null,
          home.inspection || page.own ? null : h('span', { class: 'is-quiet', 'data-tip': 'Its photos have not been checked yet' }, icon('eye', 16), 'Not checked'))),
      groupBars(model, home),
      h('div', { class: 'row-do' }, keepButton(page, home.id), h('button', {
        type: 'button', class: 'icon-button', 'aria-pressed': String(model.compare.includes(home.id)), 'aria-label': 'Compare', 'data-tip': 'Compare side by side', onclick: () => page.toggleCompare(home.id),
      }, icon('compare'))));
  }

  function paint() {
    panel.hidden = model.view !== 'all' || Boolean(model.open);
    if (panel.hidden) return;
    panel.querySelector('h2').textContent = plural(model.ranked.length, 'home');
    select.replaceChildren(...Object.entries(SORTS).filter(([id]) => id !== 'trip' || model.places.length).map(([id, [label]]) => {
      const option = h('option', { value: id }, label);
      option.selected = id === sort;
      return option;
    }));
    const todo = unchecked().length;
    checking.hidden = !todo;
    checking.replaceChildren(icon('eye'), `Check photos of ${todo} more`);
    checking.dataset.tip = page.demo ? 'Reads the photos for light, view, finishes and red flags' : 'Reads the photos for light, view, finishes and red flags.|Paid with your own model keys.';
    const homes = [...model.ranked].sort(sorters[sort] || SORTS[sort][1]);
    const out = [];
    let tier = 0;
    for (const home of homes.slice(0, shown)) {
      if (sort === 'rank' && home.tier !== tier) {
        tier = home.tier;
        out.push(h('h3', { class: `tier-head is-${tier}` }, TIERS[tier], h('span', null, count(homes.filter((x) => x.tier === tier).length))));
      }
      out.push(row(home));
    }
    if (homes.length > shown) {
      out.push(h('button', { type: 'button', class: 'button more-rows', onclick: () => {
        shown += PAGE * 2;
        paint();
      } }, `Show more of ${count(homes.length)}`));
    }
    out.push(outside());
    list.replaceChildren(...out.filter(Boolean));
  }

  // Homes left out, by the first limit each one breaks.
  function outside() {
    const entries = Object.entries(model.excluded).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return null;
    const most = entries[0][1];
    return h('details', { class: 'outside', open: !model.ranked.length }, h('summary', null, `${count(entries.reduce((sum, [, n]) => sum + n, 0))} outside your limits`),
      entries.map(([reason, n]) => h('button', { type: 'button', class: 'outside-row', onclick: () => page.openLimits() }, h('span', null, REASON[reason] || reason), h('i', { style: { width: `${(n / most) * 100}%` } }), h('b', null, count(n)))));
  }

  // Side by side ----------------------------------------------------------------------------------------------------

  const tray = h('div', { class: 'tray', hidden: true });
  root.append(tray);
  page.toggleCompare = (id) => {
    if (model.compare.includes(id)) model.compare = model.compare.filter((x) => x !== id);
    else if (model.compare.length >= 3) return toast('Three at a time');
    else model.compare = [...model.compare, id];
    paintTray();
    paint();
    page.repaintHome();
    return undefined;
  };
  function paintTray() {
    const homes = model.compare.map((id) => model.home(id)).filter(Boolean);
    tray.hidden = !homes.length;
    tray.replaceChildren(...homes.map((home) => h('button', { type: 'button', class: 'tray-home', 'aria-label': `Take ${placeName(home)} out`, 'data-tip': `${placeName(home)}|Take out`, onclick: () => page.toggleCompare(home.id) }, photoOf(home) ? h('img', { src: photoOf(home), alt: '' }) : icon('window'))),
      h('button', { type: 'button', class: 'button is-main', disabled: homes.length < 2, onclick: compare }, icon('compare'), homes.length < 2 ? 'Pick one more' : `Compare ${homes.length}`));
  }

  function compare() {
    const homes = model.compare.map((id) => model.home(id)).filter(Boolean);
    const sunOf = (home) => model.light.get(home.id)?.expected ?? null;
    // [name, words, number to be best at, higher is better, what to tell]
    const rows = [
      ['Rent', (x) => money(x.price), (x) => x.price, false],
      ['Rent with free months', (x) => money(x.net_effective || x.price), (x) => x.net_effective || x.price, false],
      ['Against similar homes', (x) => { const g = model.fair.get(x.id) ? Math.round(gap(x)) : null; return g === null ? '' : `${money(Math.abs(g))} ${g >= 0 ? 'under' : 'over'}`; }, (x) => (model.fair.get(x.id) ? gap(x) : null), true],
      ['Cash to move in', (x) => money(x.price * 2), (x) => x.price, false],
      ['Area', (x) => x.area_name || '', (x) => model.areas.tierOf(x.area_id, model.tiers).tier, false],
      ...model.places.map((place, i) => [`To ${place.label}`, (x) => (isNum(model.trips.get(x.id)?.[i]) ? `${Math.round(model.trips.get(x.id)[i])} min` : ''), (x) => model.trips.get(x.id)?.[i], false]),
      ['Subway', (x) => (x.subway ? `${Math.max(1, Math.round(x.subway.walk_min))} min, ${x.subway.station}` : ''), (x) => x.subway?.walk_min, false],
      ['Sun a day', (x) => (isNum(sunOf(x)) ? `${model.light.get(x.id).exact ? '' : 'about '}${short(sunOf(x))} h` : ''), sunOf, true],
      ['Size', (x) => [bedsWord(x), sizeWord(x)].filter(Boolean).join(', '), (x) => x.sqft || x.sqft_estimated, true],
      ['Floor', (x) => floorWord(x) || '', (x) => (x.is_penthouse ? 99 : x.floor), true],
      ['View', (x) => x.inspection?.observations?.view || '', (x) => x.scores?.views, true],
      ['Finishes', (x) => x.inspection?.observations?.finishes || '', (x) => x.scores?.renovation, true],
      ['On', (x) => Object.keys(x.urls || { [x.source]: 1 }).map((site) => SITE[site] || site).join(', '), () => null, true],
    ];
    layer('Side by side', (body, close) => {
      const table = h('table', { class: 'compare-table', style: { '--homes': homes.length } },
        h('thead', null, h('tr', null, h('td'), homes.map((home) => h('th', { scope: 'col' }, h('button', { type: 'button', onclick: () => {
          close();
          page.openHome(home.id);
        } }, photoOf(home) ? h('img', { src: photoOf(home), alt: '' }) : null, h('b', null, placeName(home)), h('span', null, home.rank ? `${home.rank} of ${model.ranked.length}` : 'Outside your limits')))))),
        h('tbody', null, h('tr', null, h('th', { scope: 'row' }, 'What matters to you', info('Cost, location, light, space, move-in ready: the taller the better.')), homes.map((home) => h('td', null, home.scores ? groupBars(model, home) : ''))),
          rows.map(([name, words, value, up]) => {
            const values = homes.map(value);
            const known = values.filter(isNum);
            const best = up ? Math.max(...known) : Math.min(...known);
            const differs = known.some((v) => Math.abs(v - best) > 1e-6);
            return h('tr', null, h('th', { scope: 'row' }, name), homes.map((home, i) => h('td', { class: differs && values[i] === best ? 'is-best' : null }, words(home) || h('span', { class: 'quiet' }, 'Not known'))));
          })));
      body.append(h('div', { class: 'table-box' }, table));
    }, { wide: true });
  }

  model.on('rank', () => {
    paint();
    paintTray();
  });
  model.on('view', paint);
  model.on('light', paint);
  model.on('mark', paint);
  model.on('homes', paint);
  paint();
}
