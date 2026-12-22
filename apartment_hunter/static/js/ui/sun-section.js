// A home's sun: when it comes in through the year, which way the home looks, and the view from its window.

import { DAY_FROM, SIDES, SIDE_NAMES, STEP, STEPS, homeLight, litShare, settle, sunTable } from '../sun.js';
import { MONTHS, clock, h, hours, icon, info, s, short, tipAt, hideTip } from './dom.js';

const ROW = 13;
const LEVELS = ['Low floor', 'Middle floor', 'High floor'];

export function sunSection(page, home) {
  const { model, city } = page;
  const mark = () => model.marks[home.id] || {};
  let light = homeLight(model.city, home, mark());
  if (!light?.levels.some((level) => level.sides.length)) {
    return h('section', { class: 'part-of-home' }, h('div', { class: 'part-head' }, icon('light', 24), h('h3', null, 'Sun unknown'),
      info(light ? 'On the map this building has no outside wall free to the sky.' : 'The listing has no place on the map that falls on a building.')));
  }
  const root = h('section', { class: 'part-of-home sun-part' });
  let look = null; // The side whose window is shown.

  const levelNow = () => {
    const level = light.levels[light.level ?? (light.levels.length === 3 ? 1 : 0)];
    return level?.sides.length ? level : light.levels.find((other) => other.sides.length);
  };
  const brightest = () => {
    const from = light.sides ? levelNow().sides.filter((side) => light.sides.includes(side.side)) : levelNow().sides;
    return [...from].sort((a, b) => b.hours.year - a.hours.year)[0];
  };

  function pickSide(letter) {
    const now = light.sideFrom === 'you' ? light.sides : '';
    const next = now.includes(letter) ? now.replace(letter, '') : SIDES.filter((x) => x === letter || (now.length < 2 && now.includes(x))).join('');
    look = next ? letter : null;
    model.mark(home.id, { side: next || null });
    light = settle(light, mark(), home);
    paint();
  }

  function title() {
    if (light.expected === null) return 'Sun unknown on this floor';
    if (light.exact || (light.sides && light.high - light.low < 0.3)) return light.expected < 0.05 ? 'No direct sun' : `${short(light.expected)} hours of sun a day`;
    return `${short(light.low)} to ${short(light.high)} hours of sun a day`;
  }

  // Month by month, five in the morning to nine at night: gold where the sun comes in.
  function yearChart() {
    const share = litShare(levelNow(), light.sides);
    const sun = sunTable();
    const canvas = h('canvas', { width: STEPS, height: 12, class: 'sun-year', role: 'img', 'aria-label': `When the sun comes in: ${title()}` });
    const c = canvas.getContext('2d');
    for (let m = 0; m < 12; m += 1) {
      for (let i = 0; i < STEPS; i += 1) {
        const at = m * STEPS + i;
        const lit = share[at];
        c.fillStyle = sun.height[at] < 0 ? '#dfe7f1' : lit > 0 ? `rgb(${mix(lit)})` : '#b4c7e0';
        c.fillRect(i, m, 1, 1);
      }
    }
    const cursor = h('span', { class: 'sun-cursor' });
    const place = () => {
      const { month, minutes } = city.moment;
      cursor.style.left = `${((minutes - DAY_FROM) / (STEPS * STEP)) * 100}%`;
      cursor.style.top = `${((month + 0.5) / 12) * 100}%`;
    };
    place();
    page.onMoment = () => {
      place();
      windowPicture();
    };
    const spot = (event) => {
      const box = canvas.getBoundingClientRect();
      const i = Math.min(STEPS - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * STEPS)));
      const m = Math.min(11, Math.max(0, Math.floor(((event.clientY - box.top) / box.height) * 12)));
      return { i, m, box };
    };
    canvas.addEventListener('pointermove', (event) => {
      const { i, m, box } = spot(event);
      const at = m * STEPS + i;
      const state = sun.height[at] < 0 ? 'before sunrise or after sunset' : share[at] >= 0.99 ? 'sun comes in' : share[at] > 0 ? 'sun on some sides' : 'in the shade';
      tipAt({ left: event.clientX, top: box.top + (m / 12) * box.height, bottom: box.top + ((m + 1) / 12) * box.height, width: 0 }, `${MONTHS[m]}, ${clock(DAY_FROM + i * STEP)}|${state}`);
    });
    canvas.addEventListener('pointerleave', hideTip);
    canvas.addEventListener('click', (event) => {
      const { i, m } = spot(event);
      page.touchedSun = true;
      page.setMoment({ month: m, day: 15, minutes: DAY_FROM + i * STEP });
    });
    return h('div', { class: 'sun-grid' },
      h('div', { class: 'sun-months' }, MONTHS.map((name, i) => h('span', { style: { height: `${ROW}px` } }, i % 2 ? '' : name))),
      h('div', { class: 'sun-field', style: { height: `${ROW * 12}px` } }, canvas, cursor),
      h('div', { class: 'sun-hours' }, [6, 9, 12, 15, 18].map((hour) => h('span', { style: { left: `${((hour * 60 - DAY_FROM) / (STEPS * STEP)) * 100}%` } }, `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`))));
  }

  // The building from above, as on the map, each open side with its sun.
  function sides() {
    const level = levelNow();
    const best = Math.max(...level.sides.map((side) => side.hours.year), 0.1);
    const b = light.building;
    const rings = [];
    for (let solid = model.city.firstSolid[b]; solid < model.city.firstSolid[b + 1]; solid += 1) rings.push([...model.city.ring(solid)]);
    const turn = (-29 * Math.PI) / 180; // Avenues upright, like the city behind.
    const spin = (x, y) => [x * Math.cos(-turn) - y * Math.sin(-turn), -(x * Math.sin(-turn) + y * Math.cos(-turn))];
    const [x0, y0, x1, y1] = model.city.box.subarray(b * 4, b * 4 + 4);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const flat = rings.map((ring) => {
      const out = [];
      for (let i = 0; i < ring.length; i += 2) out.push(spin(ring[i] - cx, ring[i + 1] - cy));
      return out;
    });
    const reach = Math.max(...flat.flat().map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
    const k = 34 / reach;
    const plan = s('svg', { viewBox: '-60 -60 120 120', class: 'plan', 'aria-hidden': 'true' },
      flat.map((ring) => s('path', { d: `M${ring.map(([x, y]) => `${(x * k).toFixed(1)} ${(y * k).toFixed(1)}`).join('L')}Z`, class: 'plan-shape' })),
      level.sides.map((side) => {
        const [dx, dy] = spin(Math.sin((side.azimuth * Math.PI) / 180), Math.cos((side.azimuth * Math.PI) / 180));
        const [px, py] = spin(side.x - cx, side.y - cy);
        const size = 4 + (side.hours.year / best) * 11;
        const on = !light.sides || light.sides.includes(side.side);
        return s('path', { d: `M${px * k + dx * 5 - dy * size * 0.6} ${py * k + dy * 5 + dx * size * 0.6}L${px * k + dx * (5 + size)} ${py * k + dy * (5 + size)}L${px * k + dx * 5 + dy * size * 0.6} ${py * k + dy * 5 - dx * size * 0.6}Z`, class: `plan-ray${on ? '' : ' is-off'}` });
      }));
    const said = light.sideFrom === 'listing' ? 'The listing says it faces' : light.sideFrom === 'you' ? 'You said it faces' : 'Which way does it face?';
    return h('div', { class: 'sides' }, plan, h('div', { class: 'sides-pick' },
      h('span', { class: 'field-name' }, said),
      h('div', { class: 'choices' }, level.sides.map((side) => h('button', {
        type: 'button', class: 'choice', 'aria-pressed': String(Boolean(light.sides?.includes(side.side))), onclick: () => pickSide(side.side),
      }, h('b', null, SIDE_NAMES[side.side][0].toUpperCase() + SIDE_NAMES[side.side].slice(1)), h('span', null, hours(side.hours.year).replace(' of sun', ''))))),
      light.levels.length > 1 ? [h('span', { class: 'field-name' }, 'Floor not stated'), h('div', { class: 'choices' }, light.levels.map((level_, i) => h('button', {
        type: 'button', class: 'choice', 'aria-pressed': String(light.level === i), onclick: () => {
          model.mark(home.id, { level: light.level === i ? null : i });
          light = settle(light, mark(), home);
          paint();
        },
      }, LEVELS[light.levels.length === 3 ? i : i * 2])))] : null));
  }

  const frame = h('div', { class: 'window-view' });
  let drawing = 0;
  function windowPicture() {
    clearTimeout(drawing);
    drawing = setTimeout(() => {
      const side = levelNow().sides.find((x) => x.side === look) || brightest();
      if (!side || !root.isConnected) return;
      const eye = [side.x, side.y, levelNow().z];
      const picture = city.lookFrom(eye, side.azimuth, levelNow().z > 40 ? -4 : 6, 1040, 560, 64);
      frame.hidden = !picture;
      if (!picture) return;
      frame.replaceChildren(picture, h('span', { class: 'window-bars', 'aria-hidden': 'true' }), h('button', {
        type: 'button', class: 'button window-go', onclick: () => page.stepToWindow(eye, side.azimuth, levelNow().z > 40 ? -4 : 6),
      }, icon('eye'), 'Look around'), h('span', { class: 'window-side' }, `${SIDE_NAMES[side.side]} window, ${clock(city.moment.minutes)}`));
    }, 60);
  }

  function paint() {
    root.replaceChildren(...[
      h('div', { class: 'part-head' }, icon('light', 24), h('h3', null, title()),
        info('Worked out from the shape of every building around, for a clear day.|Trees, balconies, curtains and clouds are not counted.|Sun lower than 3 degrees is left out.')),
      light.expected === null ? null : h('p', { class: 'quiet sun-seasons' }, h('span', null, 'Shortest day ', h('b', null, `${short(light.winter)} h`)), h('span', null, 'Longest day ', h('b', null, `${short(light.summer)} h`))),
      yearChart(), sides(), frame].filter(Boolean));
    windowPicture();
  }
  paint();
  return root;
}

// From pale to full sun, never through the shade's blue: the two would mix to olive.
const mix = (share) => [255, 240, 196].map((v, i) => Math.round(v + ([255, 184, 0][i] - v) * share)).join(',');
