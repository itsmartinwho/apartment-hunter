// Small helpers every part of the page uses: building elements, icons, words for numbers, one tooltip.
// Listing text comes from websites, so nothing here ever turns text into HTML.

import { isNum } from '../geo.js';

export const $ = (selector, root = document) => root.querySelector(selector);

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'htmlFor' || key === 'indeterminate') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
export function s(tag, props, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value);
  }
  el.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// Icons: 24 by 24, drawn with one line weight.
const ICONS = {
  cost: 'M12 3v18M16.5 7.5c-.8-1.4-2.4-2-4.5-2-2.6 0-4.3 1.2-4.3 3.1 0 4.5 9 2.3 9 6.8 0 2-1.8 3.2-4.7 3.2-2.3 0-4-.8-4.8-2.4',
  location: 'M12 21s6.5-6.2 6.5-11.3A6.5 6.5 0 0 0 5.5 9.7C5.5 14.8 12 21 12 21zM12 12a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z',
  light: 'M12 16.2a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4zM12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6',
  space: 'M4 9.5V4h5.5M20 14.5V20h-5.5M4 4l6.5 6.5M20 20l-6.5-6.5',
  ready: 'M14 11.5a4.7 4.7 0 1 0-3.2 1.3L12 14h2v2h2v2h4v-3.3l-5.6-5.5M8.2 7.7h.01',
  fair: 'M12 4v16M8 20h8M5 7.5h14M5 7.5l-2.7 6.2h5.4zM19 7.5l-2.7 6.2h5.4z',
  bed: 'M3.5 18.5V6M3.5 15h17v3.5M20.5 15v-2.5a3 3 0 0 0-3-3H11V15M7.2 12.2a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  search: 'M10.8 17.3a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.6 15.6 20.5 20.5',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6zM9 19.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z',
  close: 'M6 6l12 12M18 6 6 18',
  keep: 'M7 4h10v16l-5-4-5 4z',
  pass: 'M5 12h14',
  back: 'M14.5 5.5 8 12l6.5 6.5',
  next: 'M9.5 5.5 16 12l-6.5 6.5',
  down: 'M6 9.5l6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  frame: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  train: 'M8 3.5h8a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 16 17.5H8A2.5 2.5 0 0 1 5.5 15V6A2.5 2.5 0 0 1 8 3.5zM5.5 11.5h13M9 14.5h.01M15 14.5h.01M8.5 17.5 6.5 21M15.5 17.5l2 3.5',
  walk: 'M13 5.2h.01M10.5 21l1.7-5.5-2.2-2.3 1-4.7 3 .5 1.5 2.5 2.5 1M11 8.5 8 10.5 7.5 13M12.2 15.5l2.3 2L15.5 21',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8 5.5v13M16 5.5v13',
  window: 'M5 3.5h14v17H5zM12 3.5v17M5 12h14',
  compare: 'M4 5h6.5v14H4zM13.5 5H20v14h-6.5z',
  words: 'M4 5.5h16v10.5H11l-4.5 4v-4H4z',
  undo: 'M8.5 5 4 9.5 8.5 14M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3',
  calendar: 'M4 6h16v14H4zM4 10.5h16M8.5 3.5V7M15.5 3.5V7',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  link: 'M13 5h6v6M19 5l-9 9M10 6H5v13h13v-5',
  info: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 11v5M12 8h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  list: 'M4 6.5h16M4 12h16M4 17.5h16',
  warn: 'M12 4 21 19.5H3zM12 10v4.5M12 17h.01',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z',
  photo: 'M4 7.5h3.5L9 5h6l1.5 2.5H20V19H4zM12 16.2a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8z',
  edit: 'M4.5 19.5l1-4L16 5l3 3L8.5 18.5zM13.5 7.5l3 3',
  remove: 'M5 7h14M9.5 7V4.5h5V7M7 7l.8 12.5h8.4L17 7M10.3 10.5V16M13.7 10.5V16',
  key: 'M8 15.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12.5 11H21v3.5M17.5 11v3',
  download: 'M12 4v11.5M7 10.5l5 5 5-5M5 20h14',
  send: 'M20.5 3.5 10 14M20.5 3.5 14 20.5l-4-6.5-6.5-4z',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9M19.5 4.5V9H15',
};
export function icon(name, size = 20) {
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, class: 'icon', 'aria-hidden': 'true' },
    s('path', { d: ICONS[name], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

// Words for numbers ------------------------------------------------------------------------------------------------

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const SITE = { streeteasy: 'StreetEasy', zillow: 'Zillow' };
export const isText = (v) => typeof v === 'string' && v.trim() !== '';
export const money = (v) => (isNum(v) ? `$${Math.round(v).toLocaleString('en-US')}` : '');
export const count = (v) => (isNum(v) ? Math.round(v).toLocaleString('en-US') : '');
export const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const short = (v) => String(Math.round(v * 10) / 10);
export const hours = (v) => (v < 0.05 ? 'No direct sun' : `${short(v)} h of sun`);
export const ordinal = (n) => {
  const tail = n % 100;
  return `${n}${tail > 10 && tail < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
};
export const clock = (minutes) => {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = Math.round(minutes % 60);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
};

// "YYYY-MM-DD..." from the tool is local time already; reading it by hand avoids a shift to another day.
export function parseDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isText(text) ? text : '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
export function day(text) {
  const date = text instanceof Date ? text : parseDay(text);
  if (!date) return '';
  const near = Math.abs(date - Date.now()) < 300 * 86_400_000;
  return `${MONTHS[date.getMonth()]} ${date.getDate()}${near ? '' : `, ${date.getFullYear()}`}`;
}
export function stamp(text) {
  const m = /[T ](\d{2}):(\d{2})/.exec(isText(text) ? text : '');
  if (!m) return day(text);
  const today = parseDay(text)?.toDateString() === new Date().toDateString();
  return `${today ? 'today' : day(text)} at ${clock(+m[1] * 60 + +m[2])}`;
}
export const isoDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const placeName = (home) => [home.street, home.unit].filter(isText).join(' ') || home.title || 'Home';
export const bedsWord = (home) => (!isNum(home.beds) ? null : home.beds === 0 ? 'Studio' : plural(home.beds, 'bed'));
export function floorWord(home) {
  if (home.is_penthouse) return 'Penthouse';
  if (isNum(home.floor)) return home.floor <= 0 ? 'Ground floor' : `${ordinal(home.floor)} floor`;
  return null;
}
export function sizeWord(home) {
  if (home.sqft) return `${count(home.sqft)} ft²`;
  return home.sqft_estimated ? `about ${count(home.sqft_estimated)} ft²` : null;
}

// Subway lines, in the colours of the signs ------------------------------------------------------------------------

const LINES = {};
[['123', '#EE352E'], ['456', '#00933C'], ['7', '#B933AD'], ['ACE', '#0039A6'], ['BDFM', '#FF6319'], ['G', '#6CBE45'],
  ['JZ', '#996633'], ['L', '#7C858C'], ['NQRW', '#FCCC0A', '#10213A'], ['S', '#808183'], ['T', '#00ADD0']]
  .forEach(([letters, colour, ink = '#FFFFFF']) => [...letters].forEach((l) => { LINES[l] = { colour, ink }; }));
const SHOWN = { GS: 'S', FS: 'S', H: 'S', '6X': '6', '7X': '7', FX: 'F' };
export const lineLook = (line) => LINES[SHOWN[line] || line] || { colour: '#0F61A9', ink: '#FFFFFF' };
export function bullet(line) {
  const name = SHOWN[line] || line;
  const look = lineLook(line);
  return h('span', { class: `bullet${name.length > 1 ? ' is-long' : ''}`, style: { background: look.colour, color: look.ink } }, name);
}
export const bullets = (lines) => h('span', { class: 'bullets' }, [...new Set((lines || []).map((l) => SHOWN[l] || l))].map(bullet));

// One tooltip for the whole page: any element with data-tip, on hover or focus -------------------------------------

let tip = null;
export function startTips() {
  tip = h('div', { class: 'tip', role: 'tooltip', id: 'tip' });
  document.body.append(tip);
  const show = (event) => {
    const el = event.target.closest?.('[data-tip]');
    if (!el || (event.type === 'pointerover' ? event.pointerType === 'touch' : !el.matches(':focus-visible'))) return hideTip();
    tipAt(el.getBoundingClientRect(), el.dataset.tip);
    return undefined;
  };
  document.addEventListener('pointerover', show);
  document.addEventListener('focusin', show);
  document.addEventListener('click', (event) => { // Touch: a tap on an info mark shows it.
    const el = event.target.closest?.('.info[data-tip]');
    if (el) tipAt(el.getBoundingClientRect(), el.dataset.tip);
  });
  document.addEventListener('scroll', hideTip, true);
}
export function hideTip() {
  if (tip) tip.classList.remove('is-on');
}
export function tipAt(box, content) {
  if (!tip) return;
  if (typeof content === 'string') tip.replaceChildren(...content.split('|').map((line, i) => h(i && content.includes('|') ? 'span' : 'b', null, line)));
  else tip.replaceChildren(content);
  if (typeof content === 'string' && !content.includes('|')) tip.replaceChildren(h('span', null, content));
  tip.classList.add('is-on');
  const own = tip.getBoundingClientRect();
  const x = Math.max(10, Math.min(window.innerWidth - own.width - 10, box.left + box.width / 2 - own.width / 2));
  const above = box.top - own.height - 10;
  tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(above > 8 ? above : box.bottom + 10)}px)`;
}
export const info = (text) => h('button', { type: 'button', class: 'info', 'aria-label': text.replaceAll('|', '. '), 'data-tip': text }, icon('info', 16));

export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Moves elements that kept their key from where they were to where they are now.
export function glide(container, change) {
  if (calm()) return change();
  const before = new Map([...container.children].map((el) => [el.dataset.key, el.getBoundingClientRect()]));
  change();
  for (const el of container.children) {
    const old = before.get(el.dataset.key);
    const now = el.getBoundingClientRect();
    if (!old) {
      el.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.7,.2,1)' });
    } else if (Math.abs(old.left - now.left) > 1 || Math.abs(old.top - now.top) > 1) {
      el.animate([{ transform: `translate(${old.left - now.left}px, ${old.top - now.top}px)` }, { transform: 'none' }],
        { duration: 460, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  return undefined;
}
