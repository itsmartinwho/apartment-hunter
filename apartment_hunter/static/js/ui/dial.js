// The sun over the city: drag it along its path, change the season, or let a day pass.

import { sunPosition, clockTime } from '../sun.js';
import { sunVector } from '../sky.js';
import { MONTHS, calm, clock, h, icon, s } from './dom.js';

const W = 236;
const H = 92;
const FROM = 5 * 60;
const TO = 21 * 60;
const xAt = (minutes) => 12 + ((minutes - FROM) / (TO - FROM)) * (W - 24);
const yAt = (height) => 74 - Math.max(-8, height) * 0.86;

export function mountDial(page, root) {
  const { city } = page;
  const today = new Date();
  const seasons = [
    { label: 'Today', month: today.getMonth(), day: today.getDate() },
    { label: 'Dec', month: 11, day: 21 }, { label: 'Mar', month: 2, day: 20 }, { label: 'Jun', month: 5, day: 21 },
  ];
  const now = today.getHours() * 60 + today.getMinutes();
  const heightAt = (minutes, m = city.moment) => sunPosition(clockTime(m.year, m.month, m.day, minutes)).height;

  const path = s('path', { class: 'dial-path' });
  const past = s('path', { class: 'dial-past' });
  const ball = s('circle', { r: 10, class: 'dial-sun' });
  const picture = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'dial-arc', role: 'slider', tabindex: 0, 'aria-label': 'Time of day', 'aria-valuemin': FROM, 'aria-valuemax': TO },
    s('line', { x1: 0, x2: W, y1: 74, y2: 74, class: 'dial-ground' }), path, past, ball,
    [8, 12, 16].map((hour) => s('text', { x: xAt(hour * 60), y: 89, class: 'dial-hour' }, `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`)));
  const time = h('button', { type: 'button', class: 'dial-time', 'aria-expanded': 'false', onclick: () => { // Folded away on a small screen.
    time.setAttribute('aria-expanded', String(box.classList.toggle('is-open')));
  } });
  const play = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Let the day pass', 'data-tip': 'Let the day pass' }, icon('play', 18));
  const buttons = seasons.map((season) => h('button', { type: 'button', class: 'season', onclick: () => { stop(); set({ month: season.month, day: season.day }); } }, season.label));

  const box = h('section', { class: 'dial panel', 'aria-label': 'Sun and shadows' },
    h('div', { class: 'dial-head' }, time, play), picture, h('div', { class: 'seasons' }, buttons));
  root.append(box);

  const stations = h('button', { type: 'button', class: 'icon-button', 'aria-pressed': 'false', 'aria-label': 'Subway stations', 'data-tip': 'Subway stations', onclick: () => {
    city.showStations = !city.showStations;
    stations.setAttribute('aria-pressed', String(city.showStations));
    city.draw();
  } }, icon('train'));
  const needle = s('g', { class: 'needle' }, s('path', { d: 'M14 0 18.5 6h-9z', fill: 'currentColor' }));
  const compass = s('svg', { viewBox: '0 0 28 28', width: 28, height: 28, class: 'icon', 'aria-hidden': 'true' }, needle, s('text', { x: 14, y: 18.8, 'text-anchor': 'middle', class: 'north' }, 'N'));
  const turn = h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Turn the city', 'data-tip': 'Turn the city|The needle points north', onclick: () => city.turnBy(90) }, compass);
  root.append(h('div', { class: 'map-tools' },
    h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Closer', 'data-tip': 'Closer', 'data-zoom': 1, onclick: () => city.zoomBy(0.6) }, icon('plus')),
    h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Further', 'data-tip': 'Further', 'data-zoom': 1, onclick: () => city.zoomBy(1.7) }, icon('minus')),
    h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Show all', 'data-tip': 'Show all of them', onclick: () => (page.model.open ? page.openHome(page.model.open) : page.frame({ ms: 900 })) }, icon('frame')),
    turn, stations));
  let turned = null;
  city.onMove = () => {
    if (turned === city.view.bearing) return;
    turned = city.view.bearing;
    needle.style.setProperty('transform', `rotate(${-city.view.bearing}deg)`);
    throwShadows();
  };

  function draw() {
    const { minutes, month, day } = city.moment;
    let line = '';
    let done = '';
    for (let m = FROM; m <= TO; m += 20) {
      const point = `${line ? 'L' : 'M'}${xAt(m).toFixed(1)} ${yAt(heightAt(m)).toFixed(1)}`;
      line += point;
      if (m <= minutes) done += done ? point : point.replace('L', 'M');
    }
    path.setAttribute('d', line);
    past.setAttribute('d', done);
    const height = heightAt(minutes);
    ball.setAttribute('cx', xAt(minutes));
    ball.setAttribute('cy', yAt(height));
    ball.classList.toggle('is-down', height < 0);
    time.textContent = `${clock(minutes)}, ${MONTHS[month]} ${day}`;
    picture.setAttribute('aria-valuenow', minutes);
    picture.setAttribute('aria-valuetext', time.textContent);
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(seasons[i].month === month && seasons[i].day === day && (i === 0 || !(seasons[0].month === month && seasons[0].day === day)))));
    throwShadows();
  }

  // Panels throw their shadow the same way the buildings do.
  function throwShadows() {
    const { minutes, month, day } = city.moment;
    const height = heightAt(minutes);
    const sun = sunVector(sunPosition(clockTime(city.moment.year, month, day, minutes)));
    const long = height > 0 ? Math.min(9, 5 / Math.tan(Math.max(0.35, (height * Math.PI) / 180))) : 3;
    const turn = (city.view.bearing * Math.PI) / 180;
    const side = -(sun[0] * Math.cos(turn) - sun[1] * Math.sin(turn));
    const down = sun[0] * Math.sin(turn) + sun[1] * Math.cos(turn);
    document.documentElement.style.setProperty('--shade-x', `${(side * long).toFixed(1)}px`);
    document.documentElement.style.setProperty('--shade-y', `${Math.max(4, down * long).toFixed(1)}px`);
  }

  function set(moment) {
    city.setMoment(moment);
    draw();
    page.onMoment?.();
  }
  page.setMoment = set;

  const grab = (event) => {
    const box = picture.getBoundingClientRect();
    const share = ((event.clientX - box.left) / box.width) * W;
    stop();
    set({ minutes: Math.round(Math.min(TO, Math.max(FROM, FROM + ((share - 12) / (W - 24)) * (TO - FROM))) / 10) * 10 });
  };
  picture.addEventListener('pointerdown', (event) => {
    picture.setPointerCapture(event.pointerId);
    grab(event);
  });
  picture.addEventListener('pointermove', (event) => event.buttons && grab(event));
  picture.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -10, ArrowRight: 10, ArrowDown: -60, ArrowUp: 60 }[event.key];
    if (!step) return;
    event.preventDefault();
    stop();
    set({ minutes: Math.min(TO, Math.max(FROM, city.moment.minutes + step)) });
  });

  let running = 0;
  function stop() {
    page.touchedSun = true;
    cancelAnimationFrame(running);
    running = 0;
    play.replaceChildren(icon('play', 18));
  }
  play.addEventListener('click', () => {
    if (running) return stop();
    page.touchedSun = true;
    const { month, day, year } = city.moment;
    const up = (m) => heightAt(m, { year, month, day }) > -3;
    let first = FROM;
    let last = TO;
    while (!up(first)) first += 5;
    while (!up(last)) last -= 5;
    const was = city.moment.minutes;
    const from = was >= last - 20 ? first : was;
    const back = was >= last - 20 ? 10 * 60 + 30 : was; // The day ends, night shows for a moment, and the light comes back.
    const begun = performance.now();
    play.replaceChildren(icon('pause', 18));
    const step = (t) => {
      const minutes = from + ((t - begun) / 1000) * 55;
      const after = (minutes - last) / 55 - 1.1;
      if (after >= 1) {
        set({ minutes: back });
        return stop();
      }
      set({ minutes: after > 0 ? last + (back - last) * (after * after * (3 - 2 * after)) : Math.min(minutes, last) });
      running = requestAnimationFrame(step);
      return undefined;
    };
    running = requestAnimationFrame(step);
    return undefined;
  });

  // Now, while the sun is up; else mid-morning, so the city is never first seen in the dark.
  const light = heightAt(now, { year: today.getFullYear(), ...seasons[0] }) > 6;
  const start = light ? Math.round(now / 10) * 10 : 10 * 60 + 30;
  set({ year: today.getFullYear(), month: seasons[0].month, day: seasons[0].day, minutes: start });
  if (!calm()) { // Sunrise while the homes are being measured.
    const begun = performance.now();
    const rise = (t) => {
      const share = Math.min(1, (t - begun) / 2600);
      if (page.touchedSun) return;
      set({ minutes: 450 + (start - 450) * (1 - (1 - share) ** 3) });
      if (share < 1) requestAnimationFrame(rise);
    };
    if (start > 480) requestAnimationFrame(rise);
  }
}
