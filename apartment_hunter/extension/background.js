// Opens the search pages Apartment Hunter asks for, one at a time, and reads what each page was sent anyway.
//
// It is as careful as the tool it comes from: a search starts only when you press Search; at most three pages a site,
// at least 20 seconds apart; the same page is not opened twice within ten minutes; a human check is yours to answer,
// and after one, or after a refusal, that site rests for at least 15 minutes. It never asks a site for anything itself.

const { content_scripts: [{ matches: HOUSE }], homepage_url: HOME } = chrome.runtime.getManifest(); // The Apartment Hunter page.
const SITES = {
  streeteasy: {
    page: /^https:\/\/streeteasy\.com\/for-rent\/nyc\/[^?#]*\?sort_by=listed_desc$/, every: 'https://streeteasy.com/*', settle: 5000,
    homes: /^https:\/\/api-v6\.streeteasy\.com\/*$/,
  },
  zillow: {
    page: /^https:\/\/www\.zillow\.com\/(homes\/for_rent|manhattan-new-york-ny\/rentals)\/\?searchQueryState=[^&#]+$/, every: 'https://www.zillow.com/*', settle: 6000,
    homes: /^https:\/\/www\.zillow\.com\/.*(async-create-search-page-state|GetSearchPageState)/,
  },
};
const MOST_PAGES = 3;
const LEAST_PAUSE_S = 20;
const REST_MS = 15 * 60_000;
const REUSE_MS = 10 * 60_000;
const LOAD_MS = 25_000;
const LOOK_MS = 500;
const HUMAN_TITLES = ['access to this page has been denied', 'just a moment', 'attention required', 'are you a robot', 'verify you are human', 'security check'];
const HUMAN_TEXT = ['press & hold', 'press and hold', 'confirm you are a human', 'not a bot', 'verify you are human', 'complete the security check'];

const nap = (ms) => new Promise((done) => { setTimeout(done, ms); });
const between = (value, low, high) => Math.min(high, Math.max(low, Number(value) || low));
class Problem extends Error {
  constructor(code, until = null) {
    super(code);
    this.code = code;
    this.until = until;
  }
}

let job = null;

// Kept across restarts, so closing Chrome cannot shorten a pause.
const remember = async (name) => (await chrome.storage.local.get(name))[name] || {};
async function note(name, site, value) {
  await chrome.storage.local.set({ [name]: { ...await remember(name), [site]: value } });
}
async function rest(site, ms = 0) {
  const until = Math.max(Date.now() + Math.max(REST_MS, ms), (await remember('rests'))[site] || 0);
  await note('rests', site, until);
  return until;
}

// Pages read in the last ten minutes, on this computer only.
async function reuse(url) {
  const box = await caches.open('pages');
  for (const request of await box.keys()) {
    const kept = await box.match(request);
    const age = Date.now() - Number(kept.headers.get('kept-at'));
    if (!(age >= 0 && age < REUSE_MS)) await box.delete(request);
    else if (request.url === new URL(url).href) return kept.json();
  }
  return null;
}
async function keep(url, page) {
  const box = await caches.open('pages');
  await box.put(url, new Response(JSON.stringify(page), { headers: { 'kept-at': String(Date.now()) } }));
}

// These run inside the listing page.
function lookAt() {
  const heard = window.apartmentHunter;
  return {
    ready: document.readyState, title: document.title, text: document.body ? document.body.innerText.slice(0, 800) : '',
    check: Boolean(document.querySelector('meta[content="px-captcha"], #px-captcha, [id^="px-captcha"], iframe[src*="captcha"], iframe[title*="Human verification"]')),
    waiting: heard?.waiting || 0, href: window.location.href,
  };
}
function readOut(site) {
  const flight = () => (window.__next_f ? window.__next_f.filter((x) => x[0] === 1).map((x) => x[1]).join('') : null);
  const extracted = site === 'streeteasy' ? flight() : document.getElementById('__NEXT_DATA__')?.textContent ?? null;
  return { extracted, answers: window.apartmentHunter?.answers || [] };
}
const inPage = async (tabId, func, ...args) => {
  try {
    return (await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args }))[0]?.result ?? null;
  } catch {
    return null; // Between two pages there is nothing to look at.
  }
};

const isHumanCheck = ({ title, text, check }) => check || HUMAN_TITLES.some((words) => title.toLowerCase().includes(words)) || HUMAN_TEXT.some((words) => text.toLowerCase().includes(words));

async function show(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
  if (tab) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

async function openAndRead(own, site, url) {
  const { every, settle } = SITES[site];
  await chrome.scripting.unregisterContentScripts({ ids: ['listen'] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ id: 'listen', matches: [every], js: ['listen.js'], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false }]);
  await note('loads', site, Date.now()); // Before the page opens: a crash must not erase the attempt.
  const tab = await chrome.tabs.create({ url, active: true, openerTabId: own.home.id, index: own.home.index + 1, windowId: own.home.windowId });
  own.tab = tab.id;
  own.site = site;
  own.refused = null;
  let checked = false;
  try {
    let deadline = Date.now() + LOAD_MS;
    let loadedAt = null;
    let humanUntil = null;
    for (;;) {
      await nap(LOOK_MS);
      if (own.stopped) throw new Problem('stopped');
      if (own.tab !== tab.id) throw new Problem('closed');
      const now = Date.now();
      const seen = await inPage(tab.id, lookAt);
      if (seen && isHumanCheck(seen)) {
        if (humanUntil === null) {
          checked = true;
          humanUntil = now + own.humanWait;
          await rest(site);
          own.say({ type: 'step', site, at: 'human' });
          await show(tab.id);
        }
        if (now > humanUntil) throw new Problem('human');
        loadedAt = null;
        deadline = now + LOAD_MS;
        continue;
      }
      if (seen && humanUntil !== null) {
        humanUntil = null;
        own.refused = null; // You answered this page's check. Nothing is opened again.
        own.say({ type: 'step', site, at: 'open' });
      }
      if (seen && seen.ready !== 'loading' && own.refused) throw new Problem('refused', await rest(site, own.refused.wait));
      if (!seen || seen.ready !== 'complete' || seen.href === 'about:blank') loadedAt = null;
      else loadedAt ??= now;
      if (loadedAt !== null && now - loadedAt >= settle && !seen.waiting) break;
      if (now > deadline) break;
    }
    const page = await inPage(tab.id, readOut, site);
    if (!page || (!page.extracted && !page.answers.length)) throw new Problem('empty');
    return page;
  } finally {
    own.tab = null;
    if (checked) await rest(site);
    await note('loads', site, Date.now());
    await chrome.scripting.unregisterContentScripts({ ids: ['listen'] }).catch(() => {});
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function readPage(own, site, url) {
  const kept = await reuse(url);
  if (kept) return { ...kept, reused: true };
  const until = (await remember('rests'))[site] || 0;
  if (until > Date.now()) throw new Problem('resting', until);
  for (;;) {
    const left = ((await remember('loads'))[site] || 0) + own.pause - Date.now();
    if (left <= 0) break;
    if (own.stopped) throw new Problem('stopped');
    own.say({ type: 'step', site, at: 'pause', seconds: Math.ceil(left / 1000) });
    await nap(Math.min(1000, left));
  }
  if (own.stopped) throw new Problem('stopped');
  own.say({ type: 'step', site, at: 'open' });
  const page = await openAndRead(own, site, url);
  await keep(url, page).catch(() => {});
  return { ...page, reused: false };
}

async function search(own, pages) {
  const failed = new Set();
  let visited = false;
  for (const { site, url } of pages) {
    if (own.stopped) break;
    if (failed.has(site)) continue;
    try {
      const page = await readPage(own, site, url);
      visited ||= !page.reused;
      own.say({ type: 'page', site, url, ...page });
    } catch (error) {
      if (own.stopped) break;
      visited = true;
      failed.add(site);
      own.say({ type: 'problem', site, code: error.code || 'failed', until: error.until || null });
    }
  }
  if (visited) await show(own.home.id);
  own.say({ type: 'end', problem: own.stopped ? 'stopped' : null });
}

const allowed = (pages) => Array.isArray(pages) && pages.length > 0 && Object.keys(SITES).every((site) => pages.filter((p) => p?.site === site).length <= MOST_PAGES)
  && pages.every((p) => SITES[p?.site]?.page.test(p.url));

chrome.runtime.onConnect.addListener((line) => {
  let open = true;
  let mine = null;
  const say = (message) => {
    try {
      if (open) line.postMessage(message);
    } catch { /* The page is gone. */ }
  };
  const stop = () => {
    if (mine) mine.stopped = true;
  };
  line.onDisconnect.addListener(() => {
    open = false;
    stop();
  });
  line.onMessage.addListener(async (message) => {
    if (message?.type === 'stop') return stop();
    if (message?.type !== 'search') return undefined;
    if (job) return say({ type: 'end', problem: 'busy' });
    if (!allowed(message.pages)) return say({ type: 'end', problem: 'failed' });
    mine = { say, stopped: false, tab: null, home: line.sender.tab, pause: between(message.pause_s, LEAST_PAUSE_S, 600) * 1000, humanWait: between(message.human_wait_s, 30, 900) * 1000 };
    job = mine;
    try {
      await search(mine, message.pages);
    } catch {
      say({ type: 'end', problem: 'failed' });
    } finally {
      job = null;
      mine = null;
    }
    return undefined;
  });
});

// A refusal counts when it is the page itself or its list of homes that was refused, not an advert or a picture.
const waitOf = (text) => {
  const ms = /^\d+$/.test(text) ? Number(text) * 1000 : Date.parse(text) - Date.now();
  return ms > 0 ? ms : 0;
};
chrome.webRequest.onHeadersReceived.addListener(({ tabId, type, url, statusCode, responseHeaders }) => {
  if (!job || job.tab !== tabId || ![403, 429].includes(statusCode)) return;
  if (type !== 'main_frame' && !SITES[job.site].homes.test(url)) return;
  job.refused = { wait: waitOf(responseHeaders?.find(({ name }) => name.toLowerCase() === 'retry-after')?.value || '') };
}, { urls: ['https://*.streeteasy.com/*', 'https://www.zillow.com/*'] }, ['responseHeaders']);

chrome.tabs.onRemoved.addListener((id) => {
  if (job?.tab === id) job.tab = null;
});

// A page that is already open notices the extension at once.
chrome.runtime.onInstalled.addListener(async () => {
  for (const { id } of await chrome.tabs.query({ url: HOUSE })) await chrome.scripting.executeScript({ target: { tabId: id }, files: ['bridge.js'] }).catch(() => {});
});

chrome.action.onClicked.addListener(async () => {
  const [open] = await chrome.tabs.query({ url: HOUSE });
  if (open) await show(open.id);
  else await chrome.tabs.create({ url: HOME });
});
