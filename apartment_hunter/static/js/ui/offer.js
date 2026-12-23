// The first thing a visitor sees: what this is, and one button to have it. The button adds the browser extension that
// brings the homes in. It is shown on arrival, on opening an example home and on searching, and it goes on by itself
// once the extension is there.

import { FILE, STORE, canInstall, hasExtension, onArrival } from '../extension.js';
import { h, icon, info, s } from './dom.js';
import { toast } from './layers.js';

const SHOW_DONE_MS = 900;
const BEST = [['p048', 2], ['p012', 3], ['p015', 1]]; // Second, first, third: a photo and how much of it is right.
const PLACE = [2, 1, 3];
const GOOD = ['light', 'train', 'cost'];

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

// Three apartments, best in front.
const picture = () => h('div', { class: 'offer-picture', 'aria-hidden': 'true' }, BEST.map(([photo, good], i) => h('div', { class: `best is-${PLACE[i]}` },
  h('img', { src: `demo/photos/${photo}.webp`, alt: '' }), h('span', { class: 'best-num' }, String(PLACE[i])),
  h('span', { class: 'best-good' }, GOOD.map((name, n) => h('span', { class: n < good ? 'is-good' : null }, icon(name, 20)))))));

// The three steps as pictures of the browser's own window.
const frame = (...inside) => s('svg', { viewBox: '0 0 220 132', class: 'step-window', 'aria-hidden': 'true' },
  s('rect', { x: 1, y: 1, width: 218, height: 130, rx: 9, class: 'w-page' }), s('path', { d: 'M1 33V10a9 9 0 0 1 9-9h200a9 9 0 0 1 9 9v23z', class: 'w-bar' }), ...inside);
const newTab = () => frame(s('rect', { x: 12, y: 9, width: 62, height: 24, rx: 6, class: 'w-tab' }), s('g', { class: 'w-plus' }, s('circle', { cx: 92, cy: 19, r: 10 }), s('path', { d: 'M92 14v10M87 19h10' })));
const developer = () => frame(s('text', { x: 206, y: 56, 'text-anchor': 'end' }, 'Developer mode'),
  s('g', { class: 'w-switch' }, s('rect', { x: 164, y: 68, width: 42, height: 24, rx: 12 }), s('circle', { cx: 194, cy: 80, r: 9 })),
  s('path', { d: 'M14 56h52M14 74h84M14 92h66', class: 'w-lines' }));
const drop = () => frame(s('rect', { x: 14, y: 45, width: 192, height: 74, rx: 7, class: 'w-drop' }),
  s('g', { class: 'w-file' }, s('path', { d: 'M94 56h22l12 12v40H94z' }), s('path', { d: 'M116 56v12h12', class: 'w-fold' }), s('text', { x: 111, y: 95, 'text-anchor': 'middle' }, 'zip'),
    s('path', { d: 'M124 98l15 6-6.5 2.5-2.5 6.5z', class: 'w-hand' })));

export function mountOffer(page) {
  let box = null;
  const home = () => new URL('./', window.location.href).href;

  function installSteps() {
    const address = h('button', { type: 'button', class: 'button is-main step-copy', onclick: () => copy(ADDRESS, address, 'Copied') }, icon('copy', 18), ADDRESS);
    const step = (drawing, words, more) => h('li', null, h('div', { class: 'step-picture' }, drawing, more), h('p', null, words));
    box.classList.remove('is-hello');
    box.classList.add('is-steps');
    box.querySelector('.offer-body').replaceChildren(h('h2', { id: 'offer-title', tabindex: -1 }, `Add to ${BROWSER}`), h('ol', { class: 'offer-steps' },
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
    if (hasExtension()) return window.location.assign('./?mine');
    if (box?.open) return undefined;
    const close = () => mine.close();
    const second = page.welcome ? ['See an example', null] : other || (page.demo ? ['Add one yourself', () => window.location.assign('./?mine')] : null);
    const mine = h('dialog', { tabindex: -1, class: `offer is-hello${page.welcome ? ' is-welcome' : ''}`, 'aria-labelledby': 'offer-title' },
      h('button', { type: 'button', class: 'icon-button offer-close', 'aria-label': 'Close', onclick: close }, icon('close')),
      h('div', { class: 'offer-body' }, picture(),
        h('h2', { id: 'offer-title' }, 'Find your New\u00a0York apartment'),
        h('p', { class: 'offer-what' }, 'StreetEasy and Zillow in one search, best first.'),
        h('div', { class: 'offer-do' }, mainButton(),
          second ? h('button', { type: 'button', class: 'button is-big offer-second', onclick: () => {
            close();
            second[1]?.();
          } }, second[0]) : null),
        h('p', { class: 'offer-safe' }, icon('lock', 16), 'Free and private')));
    box = mine;
    const stopWaiting = onArrival(() => {
      mine.querySelector('.offer-body').replaceChildren(h('p', { class: 'offer-done' }, icon('check', 44), 'Added'));
      setTimeout(() => window.location.assign('./?mine'), SHOW_DONE_MS);
    });
    mine.addEventListener('click', (event) => event.target === mine && close());
    mine.addEventListener('close', () => { // Comes a moment late: another offer may already be open.
      stopWaiting();
      mine.remove();
      if (box === mine) box = null;
      page.endWelcome();
    });
    document.querySelector('#layers').append(box);
    box.showModal();
    box.focus(); // Not the first button: a ring around it would be the first thing seen.
    return undefined;
  };

  // On arrival there is only the city and the offer; the example comes in when asked for.
  document.body.classList.toggle('is-welcome', page.welcome);
  page.endWelcome = () => {
    if (!page.welcome) return;
    page.welcome = false;
    document.body.classList.remove('is-welcome');
    page.paintPlaces();
    page.refreshStage();
    page.city.resize(); // On a phone the city has just become smaller.
    page.frame({ ms: 1600 });
  };

  if (page.demo) {
    // On the website every way into an example home first offers real ones.
    const { openHome, search } = page;
    page.openHome = (id) => (page.model.open ? openHome(id) : page.offer({ other: ['Open this example', () => openHome(id)] }));
    page.searchExample = search;
    page.search = () => page.offer();
  } else if (!hasExtension()) {
    page.search = () => page.offer();
    onArrival(() => !box && window.location.reload());
  }
}
