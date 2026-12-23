// Things that lie over the page: drawers, and the one-line message with its undo.

import { calm, h, icon } from './dom.js';

let open = null;

// A drawer. `build(body, close)` fills it; everything inside applies at once, so closing never loses anything.
export function layer(title, build, { wide = false, note = null, foot = null, onclose = null } = {}) {
  if (open) open.close();
  const body = h('div', { class: 'layer-body' });
  const box = h('dialog', { class: `layer${wide ? ' is-wide' : ''}`, 'aria-label': title });
  const close = () => box.close();
  box.append(h('div', { class: 'layer-head' }, h('h2', null, title), note, h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: close }, icon('close'))), body);
  if (foot) box.append(h('div', { class: 'layer-foot' }, foot));
  box.addEventListener('click', (event) => event.target === box && close());
  box.addEventListener('close', () => {
    box.remove();
    if (open === box) open = null;
    onclose?.();
  });
  document.querySelector('#layers').append(box);
  build(body, close);
  box.showModal();
  open = box;
  return { box, body, close };
}

let holder = null;
let leaving = 0;
export function toast(text, undo = null, { warn = false, stay = 7000 } = {}) {
  if (!holder) {
    holder = h('div', { class: 'toast', role: 'status' });
    document.body.append(holder);
  }
  clearTimeout(leaving);
  const hide = () => holder.classList.remove('is-on');
  holder.classList.toggle('is-warn', warn);
  holder.replaceChildren(...[warn ? icon('warn') : null, h('span', null, text), undo ? h('button', {
    type: 'button', class: 'toast-undo', onclick: () => {
      hide();
      undo();
    },
  }, icon('undo', 18), 'Undo') : null, h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Dismiss', onclick: hide }, icon('close', 18))].filter(Boolean));
  holder.classList.add('is-on');
  if (!calm()) holder.animate([{ opacity: 0, translate: '0 16px' }, { opacity: 1, translate: '0 0' }], { duration: 220 });
  leaving = setTimeout(hide, stay);
}

// Buttons of which one (or a run of them) is pressed.
export function choices(options, isOn, pick, label) {
  const row = h('div', { class: 'segments', role: 'group', 'aria-label': label });
  const paint = () => row.replaceChildren(...options.map(([value, text]) => h('button', {
    type: 'button', class: 'segment', 'aria-pressed': String(isOn(value)), onclick: () => {
      pick(value);
      paint();
    },
  }, text)));
  paint();
  row.paint = paint; // For when something else changes the choice.
  return row;
}

export function toggle(text, on, set, tip = null) {
  const input = h('input', { type: 'checkbox', checked: on, onchange: () => set(input.checked) });
  return h('label', { class: 'toggle', 'data-tip': tip }, input, h('span', { class: 'toggle-track' }), h('span', null, text));
}

export const field = (name, ...content) => h('div', { class: 'field' }, h('h3', null, name), content);
