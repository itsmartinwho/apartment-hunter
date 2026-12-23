// Checks the website and its browser extension together, in a real Chrome, against pretend listing sites.
//
// node scripts/extension_check.mjs            (macOS; needs Google Chrome, uv and openssl; about a minute)
// node scripts/extension_check.mjs first      one part alone: first, human or refusal
// SHOTS=folder saves pictures. HEADED=1 shows the window.
//
// Every address, StreetEasy's and Zillow's included, leads to a server on this computer, so nothing can reach the real
// sites. The extension is the one the website offers: built, zipped and unpacked again.

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HOST = 'homes.test';
const PORT = 9443 + (process.pid % 500);
const PARTS = { first, human, refusal };
const only = process.argv[2];
if (!only) { // Each part in a Chrome of its own, at the same time.
  const codes = await Promise.all(Object.keys(PARTS).map((part) => new Promise((done) => {
    const child = spawn(process.execPath, [new URL(import.meta.url).pathname, part], { stdio: ['ignore', 'pipe', 'inherit'] });
    let said = '';
    child.stdout.on('data', (data) => { said += data; });
    child.on('close', (code) => {
      console.log(`${part}\n${said}`);
      done(code);
    });
  })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
const work = mkdtempSync(join(tmpdir(), 'hunter-extension-'));
const nap = (ms) => new Promise((done) => { setTimeout(done, ms); });

// The website and its extension, exactly as published --------------------------------------------------------------

execFileSync('uv', ['run', '--no-project', '--python', '3.12', 'python', '-m', 'apartment_hunter.demo', join(work, 'site')],
  { cwd: ROOT, env: { ...process.env, VERCEL_PROJECT_PRODUCTION_URL: HOST }, stdio: 'ignore' });
execFileSync('unzip', ['-q', join(work, 'site/apartment-hunter-extension.zip'), '-d', join(work, 'extension')]);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=homes.test', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem')], { stdio: 'ignore' });

// Pretend listing sites --------------------------------------------------------------------------------------------

const invented = JSON.parse(readFileSync(join(ROOT, 'apartment_hunter/static/demo/homes.json'))).listings;
const flight = readFileSync(join(ROOT, 'tests/fixtures/streeteasy_search_flight.txt'), 'utf8');
const nextData = readFileSync(join(ROOT, 'tests/fixtures/zillow_search_next_data.json'), 'utf8');
const photo = readFileSync(join(ROOT, 'apartment_hunter/static/demo/photos/p001.webp'));
const ON_BOTH = 80;
const home = (i) => {
  const base = invented[i % invented.length];
  const turn = Math.floor(i / invented.length);
  return { street: `${100 + i} ${base.street}`, unit: `${2 + (i % 20)}B`, price: 2600 + ((i * 137) % 2300), beds: base.beds, lat: base.lat + turn * 0.0011, lon: base.lon + turn * 0.0009, key: i.toString(16).padStart(32, '0') };
};
const streeteasyHomes = JSON.stringify({ data: { searchRentals: { totalCount: 900, edges: Array.from({ length: 400 }, (_, i) => {
  const one = home(i);
  return { node: { id: String(7_000_000 + i), status: 'ACTIVE', street: one.street, unit: one.unit, displayUnit: `#${one.unit}`, price: one.price, bedroomCount: one.beds, fullBathroomCount: 1, halfBathroomCount: 0, geoPoint: { latitude: one.lat, longitude: one.lon }, areaName: null, leadMedia: { photo: { key: one.key } }, urlPath: `/building/b${i}/x` } };
}) } } });
const zillowHomes = JSON.stringify({ cat1: { searchList: { totalResultCount: 300 }, searchResults: { mapResults: Array.from({ length: 250 }, (_, n) => {
  const i = 400 - ON_BOTH + n;
  const one = home(i);
  return { zpid: String(8_000_000 + i), statusType: 'FOR_RENT', addressStreet: `${one.street} APT ${one.unit}`, unformattedPrice: one.price, price: `$${one.price}/mo`, beds: one.beds, baths: 1, latLong: { latitude: one.lat, longitude: one.lon }, detailUrl: `/homedetails/${i}_zpid/`, imgSrc: `https://photos.zillowstatic.com/fp/${one.key}-p_e.jpg` };
}) } } });

const pushes = JSON.stringify(flight).replaceAll('<', '\\u003c');
const PAGES = {
  streeteasy: `<!doctype html><title>Pretend StreetEasy</title><h1>Pretend StreetEasy</h1><script>self.__next_f = [[0], [1, ${pushes}]];
    setTimeout(() => fetch('https://api-v6.streeteasy.com/', { method: 'POST', body: '{}' }), 700);</script>`,
  zillow: `<!doctype html><title>Pretend Zillow</title><h1>Pretend Zillow</h1><script id="__NEXT_DATA__" type="application/json">${nextData.replaceAll('<', '\\u003c')}</script>
    <script>setTimeout(() => { const x = new XMLHttpRequest(); x.open('PUT', '/async-create-search-page-state'); x.send('{}'); }, 700);</script>`,
  check: `<!doctype html><title>Access to this page has been denied</title><body>Press &amp; Hold to confirm you are a human (and not a bot).
    <script>window.touched = 0; for (const kind of ['mousedown', 'pointerdown', 'keydown', 'touchstart', 'click']) addEventListener(kind, () => { window.touched += 1; }, true);</script></body>`,
};
const mode = { streeteasy: 'ok', zillow: 'ok' };
let loads = [];
let strays = [];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.zip': 'application/zip', '.gz': 'application/gzip' };
const server = createServer({ key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')) }, (request, response) => {
  const host = request.headers.host.replace(/:\d+$/, '');
  const { pathname } = new URL(request.url, 'https://x');
  const send = (status, type, body, more = {}) => {
    response.writeHead(status, { 'Content-Type': type, ...more });
    response.end(body);
  };
  const cors = { 'Access-Control-Allow-Origin': 'https://streeteasy.com' };
  const listing = (site) => {
    loads.push({ site, at: Date.now(), url: request.url });
    if (mode[site] === 'refused') return send(403, 'text/html', 'No', { 'Retry-After': '1800' });
    if (mode[site] === 'check') return send(403, 'text/html', PAGES.check);
    return send(200, 'text/html; charset=utf-8', PAGES[site]);
  };
  if (host === 'streeteasy.com' && pathname.startsWith('/for-rent/')) return listing('streeteasy');
  if (host === 'www.zillow.com' && /\/(for_rent|rentals)\//.test(pathname)) return listing('zillow');
  if (host === 'api-v6.streeteasy.com') return send(200, 'application/json', streeteasyHomes, cors);
  if (host === 'www.zillow.com' && pathname === '/async-create-search-page-state') return send(200, 'application/json', zillowHomes);
  if (host === 'photos.zillowstatic.com') return send(200, 'image/webp', photo);
  if (host === HOST) {
    try {
      const name = pathname === '/' ? '/index.html' : pathname;
      return send(200, TYPES[extname(name)] || 'application/octet-stream', readFileSync(join(work, 'site', name)));
    } catch {
      return send(404, 'text/plain', 'missing');
    }
  }
  // Chrome itself asks Google for things; a page or the extension may not ask anybody else.
  if (pathname !== '/favicon.ico' && !/(^|\.)(google|googleapis|gstatic|gvt1)\.com$/.test(host)) strays.push(host + pathname);
  return send(404, 'text/plain', 'missing');
});
await new Promise((ready) => { server.listen(PORT, '127.0.0.1', ready); });

// A throwaway Chrome ------------------------------------------------------------------------------------------------

function startChrome() {
  const profile = mkdtempSync(join(work, 'profile-'));
  const child = spawn(CHROME, [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-component-update', '--disable-background-networking', '--use-angle=metal', '--window-size=1440,900', '--ignore-certificate-errors', `--host-resolver-rules=MAP * 127.0.0.1:${PORT}`,
    ...(process.env.HEADED ? [] : ['--headless=new']), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let id = 0;
  let rest = '';
  const waiting = new Map();
  child.stdio[4].on('data', (data) => {
    rest += data;
    const parts = rest.split('\0');
    rest = parts.pop();
    for (const part of parts) {
      const message = JSON.parse(part);
      const answer = waiting.get(message.id);
      waiting.delete(message.id);
      if (answer) message.error ? answer[1](new Error(message.error.message)) : answer[0](message.result);
    }
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((yes, no) => {
    id += 1;
    waiting.set(id, [yes, no]);
    child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  const attach = async (targetId) => {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const run = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    const until = async (expression, ms = 20_000) => {
      const end = Date.now() + ms;
      for (;;) {
        const value = await run(expression).catch(() => null);
        if (value) return value;
        if (Date.now() > end) throw new Error(`Never came true: ${expression}`);
        await nap(150);
      }
    };
    const press = async (selector) => {
      const at = await until(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.checkVisibility()); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }, sessionId);
    };
    const shot = async (name) => {
      if (!process.env.SHOTS) return;
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 85 }, sessionId);
      writeFileSync(join(process.env.SHOTS, `${name}.jpg`), Buffer.from(data, 'base64'));
    };
    return { targetId, run, until, press, shot, send: (method, params) => send(method, params, sessionId) };
  };
  const tabs = async () => (await send('Target.getTargets')).targetInfos.filter(({ type, url }) => type === 'page' && !url.startsWith('about:') && !url.startsWith('chrome:'));
  let own = '';
  const install = async () => { own = (await send('Extensions.loadUnpacked', { path: join(work, 'extension') })).id; };
  const forget = async (...names) => { // What the extension remembers about pauses, as if the time had passed.
    const { targetInfos } = await send('Target.getTargets');
    const worker = await attach(targetInfos.find(({ type, url }) => type === 'service_worker' && url.startsWith(`chrome-extension://${own}/`)).targetId);
    await worker.run(`Promise.all([chrome.storage.local.remove(${JSON.stringify(names)}), ${names.includes('pages') ? "caches.delete('pages')" : '0'}])`);
  };
  return { child, send, attach, tabs, install, forget };
}

const results = [];
const check = (name, good, more = '') => {
  results.push(good);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${more === '' ? '' : `  (${more})`}`);
};
const open = async (chrome, path = '/') => {
  const { targetId } = await chrome.send('Target.createTarget', { url: `https://${HOST}${path}` });
  const page = await chrome.attach(targetId);
  await page.until('document.body.classList.contains("is-ready")');
  return page;
};
const listingTab = async (chrome, site, ms = 25_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await nap(150)) {
    const found = (await chrome.tabs()).find(({ url }) => url.includes(site));
    if (found) return found;
  }
  throw new Error(`No ${site} page opened`);
};
const status = 'hunter.model.backend.status().then(({ job }) => job?.status)';
const finished = async (page, ms = 60_000) => {
  await page.until(`${status}.then((now) => now && !['running', 'waiting_for_user'].includes(now))`, ms);
  await page.until('!document.body.classList.contains("is-busy")');
  await nap(300); // The page reads the homes again.
  return page.run('hunter.model.backend.status().then(({ job }) => ({ status: job.status, message: job.message, stats: job.stats, homes: hunter.model.homes.length }))');
};

// What a visitor does ----------------------------------------------------------------------------------------------

async function first() {
  const chrome = startChrome();
  try {
    const page = await open(chrome);
    await page.until('document.querySelectorAll(".funnel li").length === 6', 30_000);
    const left = await page.run('[...document.querySelectorAll(".funnel b")].map((b) => +b.textContent)');
    check('a new visitor sees each filter thin out the example homes', left[0] > 100 && left.at(-1) > 0 && left.every((n, i) => !i || n <= left[i - 1]), left.join(' '));
    await page.until('document.querySelectorAll(".hello-best li[data-home]").length === 3');
    await nap(2200);
    await page.shot('hello');
    await page.press('.wish-input');
    await page.send('Input.insertText', { text: 'Two bedrooms under $6,000, 2 hours of sun' });
    check('typing sets the filters', await page.until('hunter.model.limits.price_max === 6000 && hunter.model.limits.beds_min === 2 && hunter.model.limits.sun_min === 2 && !hunter.model.places.length'));
    await page.press('.hello-do .is-main');
    check('the three steps are explained before anything is asked', await page.until('document.querySelector("dialog.offer.is-overview")?.open && document.querySelectorAll(".offer-steps h3").length === 3 && document.querySelector(".offer-do a").textContent === "Add to Chrome"'));
    await nap(1200);
    await page.shot('offer');
    const bytes = await page.run('fetch(document.querySelector(".offer-do a").href).then((r) => r.arrayBuffer()).then((b) => b.byteLength)');
    check('the download is there', bytes > 5000, `${bytes} bytes`);
    await page.press('.offer-close');
    await page.until('!document.querySelector("dialog.offer")');
    await page.press('.hello-second');
    await page.until('!document.querySelector(".hello") && Boolean(document.querySelector(".lens-plot"))');
    await page.press('.card');
    check('tapping an example home offers real ones', await page.until('document.querySelector("dialog.offer .offer-second")?.textContent === "Open this example"'));
    await page.shot('offer-home');
    await page.press('.offer-second');
    check('the example home still opens', await page.until('Boolean(hunter.model.open)'));
    await page.run('hunter.closeHome(); hunter.offer()');
    await page.press('.offer-do .is-main');
    check('the button leads to three pictured steps', await page.until('document.querySelectorAll(".offer.is-steps .offer-steps li").length === 3'));
    await chrome.install();
    await page.until('location.search === "?mine" && document.body.classList.contains("is-ready")', 15_000);
    check('the page goes on by itself once the extension is in', await page.until('document.querySelector(".first .is-main")?.textContent === "Search"'));
    check('what was typed first comes along', await page.until('document.querySelector(".first .wish-input").value.startsWith("Two bedrooms") && document.querySelector(".first .rent").textContent === "$3,000 to $6,000" && hunter.model.limits.sun_min === 2'));
    await page.run('(() => { const i = document.querySelector(".first .wish-input"); i.value = ""; i.dispatchEvent(new Event("input")); })()');
    check('a first search begins with sensible limits', await page.until('document.querySelector(".first .rent").textContent === "$2,500 to $5,000" && !hunter.model.limits.areas.includes(100) && !hunter.model.limits.sun_min'));
    const beds = (most) => page.run(`(() => { const r = document.querySelector('.first .dialer'); r.value = ${most}; r.dispatchEvent(new Event('input')); return [...document.querySelectorAll('.first .segment[aria-pressed=true]')].map((x) => x.textContent).join(); })()`);
    check('the bedrooms go with the rent', await beds(3000) === 'Studio,1' && await beds(8000) === '2,3' && await beds(5000) === '1,2');
    await nap(1500);
    await page.shot('wishes');

    loads = [];
    await page.press('.first .is-main');
    await listingTab(chrome, 'streeteasy.com');
    await nap(1500);
    await page.shot('searching');
    const out = await finished(page);
    await nap(2500);
    check('one search brings hundreds of homes', out.status === 'done' && out.homes > 500, `${out.homes} homes`);
    check('one page of each site was opened', loads.map(({ site }) => site).join() === 'streeteasy,zillow', loads.map(({ site }) => site).join());
    const both = await page.run('hunter.model.homes.filter((x) => x.sources?.length === 2).length');
    check('homes on both sites count once', both >= ON_BOTH * 0.9, both);
    check('five homes are chosen', await page.run('document.querySelectorAll(".cards .card").length') === 5);
    check('nothing is marked new on the first search', await page.run('hunter.model.homes.filter((x) => hunter.model.news(x).isNew).length') === 0);
    check('the listing pages were closed again', (await chrome.tabs()).length === 1);
    await page.shot('five');
    await page.press('.card');
    await page.until('Boolean(hunter.model.open)');
    await nap(1500);
    await page.shot('home');
    check('a found home links to its listing', await page.run('[...document.querySelectorAll(".sheet a, .home a")].some((a) => /streeteasy|zillow/.test(a.href))'));
    await page.run('location.reload()');
    await nap(500);
    await page.until('document.body.classList.contains("is-ready")');
    check('the homes are still there after a reload', await page.run('hunter.model.homes.length') === out.homes);
    check('the plain address opens the visitor\'s own homes', await (await open(chrome)).run('hunter.model.homes.length') === out.homes);

    loads = [];
    await page.run('hunter.search()');
    const again = await finished(page);
    check('the same search within ten minutes opens no page', again.status === 'done' && !loads.length && again.homes === out.homes, `${loads.length} pages, ${again.homes} homes`);
  } finally {
    chrome.child.kill();
  }
}

async function withExtension(steps) {
  const chrome = startChrome();
  try {
    await chrome.install();
    const page = await open(chrome, '/?mine');
    await steps(chrome, page, (rent) => page.run(`hunter.model.setLimits({ price_max: ${rent}, no_budget: false }); hunter.search()`));
  } finally {
    chrome.child.kill();
  }
}

async function human() {
  await withExtension(async (chrome, page, search) => {
    check('a visitor who has the extension starts at the wishes', await page.run('!document.querySelector("dialog.offer") && Boolean(document.querySelector(".first .is-main"))'));

    const refusedAsk = await page.run(`new Promise((done) => { const listen = ({ data }) => { if (data?.from === 'apartment-hunter-extension' && data.message.type === 'end') { removeEventListener('message', listen); done(data.message.problem); } };
      addEventListener('message', listen); postMessage({ to: 'apartment-hunter-extension', message: { type: 'search', pages: [{ site: 'streeteasy', url: 'https://streeteasy.com/account' }] } }, location.origin); })`);
    check('it opens search pages only', refusedAsk === 'failed' && !loads.length, refusedAsk);

    mode.zillow = 'check';
    await search(5000);
    const zillow = await chrome.attach((await listingTab(chrome, 'zillow.com')).targetId);
    await page.until(`${status}.then((now) => now === 'waiting_for_user')`);
    await nap(3000);
    check('a human check waits for the visitor', await page.run(status) === 'waiting_for_user' && loads.filter(({ site }) => site === 'zillow').length === 1);
    check('and is not touched', await zillow.run('window.touched') === 0);
    await page.shot('human');
    await zillow.run(`document.title = 'Pretend Zillow'; document.body.textContent = 'ok'; const s = document.createElement('script'); s.id = '__NEXT_DATA__'; s.type = 'application/json'; s.textContent = ${JSON.stringify(nextData)}; document.body.append(s);
      fetch('/async-create-search-page-state', { method: 'PUT', body: '{}' }); 1`);
    const answered = await finished(page);
    check('once answered, the search goes on', answered.status === 'done' && answered.homes > 500 && !answered.stats.zillow.error, `${answered.homes} homes`);

    mode.zillow = 'ok';
    const before = loads.filter(({ site }) => site === 'streeteasy').at(-1).at;
    loads = [];
    await chrome.forget('pages');
    await search(5200);
    const resting = await finished(page);
    check('that site then rests', /rests until/.test(resting.stats.zillow.error || '') && !loads.some(({ site }) => site === 'zillow'), resting.stats.zillow.error);
    const gap = (loads.find(({ site }) => site === 'streeteasy').at - before) / 1000;
    check('pages of one site are 20 seconds apart or more', gap >= 20, `${gap.toFixed(1)} s`);
  });
}

async function refusal() {
  await withExtension(async (chrome, page, search) => {
    await search(5000);
    const answered = await finished(page);
    await chrome.forget('loads', 'pages');
    mode.streeteasy = 'refused';
    loads = [];
    await search(5400);
    const refused = await finished(page);
    check('a refusal ends that site and keeps the other', /did not let/.test(refused.stats.streeteasy.error || '') && !refused.stats.zillow.error && loads.length === 2, refused.stats.streeteasy.error);
    const wait = await page.run('hunter.model.homes.length');
    check('homes found before are kept', wait >= answered.homes, wait);
    await page.shot('refused');
    mode.streeteasy = 'ok';
    await chrome.forget('loads', 'pages');
    loads = [];
    await search(5500);
    const still = await finished(page);
    check('a refused site rests too', /rests until/.test(still.stats.streeteasy.error || '') && !loads.some(({ site }) => site === 'streeteasy'));

    await chrome.forget('rests', 'loads', 'pages');
    await search(5600);
    await chrome.send('Target.closeTarget', { targetId: (await listingTab(chrome, 'streeteasy.com')).targetId });
    const closed = await finished(page);
    check('closing a listing page skips that site', /closed/.test(closed.stats.streeteasy.error || '') && !closed.stats.zillow.error, closed.stats.streeteasy.error);

    await chrome.forget('rests', 'loads', 'pages');
    loads = [];
    await search(5700);
    await listingTab(chrome, 'streeteasy.com');
    await page.run('hunter.model.backend.cancel()');
    const stopped = await finished(page);
    await nap(1000);
    check('Stop stops, and closes the page', stopped.status === 'cancelled' && loads.length === 1 && (await chrome.tabs()).length === 1, `${stopped.status}, ${loads.length} page`);

    await chrome.forget('rests', 'loads', 'pages');
    loads = [];
    await search(5800);
    await listingTab(chrome, 'streeteasy.com');
    await chrome.send('Target.closeTarget', { targetId: page.targetId });
    await nap(3000);
    check('closing Apartment Hunter ends the search', loads.length === 1 && (await chrome.tabs()).length === 0, `${loads.length} page, ${(await chrome.tabs()).length} tabs`);
  });
}

try {
  if (process.env.SHOTS) mkdirSync(process.env.SHOTS, { recursive: true });
  await PARTS[only]();
  check('no page asked for anything else', !strays.length, [...new Set(strays)].slice(0, 5).join(' '));
} catch (error) {
  check(error.message, false);
} finally {
  server.close();
  server.closeAllConnections();
  await nap(500);
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(results.every(Boolean) ? 'PASS' : 'FAILED');
process.exit(results.every(Boolean) ? 0 : 1);
