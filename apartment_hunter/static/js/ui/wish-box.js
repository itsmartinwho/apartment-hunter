// The sentence that sets the filters: what it understands lights up in the text as it is typed, and applies at once.

import { fetchPacked } from '../city-data.js';
import { parseAddresses } from '../places.js';
import { leastRent } from '../rank.js';
import { layWishes, readWishes } from '../wishes.js';
import { h } from './dom.js';

const APPLY_AFTER_MS = 260;
const FROM_PHOTOS = ['views', 'windows', 'renovation']; // Nobody looks at the photos of a visitor's own homes.
const KEY = 'apartment-hunter-said';

let book = null;
export const addresses = () => {
  book ||= fetchPacked('data/addresses.json.gz').then((buffer) => parseAddresses(new TextDecoder().decode(buffer)));
  return book;
};

// What was typed on the first screen goes along to the visitor's own search.
export const sayLater = (text, places = []) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ text, places: places.filter((p) => !String(p.id).startsWith('said-')) }));
  } catch { /* Private windows: they type it again. */ }
};
export const saidBefore = () => {
  try {
    const { text = '', places = [] } = JSON.parse(sessionStorage.getItem(KEY)) || {};
    return { text, places };
  } catch {
    return { text: '', places: [] };
  }
};

export function readerOf(page) {
  const { model } = page;
  let known = null;
  // A visitor's own search never starts at the cheapest rent there is.
  const sensible = (part) => (page.own && part.limits?.price_max && !part.limits.price_min ? { ...part, limits: { ...part.limits, price_min: leastRent(part.limits.price_max) } } : part);
  return {
    load: () => addresses().then((found) => { known = found; }).catch(() => {}),
    read: (text) => readWishes(text, {
      areas: model.areas, stations: model.transit.stations, neighborhoods: model.outlines || [], addresses: known,
      places: model.places, unjudged: page.own ? FROM_PHOTOS : [],
    }).map(sensible),
  };
}

// `onread(parts)` hears what was understood, after it was applied.
export function wishBox(page, { text = '', placeholder = '', label = 'What you are looking for', onread = null, apply = true } = {}) {
  const { model } = page;
  const reader = readerOf(page);
  const paper = h('div', { class: 'wish-paper', 'aria-hidden': 'true' });
  const input = h('textarea', { class: 'wish-input', rows: 1, maxlength: 600, placeholder, 'aria-label': label, spellcheck: 'false', autocapitalize: 'sentences' });
  const el = h('div', { class: 'wish-box' }, paper, input);
  let held = new Map();
  let parts = [];
  let waiting = 0;

  function paint(now = parts, upTo = input.value.length) {
    const typed = input.value;
    const out = [];
    let at = 0;
    for (const { at: [from, to], needs } of now) {
      if (to > upTo || from < at) continue;
      out.push(typed.slice(at, from), h('mark', { class: needs ? 'is-asking' : null }, typed.slice(from, to)));
      at = to;
    }
    paper.replaceChildren(...out, `${typed.slice(at)}\u200b`);
  }
  function lay(now) {
    parts = now;
    if (apply) {
      const { patch, held: next } = layWishes(now, model, held);
      held = next;
      if (Object.keys(patch).length) model.change(patch);
    }
    onread?.(now);
  }
  const read = () => {
    clearTimeout(waiting);
    const now = reader.read(input.value);
    paint(now);
    lay(now);
  };
  input.addEventListener('focus', () => reader.load().then(() => input.value && read()), { once: true });
  input.addEventListener('input', () => {
    paint(reader.read(input.value));
    clearTimeout(waiting);
    waiting = setTimeout(read, APPLY_AFTER_MS);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault(); // One sentence, so Enter means done.
    read();
    input.blur();
  });
  // A place it had to ask for has been given.
  model.on('places', () => parts.some((p) => p.needs) && read());

  el.input = input;
  el.reader = reader;
  el.parts = () => parts;
  el.paint = paint;
  el.lay = lay;
  el.set = (value, { quiet = false } = {}) => {
    input.value = value;
    if (quiet) paint([]);
    else read();
  };
  // Trades the words of one part for others, as when its slider moves.
  el.swap = (key, words) => {
    const part = parts.find((p) => p.key === key);
    const typed = input.value.trimEnd();
    if (part) el.set(input.value.slice(0, part.at[0]) + words + input.value.slice(part.at[1]));
    else if (words) el.set(typed ? `${typed.replace(/[,.]$/, '')}, ${words}` : words);
  };
  // Takes one part out, with the comma it leaves behind.
  el.drop = (part) => el.set((input.value.slice(0, part.at[0]) + input.value.slice(part.at[1])).replace(/\s+,/g, ',').replace(/,(\s*,)+/g, ',').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s{2,}/g, ' '));
  if (text) el.set(text);
  return el;
}
