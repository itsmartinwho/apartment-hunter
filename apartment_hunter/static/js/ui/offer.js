// The way to real homes: first the whole of it in three pictures, then the first step, adding the browser extension.
// It is shown when the visitor asks for real listings, opens an example home or searches, and it goes on by itself once
// the extension is there.

import { FILE, STORE, canInstall, hasExtension, onArrival } from '../extension.js';
import { h, icon, info, s } from './dom.js';
import { toast } from './layers.js';

const SHOW_DONE_MS = 900;

// Only the visitor's own browser is ever named.
const [BROWSER, ADDRESS] = (() => {
  const is = (name) => navigator.userAgentData?.brands.some(({ brand }) => brand === name);
  if (is('Microsoft Edge')) return ['Edge', 'edge://extensions'];
  if (is('Brave')) return ['Brave', 'brave://extensions'];
  return [is('Google Chrome') ? 'Chrome' : 'your browser', 'chrome://extensions'];
})();

async function copy(text, button, done) {
  try {
    await navigator.clipboard.writeText(text);
    button.replaceChildren(icon('check', 20), done);
  } catch {
    toast(`Copy this: ${text}`);
  }
}

// Where the visitor is on the way: shown over every step of it.
export const way = (at) => h('ol', { class: 'way', 'aria-label': 'Steps' }, ['Add', 'Search', 'Your homes'].map((name, i) => h('li', { class: i < at ? 'is-done' : i === at ? 'is-now' : null, 'aria-current': i === at ? 'step' : null },
  h('span', null, i < at ? icon('check', 14) : null), name)));

// Pictures of the browser's own window.
const frame = (...inside) => s('svg', { viewBox: '0 0 220 132', class: 'step-window', 'aria-hidden': 'true' },
  s('rect', { x: 1, y: 1, width: 218, height: 130, rx: 9, class: 'w-page' }), s('path', { d: 'M1 33V10a9 9 0 0 1 9-9h200a9 9 0 0 1 9 9v23z', class: 'w-bar' }), ...inside);
const newTab = () => frame(s('rect', { x: 12, y: 9, width: 62, height: 24, rx: 6, class: 'w-tab' }), s('g', { class: 'w-plus' }, s('circle', { cx: 92, cy: 19, r: 10 }), s('path', { d: 'M92 14v10M87 19h10' })));
const developer = () => frame(s('text', { x: 206, y: 56, 'text-anchor': 'end' }, 'Developer mode'),
  s('g', { class: 'w-switch' }, s('rect', { x: 164, y: 68, width: 42, height: 24, rx: 12 }), s('circle', { cx: 194, cy: 80, r: 9 })),
  s('path', { d: 'M14 56h52M14 74h84M14 92h66', class: 'w-lines' }));
const drop = () => frame(s('rect', { x: 14, y: 45, width: 192, height: 74, rx: 7, class: 'w-drop' }),
  s('g', { class: 'w-file' }, s('path', { d: 'M94 56h22l12 12v40H94z' }), s('path', { d: 'M116 56v12h12', class: 'w-fold' }), s('text', { x: 111, y: 95, 'text-anchor': 'middle' }, 'zip'),
    s('path', { d: 'M124 98l15 6-6.5 2.5-2.5 6.5z', class: 'w-hand' })));

// The three steps: the extension goes into the browser, the two sites open and close, the homes come out in order.
const house = (x, y, size) => s('g', { transform: `translate(${x} ${y}) scale(${size / 24})` }, s('rect', { width: 24, height: 24, rx: 6, class: 'v-gold' }), s('path', { d: 'M5.5 12 12 6.5l6.5 5.5M7.5 11v7h9v-7', class: 'v-line' }));
const adding = () => frame(s('rect', { x: 12, y: 9, width: 62, height: 24, rx: 6, class: 'w-tab' }), s('path', { d: 'M16 56h112M16 76h150M16 96h86', class: 'w-lines' }), s('g', { class: 'v-in' }, house(182, 5, 24)));
const site = (name, x, y, kind) => s('g', { transform: `translate(${x} ${y})` }, s('g', { class: `v-site ${kind}` }, s('rect', { width: 124, height: 84, rx: 7, class: 'w-page' }), s('path', { d: 'M0 22V7a7 7 0 0 1 7-7h110a7 7 0 0 1 7 7v15z', class: 'w-bar' }),
  s('text', { x: 62, y: 16, 'text-anchor': 'middle' }, name), s('path', { d: 'M12 38h34M12 53h34M12 68h34M60 38h52M60 53h40M60 68h46', class: 'w-lines' }), s('rect', { x: 4, y: 26, width: 116, height: 12, rx: 3, class: 'v-read' })));
const searching = () => s('svg', { viewBox: '0 0 220 132', class: 'step-window', 'aria-hidden': 'true' }, site('StreetEasy', 4, 4, 'is-first'), site('Zillow', 92, 44, 'is-second'));
const ranked = () => s('svg', { viewBox: '0 0 220 132', class: 'step-window', 'aria-hidden': 'true' }, [0, 1, 2].map((i) => s('g', { transform: `translate(${10 + i * 8} ${6 + i * 42})` }, s('g', { class: `v-best is-${i + 1}` },
  s('rect', { width: 200 - i * 16, height: 36, rx: 7, class: 'w-page' }), s('circle', { cx: 20, cy: 18, r: 11.5, class: 'v-gold' }), s('text', { x: 20, y: 22.5, 'text-anchor': 'middle' }, String(i + 1)), s('path', { d: `M44 18h${[132, 92, 58][i]}`, class: 'w-lines' })))));

export function mountOffer(page) {
  let box = null;
  const home = () => new URL('./', window.location.href).href;
  const fill = (kind, ...inside) => {
    box.className = `offer is-${kind}`;
    box.querySelector('.offer-body').replaceChildren(...inside);
    box.querySelector('h2')?.focus();
  };

  function installSteps() {
    const address = h('button', { type: 'button', class: 'button is-main step-copy', onclick: () => copy(ADDRESS, address, 'Copied') }, icon('copy', 18), ADDRESS);
    const step = (drawing, words, more) => h('li', null, h('div', { class: 'step-picture' }, drawing, more), h('p', null, words));
    fill('steps', way(0), h('h2', { id: 'offer-title', tabindex: -1 }, `Add to ${BROWSER}`), h('ol', { class: 'offer-steps' },
      step(newTab(), 'Copy into a new tab', address), step(developer(), 'Turn on Developer mode'),
      step(drop(), ['Drop in the download', info('Or unzip it, press Load unpacked there, and choose the folder.')])));
  }

  function mainButton() {
    const kind = canInstall();
    const look = 'button is-main is-big';
    if (kind === 'yes' && STORE) return h('a', { class: look, href: STORE, target: '_blank', rel: 'noopener' }, `Add to ${BROWSER}`);
    if (kind === 'yes') return h('a', { class: look, href: FILE, download: FILE, onclick: () => setTimeout(installSteps) }, `Add to ${BROWSER}`);
    const button = h('button', { type: 'button', class: look, onclick: () => {
      if (kind === 'computer' && navigator.share) navigator.share({ title: 'Apartment Hunter', url: home() }).catch(() => {});
      else copy(home(), button, kind === 'computer' ? 'Link copied' : 'Link copied. Paste it in Chrome');
    } }, icon(kind === 'computer' ? 'send' : 'copy', 20), kind === 'computer' ? 'Continue on your computer' : 'Continue in Chrome');
    return button;
  }

  // `other`: what the visitor was about to do with the example: [words, action].
  page.offer = ({ other = null } = {}) => {
    page.keepSaid?.();
    if (hasExtension()) return window.location.assign('./?mine');
    if (box?.open) return undefined;
    const close = () => mine.close();
    const second = other || (page.demo ? ['Add one yourself', () => window.location.assign('./?mine')] : null);
    const step = (drawing, name, more) => h('li', null, h('div', { class: 'step-picture' }, drawing), h('h3', null, name), h('p', null, more));
    const mine = h('dialog', { tabindex: -1, class: 'offer', 'aria-labelledby': 'offer-title' },
      h('button', { type: 'button', class: 'icon-button offer-close', 'aria-label': 'Close', onclick: close }, icon('close')), h('div', { class: 'offer-body' }));
    box = mine;
    fill('overview', h('h2', { id: 'offer-title', tabindex: -1 }, 'Search real listings'),
      h('ol', { class: 'offer-steps' },
        step(adding(), canInstall() === 'yes' ? `Add to ${BROWSER}` : 'Add to Chrome', 'Once. It takes a minute.'),
        step(searching(), 'Press Search', 'Both sites open, then close by themselves. If one asks whether you’re human, answer it.'),
        step(ranked(), 'See the best', 'Every home found, ranked for you. They stay in this browser.')),
      h('div', { class: 'offer-do' }, mainButton(),
        second ? h('button', { type: 'button', class: 'button is-big offer-second', onclick: () => {
          close();
          second[1]();
        } }, second[0]) : null),
      h('p', { class: 'offer-safe' }, icon('lock', 16), 'Free and private'));
    const stopWaiting = onArrival(() => {
      mine.querySelector('.offer-body').replaceChildren(h('p', { class: 'offer-done' }, icon('check', 44), 'Added'));
      setTimeout(() => window.location.assign('./?mine'), SHOW_DONE_MS);
    });
    mine.addEventListener('click', (event) => event.target === mine && close());
    mine.addEventListener('close', () => { // Comes a moment late: another offer may already be open.
      stopWaiting();
      mine.remove();
      if (box === mine) box = null;
    });
    document.querySelector('#layers').append(box);
    box.showModal();
    box.focus(); // Not the first button: a ring around it would be the first thing seen.
    return undefined;
  };

  if (page.demo) {
    // On the website every way into an example home first offers real ones.
    const { openHome, search } = page;
    page.openHome = (id) => (page.model.open ? openHome(id) : page.offer({ other: ['Open this example', () => {
      page.endWelcome?.();
      openHome(id);
    }] }));
    page.searchExample = search;
    page.search = () => page.offer();
    if (page.welcome) onArrival(() => !box && window.location.assign('./?mine'));
  } else if (!hasExtension()) {
    page.search = () => page.offer();
    onArrival(() => !box && window.location.reload());
  }
}
