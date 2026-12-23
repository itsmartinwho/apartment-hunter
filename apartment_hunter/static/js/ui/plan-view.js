// The homes kept, as one visiting day: the shortest round, who is in the sun when, and a way to take it along.

import { homeLight, litShare } from '../sun.js';
import { hasPoint } from '../geo.js';
import { planICS, planText, planVisits, sunnyTimes } from '../plan.js';
import { keepButton, photoOf } from './five.js';
import { bedsWord, bullet, clock, h, icon, info, isoDay, money, placeName, plural } from './dom.js';
import { routeOf } from './home.js';
import { toast } from './layers.js';

function nextSaturday() {
  const date = new Date();
  date.setDate(date.getDate() + ((6 - date.getDay() + 7) % 7 || 7));
  return isoDay(date);
}

export function mountPlan(page, root) {
  const { model } = page;
  const ask = { date: nextSaturday(), start: 600, visit: 25, from: '' };
  const panel = h('section', { class: 'side plan-side panel', 'aria-label': 'Your visits' });
  root.append(panel);

  const trips = new Map(); // The same pair is asked many times while the order is worked out.
  const between = (a, b) => {
    const key = `${a.lat},${a.lon}>${b.lat},${b.lon}`;
    if (!trips.has(key)) trips.set(key, model.tripBetween(a, b));
    return trips.get(key);
  };
  const sunny = (home, date) => {
    const light = homeLight(model.city, home, model.marks[home.id]);
    const level = light?.levels[light.level ?? (light.levels.length === 3 ? 1 : 0)];
    if (!level || !(light.sides || level.sides.length === 1)) return null; // Which way it faces is not known.
    const [y, m, d] = date.split('-').map(Number);
    return sunnyTimes(litShare(level, light.sides), y, m - 1, d);
  };

  function work() {
    const kept = model.kept();
    const homes = (kept.length ? kept : model.five).filter(hasPoint);
    const from = model.places.find((place) => place.id === ask.from) || null;
    page.plan = homes.length ? planVisits(homes, { ...ask, from, travel: between, sunny }) : null;
    if (!page.plan) {
      page.route = null;
      return;
    }
    const points = [from, ...page.plan.stops.map((stop) => stop.home)].filter(Boolean);
    page.route = points.slice(1).flatMap((to, i) => routeOf(model.pathBetween(points[i], to)));
  }

  function leg(trip) {
    if (!trip) return null;
    if (trip.unknown) return h('div', { class: 'plan-leg' }, icon('walk', 18), 'No way found: allow an hour');
    const rides = trip.legs.filter((x) => x.kind === 'ride');
    return h('div', { class: 'plan-leg' }, rides.length ? null : icon('walk', 18), rides.map((ride) => h('span', { class: 'plan-ride' }, bullet(ride.line), `${ride.from} to ${ride.to}`)), h('b', null, `${Math.max(1, Math.round(trip.minutes))} min`));
  }

  function sunWords(stop) {
    if (stop.sun === null) return null;
    if (stop.sun === 'in') return h('span', { class: 'plan-sun is-in' }, icon('light', 18), 'Sun comes in then');
    return h('span', { class: 'plan-sun' }, icon('light', 18), stop.sunAt ? `Sun ${clock(stop.sunAt[0])} to ${clock(stop.sunAt[1])}` : 'No sun that day');
  }

  function paint() {
    const on = model.view === 'plan';
    panel.hidden = !on || Boolean(model.open);
    if (!on || !model.city) return;
    work();
    const { plan } = page;
    if (!plan) {
      panel.replaceChildren(h('div', { class: 'side-head' }, h('h2', null, 'Nothing to visit yet')));
      return;
    }
    const kept = model.kept().length > 0; // Until something is kept, the plan is for the five.
    const again = (patch) => {
      Object.assign(ask, patch);
      paint();
      page.refreshStage();
      page.frame({ ms: 900 });
    };
    const option = (value, text, now) => {
      const el = h('option', { value }, text);
      el.selected = value === now;
      return el;
    };
    const last = plan.stops[plan.stops.length - 1];
    panel.replaceChildren(
      h('div', { class: 'side-head' }, h('h2', null, kept ? `Your ${plural(plan.stops.length, 'visit')}` : plan.stops.length > 1 ? `Your top ${plan.stops.length} in a day` : 'Your visit'), h('p', { class: 'plan-sum' }, `${clock(plan.stops[0].arrive)} to ${clock(last.leave)}, ${Math.round(plan.travelMinutes)} min on the way`,
        info('The shortest round by subway and on foot. When two are close, the one that shows more homes in their sun wins.|Times are typical, so agree on each visit with the agent.'))),
      h('div', { class: 'plan-asks' },
        h('label', null, 'Day', h('input', { type: 'date', class: 'date', value: ask.date, min: isoDay(new Date()), onchange: (event) => event.target.value && again({ date: event.target.value }) })),
        h('label', null, 'Start', h('select', { class: 'select', onchange: (event) => again({ start: +event.target.value }) }, Array.from({ length: 21 }, (_, i) => option(480 + i * 30, clock(480 + i * 30), ask.start)))),
        h('label', null, 'Each', h('select', { class: 'select', onchange: (event) => again({ visit: +event.target.value }) }, [15, 20, 25, 30, 45, 60].map((n) => option(n, `${n} min`, ask.visit)))),
        model.places.length ? h('label', null, 'From', h('select', { class: 'select', onchange: (event) => again({ from: event.target.value }) }, option('', 'The first home', ask.from), model.places.map((place) => option(place.id, place.label, ask.from)))) : null),
      h('ol', { class: 'stops' }, plan.stops.map((stop, i) => h('li', null, leg(stop.trip),
        h('div', { class: 'stop', 'data-home': stop.home.id, onpointerenter: () => page.setHover(stop.home.id), onpointerleave: () => page.setHover(null) },
          h('button', { type: 'button', class: 'card-open', 'aria-label': `Open ${placeName(stop.home)}`, onclick: () => page.openHome(stop.home.id) }),
          h('span', { class: 'num' }, String(i + 1)), photoOf(stop.home) ? h('img', { src: photoOf(stop.home), alt: '' }) : h('span'),
          h('div', { class: 'stop-body' }, h('b', { class: 'stop-time' }, clock(stop.arrive)), h('span', { class: 'place' }, placeName(stop.home)), h('span', { class: 'facts' }, [money(stop.home.price), bedsWord(stop.home), stop.home.area_name].filter(Boolean).join('  ·  ')), sunWords(stop)),
          h('div', { class: 'stop-do' }, keepButton(page, stop.home.id)))))),
      h('div', { class: 'side-foot' },
        h('button', { type: 'button', class: 'button is-main', onclick: () => {
          const file = new Blob([planICS(plan, { date: ask.date, stamp: Date.now() })], { type: 'text/calendar' });
          const link = h('a', { href: URL.createObjectURL(file), download: `apartment-visits-${ask.date}.ics` });
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 5000);
        } }, icon('calendar'), 'Add to calendar'),
        h('button', { type: 'button', class: 'button', onclick: async () => {
          try {
            await navigator.clipboard.writeText(planText(plan, { date: ask.date }));
            toast('Copied');
          } catch (error) {
            toast('The browser did not allow copying', null, { warn: true });
          }
        } }, icon('copy'), 'Copy as text')));
  }

  let before = null; // The day on the dial before the plan set its own.
  page.leavePlan = () => {
    if (before) page.setMoment(before);
    before = null;
  };
  page.enterPlan = () => {
    paint();
    if (!page.plan) return;
    before ||= { ...page.city.moment };
    const [, m, d] = ask.date.split('-').map(Number);
    page.touchedSun = true;
    page.setMoment({ month: m - 1, day: d, minutes: page.plan.stops[0].arrive });
  };
  model.on('view', paint);
  model.on('mark', () => {
    if (model.view !== 'plan') return;
    paint();
    page.refreshStage();
    page.frame({ ms: 900 });
  });
  model.on('places', () => {
    trips.clear();
    paint();
  });
  model.on('homes', paint);
  model.on('rank', () => page.framed && paint());
  paint();
}
