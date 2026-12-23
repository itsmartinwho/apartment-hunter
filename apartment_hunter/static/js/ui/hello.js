// The first screen: a sentence is typed, each part of it becomes a filter, and the city answers. Then it is the visitor's
// turn to type. All of it runs on the example homes, and one button leads to real ones.

import { LENSES } from '../lens.js';
import { wishesToSettings } from '../wishes.js';
import { bedsWord, calm, count, h, icon, money } from './dom.js';
import { photoOf } from './five.js';
import { lensPlot } from './lens-panel.js';
import { routeOf } from './home.js';
import { sayLater, wishBox } from './wish-box.js';

export const EXAMPLE = 'One bedroom under $4,500, 3 hours of sun, 25 minutes to Union Square, fair rent';
const KEYS = { sun: 'sun', trip: 'trip', rent: 'fair' }; // Lens to the part of the sentence that sets it.
const TYPE_MS = 34;
const READ_MS = 520; // After a plain part,
const LOOK_MS = 2700; // and after one the city shows.
const DAY = { month: 2, day: 20, from: 7 * 60 + 20, to: 17 * 60 + 40, ms: 2500 };

export function mountHello(page) {
  const { model, city } = page;
  const start = model.limits;
  const total = model.homes.length;
  let playing = true;
  let touched = false;

  const out = h('div', { class: 'hello-out' });
  const rows = h('ul', { class: 'funnel' });
  const box = wishBox(page, { placeholder: EXAMPLE, onread: () => {
    if (!playing && LENSES[page.lens] && !box.parts().some((p) => p.lens === page.lens)) look(null);
    paint();
    if (!playing && !page.lens) toBest(900);
  } });
  const toBest = (ms) => page.frame({ ...(model.five.length ? { only: model.five.slice(0, 3), closest: 6200 } : {}), ms });

  // Each part of the sentence with the example homes it leaves.
  function funnel() {
    const parts = box.parts();
    const row = (name, sign, n, more = {}, tools = null) => h('li', { class: more.on ? 'is-on' : null },
      h(more.press ? 'button' : 'div', { class: 'funnel-row', type: more.press ? 'button' : null, 'aria-pressed': more.press ? String(Boolean(more.on)) : null, onclick: more.press || null },
        icon(sign, 20), h('span', { class: 'funnel-name' }, name),
        h('span', { class: 'funnel-bar', style: { '--n': n === null ? 0 : n / total, '--least': n ? '3px' : '0px' } }), h('b', null, n === null ? '' : count(n))), tools);
    rows.replaceChildren(row('Example homes', 'list', total), ...parts.map((part, i) => {
      const upTo = wishesToSettings(parts.slice(0, i + 1), { limits: start, areas: model.areas }).limits;
      const n = Object.keys(upTo).length ? model.fitting({ ...start, ...upTo }) : null;
      if (part.needs) return h('li', null, h('button', { type: 'button', class: 'funnel-row is-asking', onclick: () => page.openPlaces() }, icon(part.icon, 20), h('span', { class: 'funnel-name' }, part.text.replace(/ to .*/, ' to work')), h('span', { class: 'funnel-ask' }, 'Where is it?')));
      const drop = h('button', { type: 'button', class: 'icon-button funnel-drop', 'aria-label': `Remove ${part.text}`, onclick: () => {
        touch();
        box.drop(part);
      } }, icon('close', 16));
      return row(part.text, part.icon, part.weights && !part.limits ? null : n, { on: part.lens && part.lens === page.lens, press: part.lens ? () => {
        touch();
        look(page.lens === part.lens ? null : part.lens);
        paint();
      } : null }, drop);
    }));
    rows.scrollTo({ left: rows.scrollWidth, behavior: calm() ? 'auto' : 'smooth' }); // One line on a phone: the newest shows.
  }

  const measure = (id, home) => {
    const value = LENSES[id].value(home, model);
    if (typeof value === 'number') return h('li', null, icon(LENSES[id].icon, 16), LENSES[id].one(value));
    return id === 'rent' ? h('li', { class: 'is-unknown' }, icon('fair', 16), 'None similar') : null;
  };
  const best = () => h('ol', { class: 'hello-best' }, model.five.slice(0, 3).map((home, i) => h('li', { 'data-home': home.id },
    h('button', { type: 'button', class: 'panel', 'aria-label': `Open ${home.street}`, onclick: () => page.openHome(home.id), onpointerenter: () => page.setHover(home.id), onpointerleave: () => page.setHover(null) },
      h('span', { class: 'hello-photo' }, h('img', { src: photoOf(home), alt: '' }), h('span', { class: 'num' }, String(i + 1))),
      h('span', { class: 'hello-home' }, h('b', { class: 'rent' }, money(home.price)), h('span', { class: 'facts' }, [bedsWord(home), home.area_name].filter(Boolean).join(', ')),
        h('ul', { class: 'hello-measures' }, ['sun', 'trip', 'rent'].map((id) => measure(id, home))))))));

  let plot = null;
  function paint() {
    funnel();
    if (LENSES[page.lens]) {
      if (plot?.id !== page.lens) {
        const id = page.lens;
        plot = { id, el: lensPlot(page, id, { onset: (lens, value) => {
          touch();
          const part = box.parts().find((p) => p.key === KEYS[lens]);
          if (value === LENSES[lens].off) return part && box.drop(part);
          return box.swap(KEYS[lens], LENSES[lens].say(value, model));
        } }) };
        out.replaceChildren(h('div', { class: 'hello-plot panel' }, plot.el));
      } else plot.el.paint();
      return;
    }
    plot = null;
    if (playing && !box.parts().length) return out.replaceChildren();
    if (playing) return undefined;
    return out.replaceChildren(model.five.length ? best() : h('p', { class: 'hello-none panel' }, 'No example home fits all of it'));
  }

  // What the city shows for one part: a day passing, the ways there, or the rents.
  let day = 0;
  const stopDay = () => cancelAnimationFrame(day);
  function passDay() {
    stopDay();
    if (calm()) return;
    page.touchedSun = true;
    const was = { ...city.moment };
    const begun = performance.now();
    const step = (t) => {
      const share = Math.min(1, (t - begun) / DAY.ms);
      page.setMoment({ month: DAY.month, day: DAY.day, minutes: DAY.from + (DAY.to - DAY.from) * share });
      if (share < 1 && page.welcome) day = requestAnimationFrame(step);
      else page.setMoment({ ...was, minutes: 10 * 60 + 30 });
    };
    day = requestAnimationFrame(step);
  }
  function look(id) {
    page.lens = id;
    page.asksPlace = box.parts().some((p) => p.place);
    page.paintPlaces();
    page.route = id === 'trip' && model.places.length ? model.five.slice(0, 3).flatMap((home) => routeOf(model.pathTo(home, 0))) : null;
    if (id === 'sun') passDay();
    page.refreshStage();
  }

  // The visitor takes over: the sentence is whole at once, and theirs.
  function finish() {
    if (!playing) return;
    playing = false;
    box.set(EXAMPLE);
    look(null);
    paint();
  }
  function touch() {
    finish();
    touched = true;
  }
  box.input.addEventListener('focus', () => {
    const first = playing || !touched;
    touch();
    look(null);
    paint();
    if (first) box.input.select();
  });
  box.input.addEventListener('input', () => { touched = true; });

  const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
  async function play() {
    if (calm()) return finish();
    const parts = box.reader.read(EXAMPLE);
    await wait(700);
    for (let n = 1; n <= EXAMPLE.length && playing; n += 1) {
      box.input.value = EXAMPLE.slice(0, n);
      const now = parts.filter((p) => p.at[1] <= n);
      box.paint(now, n);
      const part = now[now.length - 1];
      if (part?.at[1] === n) {
        box.lay(now);
        look(part.lens || null);
        paint();
        if (part.lens) page.frame({ only: model.ranked.length ? model.ranked : null, also: part.lens === 'trip' ? model.places : [], closest: 5000, ms: 1300 }); // Closer with every part.
        await wait(part.lens ? LOOK_MS : READ_MS);
      } else await wait(TYPE_MS);
    }
    if (!playing) return undefined;
    playing = false;
    look(null);
    paint();
    return toBest(1800);
  }

  const panel = h('section', { class: 'hello-panel panel', 'aria-label': 'Apartment Hunter' },
    h('h2', null, 'Find your New\u00a0York apartment'),
    h('p', { class: 'hello-what' }, 'StreetEasy and Zillow in one search. Filter by real sun, your trip and fair rent.'),
    box, rows,
    h('div', { class: 'hello-do' },
      h('button', { type: 'button', class: 'button is-main is-big', onclick: () => page.search() }, 'Search real listings'),
      h('button', { type: 'button', class: 'button is-big hello-second', onclick: () => page.endWelcome() }, 'See an example')));
  const el = h('div', { class: 'hello' }, panel, out);
  document.body.append(el);

  page.helloPad = () => {
    const side = panel.getBoundingClientRect();
    const wide = window.innerWidth > 1100;
    const under = out.offsetHeight; // The plot or the three homes.
    return wide ? { left: side.right + 64, right: 60, top: 120, bottom: Math.max(150, under + 62) } : { left: 34, right: 34, top: side.bottom - city.stage.getBoundingClientRect().top + 84, bottom: Math.max(150, under + 44) };
  };
  page.endWelcome = () => {
    if (!page.welcome) return;
    finish();
    stopDay();
    if (touched) sayLater(box.input.value, model.places);
    if (!box.parts().length) box.set(EXAMPLE); // The example needs something to show.
    page.welcome = false;
    page.route = null;
    el.remove();
    document.body.classList.remove('is-welcome');
    page.paintPlaces();
    page.setLens('sun');
    page.city.resize(); // On a phone the city has just become smaller.
    page.frame({ ms: 1600 });
  };
  page.keepSaid = () => page.welcome && touched && sayLater(box.input.value, model.places);

  document.body.classList.add('is-welcome');
  funnel();
  // Once the sun of every home is known, the counts are right.
  let begun = false;
  const begin = () => {
    if (begun || !model.lightDone || !model.city) return;
    begun = true;
    if (playing) play();
    else paint();
  };
  model.on('light', begin);
  page.outlines.then(begin);
}
