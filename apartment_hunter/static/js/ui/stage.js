// What the city shows for each view: the five in gold, the other homes as dots, the way to work, the visiting round.

import { hasPoint, isNum, toXY } from '../geo.js';
import { LENSES } from '../lens.js';
import { h, lineLook, money, placeName, tipAt, hideTip, bedsWord } from './dom.js';

const TONES = { 1: '#e79a00', 2: '#5f86c4', 3: '#93abd0', 4: '#b9c7dc' };
const QUIET = '#8fa6c6';
const OUT = '#7f93b1';

export function mountStage(page) {
  const { model, city } = page;
  page.hover = null;

  city.stations = model.transit.stations.map((station) => {
    const [x, y] = toXY(station.lat, station.lon);
    const looks = station.lines.map(lineLook);
    return { ...station, x, y, colours: looks.map((l) => l.colour), inks: looks.map((l) => l.ink) };
  });

  const paintPlaces = () => {
    city.places = (page.welcome && !page.asksPlace ? [] : model.places).map((place) => {
      const [x, y] = toXY(place.lat, place.lon);
      return { x, y, label: place.label };
    });
    city.draw();
  };
  page.paintPlaces = paintPlaces;
  model.on('places', paintPlaces);
  model.on('change', (patch) => patch.places && paintPlaces());
  paintPlaces();

  const pinFor = (home, number, spot) => ({
    id: home.id, x: spot.x, y: spot.y, z: spot.z, lift: 34,
    element: h('button', {
      type: 'button', class: `pin${page.hover === home.id ? ' is-hot' : ''}${model.open === home.id ? ' is-open' : ''}`,
      'aria-label': `${number}. ${placeName(home)}`,
      onclick: () => page.openHome(home.id),
      onpointerenter: () => page.setHover(home.id), onpointerleave: () => page.setHover(null),
    }, h('span', { class: 'pin-stem' }), h('span', { class: 'pin-disc' }, String(number))),
  });

  // Homes the current view is about, numbered.
  const chosen = () => {
    if (model.view === 'plan') return page.plan ? page.plan.stops.map((stop) => stop.home) : model.kept();
    if (page.welcome) return page.lens === 'sun' || page.lens === 'rent' ? [] : model.five.slice(0, 3);
    return model.five;
  };

  page.refreshStage = () => {
    if (!model.city) return;
    const main = chosen().filter(hasPoint);
    const open = model.open && model.home(model.open);
    if (open && hasPoint(open) && !main.some((home) => home.id === open.id)) main.push(open);
    const ids = new Set(main.map((home) => home.id));
    const lens = !open && model.view !== 'plan' ? LENSES[page.lens] : null;
    const shown = page.welcome ? model.homes : lens ? model.besides(lens.limit) : model.ranked;
    const dots = shown.filter((home) => hasPoint(home) && !ids.has(home.id)).map((plain) => {
      const spot = model.spot(plain);
      const home = model.rankedById.get(plain.id);
      const full = model.view === 'all';
      const at = { id: plain.id, x: spot.x, y: spot.y, z: spot.z, strong: page.hover === plain.id };
      if (!home) return { ...at, colour: OUT, size: 2.4, fade: 0.6 }; // Outside the limits.
      const value = lens?.value(home, model);
      if (lens) return { ...at, colour: isNum(value) ? lens.colour(value) : OUT, size: full ? 4 + home.score * 4 : 5.2, fade: 1 };
      return { ...at, colour: full ? TONES[home.tier] : QUIET, size: full ? 4 + home.score * 4 : page.welcome ? 4.4 : 3.2, fade: open ? 0.35 : full ? 1 : 0.75 };
    }).sort((a, b) => a.size - b.size);
    const pins = [];
    const picks = [];
    main.forEach((home) => {
      const spot = model.spot(home);
      const place = chosen().findIndex((item) => item.id === home.id);
      const alone = Boolean(open);
      const strength = open ? (home.id === open.id ? 1 : 0.35) : page.hover ? (page.hover === home.id ? 1 : 0.55) : 0.9;
      if (spot.building >= 0) picks.push({ building: spot.building, x: spot.x, y: spot.y, strength, ...floorBand(model, home, open) });
      if (!alone || home.id === open.id) pins.push(pinFor(home, place >= 0 ? place + 1 : home.rank || '', spot));
    });
    city.setHomes({ dots, picks, pins, route: page.route || null });
  };

  const showTip = (id, at) => {
    const home = id && model.home(id);
    if (!home) return hideTip();
    const box = city.stage.getBoundingClientRect();
    tipAt({ left: box.left + at.x, top: box.top + at.y - 8, bottom: box.top + at.y + 8, width: 0 },
      h('span', { class: 'dot-tip' },
        home.photos?.[0] ? h('img', { src: home.photos[0], alt: '', width: 96, height: 64 }) : null,
        h('span', null, h('b', null, money(home.price)), h('span', null, placeName(home)),
          h('span', null, [bedsWord(home), home.area_name].filter(Boolean).join(', ')),
          LENSES[page.lens] && isNum(LENSES[page.lens].value(home, model)) ? h('span', null, LENSES[page.lens].one(LENSES[page.lens].value(home, model))) : null)));
    return undefined;
  };
  city.onDot = showTip;
  city.onOpen = (id) => page.openHome(id);

  page.setHover = (id) => {
    if (page.hover === id) return;
    page.hover = id;
    for (const el of document.querySelectorAll('[data-home]')) el.classList.toggle('is-hot', el.dataset.home === id);
    page.refreshStage();
  };

  // Space the panels leave free, measured, so the city always centres on what can be seen.
  page.frame = ({ ms, only, also = [], closest = only ? 800 : 1700 } = {}) => {
    const homes = (only || (page.welcome ? model.homes : chosen())).filter(hasPoint);
    city.setPad(page.pad());
    if (!homes.length) return;
    const points = homes.flatMap((home) => { // The pin and the foot of the building, so neither ends under a panel.
      const spot = model.spot(home);
      return [[spot.x, spot.y, spot.z + 30], [spot.x, spot.y, 0]];
    });
    city.frameAll([...points, ...also.map((place) => [...toXY(place.lat, place.lon), 0])], { ms, closest });
  };

  page.pad = () => {
    if (page.welcome) return page.helloPad();
    const wide = window.innerWidth > 1100;
    const area = (name) => {
      const el = document.querySelector(name);
      return el && el.getClientRects().length ? el.getBoundingClientRect() : null;
    };
    const sheet = document.querySelector('.sheet.is-on'); // Still sliding in, so ask for its size, not its place.
    const sheetArea = sheet && { left: window.innerWidth - sheet.offsetWidth };
    // The city runs under the header on a wide screen, and has its own place below it on a narrow one.
    const pad = wide ? { left: 30, right: 30, top: 134, bottom: 76 } : { left: window.innerWidth >= 700 ? 44 : window.innerHeight > 740 ? 92 : 150, right: 62, top: 128, bottom: 58 };
    const left = wide && (area('.matters') || area('.dial'));
    const right = wide && (sheetArea || area('.side:not([hidden])'));
    if (left) pad.left = left.right + 40;
    const lens = wide && area('.lens');
    if (lens) pad.top = Math.max(pad.top, lens.bottom + 70); // A pin stands taller than its building.
    if (right) pad.right = window.innerWidth - right.left + 40;
    return pad;
  };

  model.on('rank', () => page.refreshStage());
  model.on('light', () => {
    page.refreshStage();
    if (!page.framed) {
      page.framed = true;
      page.frame({ ms: 2200 });
    }
  });
  let resizing;
  window.addEventListener('resize', () => {
    clearTimeout(resizing);
    resizing = setTimeout(() => !model.open && page.frame({ ms: 300 }), 180);
  });
}

// The storeys the home is on, in metres above the ground.
function floorBand(model, home, open) {
  const light = model.light.get(home.id);
  if (!light || !open || open.id !== home.id) return {};
  const step = light.height / light.storeys;
  const zs = light.levels.map((level) => level.z);
  const mark = model.marks[home.id];
  const z = light.levels.length === 1 ? zs[0] : mark && mark.level !== null && zs[mark.level] !== undefined ? zs[mark.level] : null;
  return z === null ? {} : { from: Math.max(0, z - step / 2), to: z + step / 2 };
}
