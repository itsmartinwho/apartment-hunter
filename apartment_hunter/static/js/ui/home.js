// One home, opened: pictures, why it ranks where it does, its sun, rent, trips, and what the photos and the listing say.

import { hasPoint, isNum, toXY } from '../geo.js';
import { webLink } from '../own.js';
import { CRITERION_IDS, unverifiedMustHaves } from '../rank.js';
import { badges, keepButton, passButton, reasonsList } from './five.js';
import { SITE, bedsWord, calm, day, floorWord, h, icon, isText, lineLook, money, ordinal, parseDay, placeName, plural, sizeWord, stamp } from './dom.js';
import { rentSection, unitsWord } from './rent-section.js';
import { sunSection } from './sun-section.js';
import { tripsSection } from './trips-section.js';

const sentence = (value) => {
  const text = (Array.isArray(value) ? value.filter(isText).join('; ') : isText(value) ? value : '').trim().replace(/\s+/g, ' ');
  return text && !/^(none|no|n\/a|nothing)\.?$/i.test(text) ? text[0].toUpperCase() + text.slice(1) : null;
};
const siteOf = (url) => Object.entries(SITE).find(([id]) => url.includes(`${id}.com/`))?.[1] || new URL(url).hostname.replace(/^www\./, '');
const safeLink = (url) => (/^https:\/\/([a-z0-9-]+\.)*(streeteasy|zillow)\.com\//i.test(url || '') ? url : null);

export function mountHome(page, root) {
  const { model, city } = page;
  const sheet = h('aside', { class: 'sheet', 'aria-label': 'Home', tabindex: -1 });
  root.append(sheet);
  let photo = 0;

  const circle = () => (model.view === 'plan' ? page.plan?.stops.map((stop) => stop.home) || model.kept() : model.view === 'all' ? model.ranked : model.five);

  page.openHome = (id) => {
    const home = model.home(id);
    if (!home) return;
    const same = model.open === id;
    model.open = id;
    photo = 0;
    page.shownTrip = null;
    page.route = null;
    page.hover = null;
    document.body.classList.add('has-home');
    paint();
    sheet.classList.add('is-on');
    sheet.scrollTop = 0;
    if (!same) sheet.focus({ preventScroll: true });
    model.emit('view');
    page.refreshStage();
    fly(home);
  };

  page.closeHome = ({ stay = false } = {}) => {
    if (!model.open) return;
    model.open = null;
    page.route = null;
    page.onMoment = null;
    leaveWindow();
    sheet.classList.remove('is-on');
    document.body.classList.remove('has-home');
    if (stay) return;
    model.emit('view');
    if (model.view === 'plan') page.enterPlan();
    page.refreshStage();
    page.frame({ ms: 1200 });
  };

  function fly(home) {
    if (!hasPoint(home)) return;
    city.setPad(page.pad());
    const spot = model.spot(home);
    city.flyTo({ x: spot.x, y: spot.y, distance: Math.min(1500, 640 + spot.z * 2.6), pitch: 58, bearing: 29 }, 1700);
  }

  // The way to one of the renter's places, on the city.
  page.showTrip = (i) => {
    const home = model.home(model.open);
    const off = page.shownTrip === i;
    page.shownTrip = off ? null : i;
    page.route = off ? null : routeOf(model.pathTo(home, i));
    paintTrips();
    page.refreshStage();
    if (off) return fly(home);
    const points = page.route.flatMap((leg) => leg.points).map(([x, y]) => [x, y, 0]);
    return city.frameAll(points, { ms: 1500, closest: 1200 });
  };

  let before = null;
  page.stepToWindow = (eye, bearing, look) => {
    before = before || city.view;
    city.flyTo({ eye, bearing, look });
    document.body.classList.add('at-window');
    page.refreshStage();
  };
  function leaveWindow() {
    if (!before) return;
    city.view = before;
    before = null;
    document.body.classList.remove('at-window');
    city.draw();
  }
  root.append(h('button', { type: 'button', class: 'button is-main leave-window', onclick: leaveWindow }, icon('back'), 'Back to the city'));

  function move(by) {
    const list = circle();
    const at = list.findIndex((home) => home.id === model.open);
    const next = list[(at + by + list.length) % list.length];
    leaveWindow();
    if (next) page.openHome(next.id);
  }

  let tripsAt = null;
  function paintTrips() {
    const next = tripsSection(page, model.home(model.open));
    tripsAt.replaceWith(next);
    tripsAt = next;
  }

  function paint() {
    const home = model.home(model.open);
    if (!home) return page.closeHome();
    const list = circle();
    const at = list.findIndex((item) => item.id === home.id);
    tripsAt = tripsSection(page, home);
    sheet.replaceChildren(
      h('div', { class: 'sheet-bar' },
        h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => page.closeHome() }, icon('close')),
        h('b', { class: 'sheet-rank' }, home.rank ? `${ordinal(home.rank)} of ${model.ranked.length}` : 'Outside your limits'),
        home.source === 'own' ? h('span', { class: 'sheet-own' },
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Change', 'data-tip': 'Change its facts or photos', onclick: () => page.openAdd(model.byId.get(home.id)) }, icon('edit')),
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Remove', 'data-tip': 'Remove', onclick: () => page.removeHome(home) }, icon('remove'))) : null,
        list.length > 1 ? h('span', { class: 'sheet-steps' },
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Previous home', onclick: () => move(-1) }, icon('back')),
          h('span', null, at >= 0 ? `${at + 1} / ${list.length}` : ''),
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Next home', onclick: () => move(1) }, icon('next'))) : null),
      gallery(home), headline(home), whySection(home), sunSection(page, home), rentSection(page, home), tripsAt, page.own ? unconfirmed(home) : photoSection(home), page.own && !home.detail ? '' : wordsSection(home));
    return undefined;
  }

  function gallery(home) {
    const photos = (home.photos || []).filter(isText);
    if (!photos.length) return home.source === 'own' ? h('div', { class: 'gallery is-empty' }, h('button', { type: 'button', class: 'button', onclick: () => page.openAdd(model.byId.get(home.id)) }, icon('photo'), 'Add photos')) : h('div', { class: 'gallery is-empty' }, 'No photo');
    const image = h('img', { src: photos[photo], alt: `${placeName(home)}, photo ${photo + 1} of ${photos.length}` });
    const go = (by) => {
      photo = (photo + by + photos.length) % photos.length;
      image.src = photos[photo];
      number.textContent = `${photo + 1} / ${photos.length}`;
      [...thumbs.children].forEach((el, i) => el.setAttribute('aria-pressed', String(i === photo)));
      if (!calm()) image.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 220 });
    };
    const number = h('span', { class: 'gallery-count' }, `${photo + 1} / ${photos.length}`);
    const thumbs = h('div', { class: 'thumbs' }, photos.slice(0, 8).map((src, i) => h('button', { type: 'button', 'aria-label': `Photo ${i + 1}`, 'aria-pressed': String(i === photo), onclick: () => go(i - photo) }, h('img', { src, alt: '', loading: 'lazy' }))));
    return h('div', { class: 'gallery' }, image, h('div', { class: 'badges' }, badges(model, home)),
      photos.length > 1 ? [h('button', { type: 'button', class: 'icon-button is-left', 'aria-label': 'Previous photo', onclick: () => go(-1) }, icon('back')),
        h('button', { type: 'button', class: 'icon-button is-right', 'aria-label': 'Next photo', onclick: () => go(1) }, icon('next')), number, thumbs] : null);
  }

  function headline(home) {
    const free = parseDay(home.available_at);
    const by = parseDay(model.limits.move_in_by);
    const guessed = isNum(home.floor_estimated) ? `about ${ordinal(Math.max(1, home.floor_estimated))} floor, from the photos` : null;
    const facts = [bedsWord(home), isNum(home.baths) && home.baths > 0 ? plural(home.baths, 'bath') : null, sizeWord(home), floorWord(home) || guessed,
      free ? (free <= new Date() ? 'Free now' : `Free from ${day(free)}`) : null, unitsWord(home) ? `${unitsWord(home)} free` : null, home.furnished ? 'Furnished' : null].filter(Boolean);
    const links = home.source === 'own' ? [webLink(home.url)].filter(Boolean).map((url) => [siteOf(url), url]) : Object.entries({ [home.source]: home.url, ...(home.urls || {}) }).map(([site, url]) => [SITE[site] || site, safeLink(url)]).filter(([, url]) => url);
    const comparing = model.compare.includes(home.id);
    return h('div', { class: 'headline' },
      h('div', { class: 'headline-top' }, h('div', null, h('b', { class: 'rent' }, `${home.price_is_from ? 'from ' : ''}${money(home.price)}`), h('h2', null, placeName(home)), h('p', { class: 'where' }, [home.area_name, home.borough].filter((v, i, all) => v && all.indexOf(v) === i).join(', '))),
        h('div', { class: 'headline-do' }, keepButton(page, home.id, true), passButton(page, home.id, true),
          h('button', { type: 'button', class: 'icon-button', 'aria-pressed': String(comparing), 'aria-label': 'Compare', 'data-tip': comparing ? 'In the comparison' : 'Compare side by side', onclick: () => page.toggleCompare?.(home.id) }, icon('compare')))),
      h('ul', { class: 'facts-row' }, facts.map((fact) => h('li', { class: free && by && free > by && fact.startsWith('Free from') ? 'is-late' : null }, fact))),
      links.length ? h('p', { class: 'links' }, links.map(([name, url]) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, name, icon('link', 16)))) : null);
  }

  function whySection(home) {
    if (!home.rank) return null;
    const criteria = new Map(model.config.criteria.map((c) => [c.id, c]));
    const total = CRITERION_IDS.reduce((sum, id) => sum + model.weights[id], 0) || 1;
    const all = CRITERION_IDS.map((id) => ({ id, score: home.scores[id], weight: model.weights[id] })).sort((a, b) => b.weight - a.weight);
    return h('section', { class: 'part-of-home why-part' },
      h('div', { class: 'why-lists' }, reasonsList(model, home)),
      h('details', { class: 'scores' }, h('summary', null, 'How it scores', h('b', null, `${Math.round(home.score * 100)}`), h('span', null, 'of 100')),
        h('div', { class: 'score-rows' }, all.map(({ id, score, weight }) => h('div', { class: `score-row${weight ? '' : ' is-off'}`, 'data-tip': `${criteria.get(id).label}|${isNum(score) ? `${Math.round(score * 100)} of 100` : 'Not known yet: counts as the middle'}|${Math.round((weight / total) * 100)}% of the ranking` },
          h('span', null, criteria.get(id).label),
          h('span', { class: `score-bar${isNum(score) ? '' : ' is-unknown'}`, style: { '--share': `${(weight / 10) * 100}%` } }, isNum(score) ? h('i', { style: { width: `${score * 100}%` } }) : null))))));
  }

  const missingOf = (home) => [...new Set([...(home.unverified_must_have || []), ...unverifiedMustHaves(home, model.limits)])];
  function unconfirmed(home) {
    const missing = home.source === 'own' ? [] : missingOf(home);
    return missing.length ? h('section', { class: 'part-of-home' }, h('p', { class: 'flag' }, icon('warn'), `Not confirmed: ${missing.join(', ')}`)) : '';
  }

  function photoSection(home) {
    const seen = home.inspection;
    const missing = missingOf(home);
    if (!seen) {
      return h('section', { class: 'part-of-home' }, h('div', { class: 'part-head' }, icon('eye', 24), h('h3', null, 'Photos not checked yet')),
        h('button', { type: 'button', class: 'button', 'data-tip': page.demo ? null : 'Reads them for light, view, finishes and red flags.|Paid with your own model keys.', onclick: () => page.inspect([home.id]) }, 'Check the photos'), missing.length ? h('p', { class: 'flag' }, icon('warn'), `Not confirmed: ${missing.join(', ')}`) : null);
    }
    const notes = seen.observations || {};
    const real = seen.judgments?.real_unit?.p;
    const rows = [['View', notes.view], ['Light', notes.light], ['Windows', notes.windows], ['Finishes', notes.finishes], ['Condition', notes.condition], ['Space', notes.space]]
      .map(([name, value]) => [name, sentence(value)]).filter(([, value]) => value);
    const flags = sentence(notes.red_flags);
    return h('section', { class: 'part-of-home' },
      h('div', { class: 'part-head' }, icon('eye', 24), h('h3', null, 'What the photos show')),
      flags ? h('p', { class: 'flag' }, icon('warn'), flags) : null,
      isNum(real) && real < 0.5 ? h('p', { class: 'flag' }, icon('warn'), 'The photos may show another home in the building') : null,
      missing.length ? h('p', { class: 'flag' }, icon('warn'), `Not confirmed: ${missing.join(', ')}`) : null,
      h('dl', { class: 'notes' }, rows.map(([name, value]) => h('div', null, h('dt', null, name), h('dd', null, value)))));
  }

  function wordsSection(home) {
    const { detail } = home;
    if (!detail) {
      return h('section', { class: 'part-of-home' }, h('div', { class: 'part-head' }, icon('list', 24), h('h3', null, 'Listing not read yet')),
        h('button', { type: 'button', class: 'button', 'data-tip': page.demo ? null : 'Opens this one page in your Chrome, reads its description, photos and amenities, then checks the photos.|Paid with your own model keys.', onclick: () => page.deepLook([home.id]) }, 'Read the full listing'));
    }
    const amenities = (detail.amenities || []).filter(isText);
    return h('section', { class: 'part-of-home' }, h('div', { class: 'part-head' }, icon('list', 24), h('h3', null, 'In the listing')),
      isText(detail.description) ? h('p', { class: 'description' }, detail.description.trim()) : null,
      amenities.length ? h('ul', { class: 'amenities' }, amenities.slice(0, 24).map((name) => h('li', null, name))) : null,
      detail.read_at ? h('p', { class: 'quiet' }, `Read ${stamp(detail.read_at)}`) : null);
  }

  page.repaintHome = () => {
    if (!model.open) return;
    const top = sheet.scrollTop;
    paint();
    sheet.scrollTop = top;
  };
  model.on('homes', page.repaintHome);
  model.on('places', page.repaintHome);
  model.on('mark', (id) => {
    if (id !== model.open) return;
    const home = model.home(id);
    if (model.marks[id]?.state === 'pass') return page.closeHome();
    sheet.querySelector('.headline').replaceWith(headline(home));
    page.refreshStage();
    return undefined;
  });
  document.addEventListener('keydown', (event) => {
    if (!model.open || event.defaultPrevented || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (event.key === 'Escape') (before ? leaveWindow : page.closeHome)();
    if (event.key === 'ArrowLeft') move(-1);
    if (event.key === 'ArrowRight') move(1);
  });
}

export const routeOf = (path) => path.map((leg) => ({
  walk: !leg.line, colour: leg.line ? lineLook(leg.line).colour : '#10213a', points: leg.points.map(([lat, lon]) => toXY(lat, lon)),
}));
