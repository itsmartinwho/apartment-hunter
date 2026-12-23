// Puts the page together: the city behind, the header on top, and one view at a time over the city.

import { liveBackend } from './js/backend-live.js';
import { CityView } from './js/city-view.js';
import { loadCity } from './js/city-data.js';
import { hasExtension } from './js/extension.js';
import { toXY } from './js/geo.js';
import { Model } from './js/model.js';
import { mountAdd } from './js/ui/add.js';
import { mountAll } from './js/ui/all.js';
import { mountDial } from './js/ui/dial.js';
import { $, h, startTips } from './js/ui/dom.js';
import { mountFirst } from './js/ui/first.js';
import { mountFive } from './js/ui/five.js';
import { mountHeader } from './js/ui/header.js';
import { mountHello } from './js/ui/hello.js';
import { mountHome } from './js/ui/home.js';
import { mountJobs } from './js/ui/jobs.js';
import { toast } from './js/ui/layers.js';
import { mountLens } from './js/ui/lens-panel.js';
import { mountLimits } from './js/ui/limits.js';
import { mountMatters } from './js/ui/matters.js';
import { mountOffer } from './js/ui/offer.js';
import { mountPlaces } from './js/ui/places-layer.js';
import { mountPlan } from './js/ui/plan-view.js';
import { mountSettings } from './js/ui/settings.js';
import { mountStage } from './js/ui/stage.js';
import { mountWords } from './js/ui/words.js';

const mode = $('meta[name="hunter-mode"]').content;
const asked = new URLSearchParams(window.location.search);
const only = mode === 'demo'; // The page on its own, without the tool behind it: invented homes, or the visitor's.

async function start() {
  startTips();
  const { hasOwnHomes, ownBackend } = only ? await import('./js/backend-own.js') : {};
  const own = only && (asked.has('mine') || (!asked.has('demo') && (hasOwnHomes() || hasExtension())));
  const demo = !own && (only || asked.has('demo'));
  const welcome = demo && only && !asked.has('demo'); // Somebody new: what this is, and nothing else yet.
  const backend = own ? ownBackend() : demo ? (await import('./js/backend-demo.js')).demoBackend({ afresh: welcome }) : liveBackend;
  const model = new Model(backend);
  const city = new CityView($('#stage'));
  const worker = new Worker(new URL('./js/city-worker.js', import.meta.url), { type: 'module' });
  const mesh = new Promise((resolve) => {
    const load = () => worker.postMessage({ type: 'load', url: new URL('data/city.bin.gz', document.baseURI).href });
    worker.addEventListener('message', ({ data }) => {
      if (data.type === 'mesh') {
        city.load(data.mesh);
        city.reload = load; // After the graphics card was taken away and given back.
        resolve();
      } else if (data.type === 'failed') {
        console.error(data.message);
        resolve();
      }
    });
    load();
  });
  const data = loadCity('data/city.bin.gz').then((loaded) => {
    model.city = loaded;
    city.setCity(loaded);
  });
  const outlines = fetch('data/neighborhoods.json').then((r) => r.json()).then((areas) => {
    model.outlines = areas;
    city.areas = areas.map((area) => ({ ...area, x: toXY(area.lat, area.lon)[0], y: toXY(area.lat, area.lon)[1] }));
    city.draw();
  });

  try {
    await model.start();
  } catch (error) {
    $('#page').append(h('p', { class: 'fatal' }, `The tool does not answer (${error.message}). Is it still running?`));
    return;
  }
  const page = { model, city, demo, own, only, welcome, toast, outlines };
  page.show = (view) => {
    page.closeHome({ stay: true });
    page.route = null;
    model.view = view;
    document.body.dataset.view = view;
    model.emit('view');
    if (view === 'plan') page.enterPlan();
    else page.leavePlan();
    page.refreshStage();
    page.frame({ ms: 1200 });
  };
  document.body.dataset.view = model.view;
  mountStage(page);
  mountHeader(page, $('#top'));
  const main = $('#page');
  mountMatters(page, main);
  mountDial(page, main);
  mountLens(page, main);
  mountFive(page, main);
  mountAll(page, main);
  mountPlan(page, main);
  mountHome(page, main);
  mountLimits(page);
  mountWords(page);
  mountPlaces(page);
  mountSettings(page);
  if (own) mountAdd(page);
  mountFirst(page, main);
  mountJobs(page, main);
  if (only) mountOffer(page);
  if (welcome) mountHello(page);
  window.addEventListener('pagehide', () => model.flush(true));
  await Promise.all([mesh, data, outlines]);
  model.connectWorker(worker);
  document.body.classList.add('is-ready');
  if (only) window.hunter = page;
  if (own) backend.tidy();
}

start();
