// The visitor's own homes, kept in this browser and nowhere else: the ones a search found and the ones added by hand.
// Wishes and added homes are in local storage; found homes and photos in a small database. Nothing here talks to a server:
// a search is done by the browser extension, which hands over what it read.

import { CENTRAL_AREAS } from './areas.js';
import { askFor, hasExtension } from './extension.js';
import { completer, joinSites, layOver, readCapture, searchPages, SOURCES } from './found.js';
import { leastRent, usualBeds } from './rank.js';
import { SITE, clock } from './ui/dom.js';

const KEY = 'apartment-hunter-homes';
const OPEN_LIMITS = { // Nothing is ruled out until the visitor says so.
  price_min: 0, price_max: 7500, no_budget: true, beds_min: 0, beds_max: 4, baths_min: 0, sqft_min: 0, areas: [100, 300], max_tier: 4,
  max_walk_min: 99, max_travel_min: 0, sun_min: 0, fair_max: 100,
  move_in_from: null, move_in_by: null, strict_move_in: false, no_ground_floor: false, must_have: [],
};

// A search has to begin somewhere sensible. Each is on the first card or one press away, and stays as the visitor sets it.
const FIRST_LIMITS = { ...OPEN_LIMITS, areas: CENTRAL_AREAS, max_walk_min: 15 };

// Wishes kept from before there were first limits: what was never touched takes them, what was chosen stays.
function caughtUp(limits) {
  const same = (key) => JSON.stringify(limits[key]) === JSON.stringify(OPEN_LIMITS[key]);
  const out = { ...limits };
  for (const key of ['areas', 'max_walk_min']) if (same(key)) out[key] = FIRST_LIMITS[key];
  if (limits.no_budget) return out;
  if (same('price_min')) out.price_min = leastRent(limits.price_max);
  if (same('beds_min') && same('beds_max')) [out.beds_min, out.beds_max] = usualBeds(limits.price_max);
  return out;
}

const load = () => {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY));
    return { homes: Array.isArray(kept?.homes) ? kept.homes : [], settings: kept?.settings || {}, search: kept?.search || null, begun: Boolean(kept?.begun) };
  } catch {
    return { homes: [], settings: {}, search: null, begun: false };
  }
};
export const hasOwnHomes = () => {
  const { homes, search } = load();
  return homes.length > 0 || Boolean(search);
};

// Photos ------------------------------------------------------------------------------------------------------------

const memory = new Map(); // key -> address the page can show; also the only copy where the browser keeps nothing.
let base = null;
function database() {
  base ||= new Promise((resolve, reject) => {
    const ask = indexedDB.open('apartment-hunter', 2);
    ask.onupgradeneeded = () => {
      for (const name of ['photos', 'found']) if (!ask.result.objectStoreNames.contains(name)) ask.result.createObjectStore(name);
    };
    ask.onsuccess = () => {
      ask.result.onversionchange = () => ask.result.close(); // A newer page in another tab may need to change it.
      resolve(ask.result);
    };
    ask.onerror = () => reject(ask.error);
  });
  return base;
}
const inStore = async (name, mode, work) => {
  const db = await database();
  return new Promise((resolve, reject) => {
    const change = db.transaction(name, mode);
    const ask = work(change.objectStore(name));
    change.oncomplete = () => resolve(ask.result);
    change.onerror = change.onabort = () => reject(change.error);
  });
};
const inPhotos = (mode, work) => inStore('photos', mode, work);

// The homes searches found, in one piece.
let shelf = null; // Also the only copy where the browser keeps nothing.
const readFound = async () => (await inStore('found', 'readonly', (store) => store.get('homes')).catch(() => null)) || shelf || [];
async function keepFound(homes) {
  shelf = homes;
  await inStore('found', 'readwrite', (store) => store.put(homes, 'homes')).catch(() => {});
}

// What a search says while it runs, and when it could not read a site ------------------------------------------------

const minute = (ms) => {
  const d = new Date(ms);
  return clock(d.getHours() * 60 + d.getMinutes());
};
const TROUBLE = {
  human: () => 'the human check was not answered',
  refused: ({ until }) => `it did not let the page open. It rests until ${minute(until)}`,
  resting: ({ until }) => `it rests until ${minute(until)}, after a human check or a refusal`,
  closed: () => 'its page was closed before it was read',
  empty: () => 'its page showed no homes',
};
const ENDS = {
  busy: 'A search is already running in another tab', replaced: 'The extension has changed. Reload this page, then search again',
  failed: 'The extension could not search. Reload this page, then try again',
};
const stampNow = () => {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};

async function photoAddress(key) {
  if (!memory.has(key)) {
    const blob = await inPhotos('readonly', (store) => store.get(key)).catch(() => null);
    if (blob) memory.set(key, URL.createObjectURL(blob));
  }
  return memory.get(key) || null;
}

export function ownBackend() {
  let kept = load();
  const fresh = () => { kept = load(); }; // Another tab may have added a home since.
  const keep = () => localStorage.setItem(KEY, JSON.stringify(kept)); // Throws when the browser has no room.
  let config = null;
  let job = null;
  let halt = null;

  // The captured pages become homes: read, joined, completed, and laid over the ones already here.
  async function finish(limits, captured, stats, started) {
    const [outlines, transit, before] = await Promise.all([
      fetch('data/neighborhoods.json').then((r) => r.json()), fetch('data/transit.json').then((r) => r.json()), readFound()]);
    const reused = new Set();
    const homes = [];
    for (const [site, pages] of Object.entries(captured)) {
      const unverified = SOURCES[site].unverified(limits, config);
      const own = new Map();
      for (const page of pages) {
        const { listings, total } = readCapture(site, page);
        for (const home of listings) {
          if (!own.has(home.id)) own.set(home.id, { ...home, unverified_must_have: unverified });
          if (page.reused) reused.add(home.id);
          else reused.delete(home.id);
        }
        if (total !== null) stats[site].total = (stats[site].total || 0) + total;
      }
      stats[site].found = own.size;
      if (!own.size && !stats[site].error) stats[site].error = TROUBLE.empty();
      homes.push(...own.values());
    }
    const complete = completer({ areas: config.areas, outlines, stations: transit.stations });
    const { homes: all, added } = layOver(before, joinSites(homes.map(complete)), stampNow(), reused);
    await keepFound(all);
    fresh();
    kept.search = { started, finished: stampNow(), limits: { ...limits }, stats, first: !before.length };
    keep();
    return { found: homes.length, added };
  }

  return {
    demo: false,
    own: true,
    async config() {
      config = await fetch('demo/config.json').then((r) => r.json());
      if (hasExtension() && !kept.begun) {
        if (kept.settings.limits) kept.settings.limits = caughtUp(kept.settings.limits);
        kept.begun = true;
        try {
          keep();
        } catch { /* No room: it is worked out again next time. */ }
      }
      const limits = { ...config.limits, ...(hasExtension() ? FIRST_LIMITS : OPEN_LIMITS) };
      // No neighborhood is loved or ruled out before the visitor says so.
      return { ...config, mode: 'own', keys: {}, default_limits: limits, limits, default_tiers: {}, tiers: {}, marks: {}, places: [], last_search: kept.search, ...kept.settings };
    },
    async listings() {
      fresh();
      const added = await Promise.all(kept.homes.map(async (home) => ({
        ...home, photos: (await Promise.all((home.photo_keys || []).map(photoAddress))).filter(Boolean),
      })));
      return { listings: [...(kept.search ? await readFound() : []), ...added], last_search: kept.search };
    },
    async status() {
      return { job: job && { ...job, progress: { ...job.progress } }, events: [], chrome: null, source_cooldowns: {} };
    },
    async search(limits, safety) {
      const pages = searchPages(limits, safety.page_loads_per_site, config);
      if (!pages.length) throw new Error('Turn on StreetEasy or Zillow first');
      const started = stampNow();
      const captured = {};
      const stats = {};
      for (const { site } of pages) {
        captured[site] ||= [];
        stats[site] ||= { found: 0, total: null, page_loads: 0 };
      }
      const own = { id: `search-${Date.now()}`, kind: 'search', status: 'running', message: '', site: pages[0].site, progress: { done: 0, total: pages.length }, stats };
      job = own;
      halt = askFor({ pages, pause_s: safety.pause_s, human_wait_s: safety.human_wait_s }, async (message) => {
        const { type, site } = message;
        if (site) own.site = site;
        if (type === 'step') {
          own.status = message.at === 'human' ? 'waiting_for_user' : 'running';
          own.message = message.at === 'pause' ? `Next page in ${message.seconds} s` : message.at === 'human' ? 'Waiting for you' : 'Reading its page';
        } else if (type === 'page') {
          captured[site].push(message);
          if (!message.reused) stats[site].page_loads += 1;
          own.progress.done += 1;
        } else if (type === 'problem') {
          stats[site].error = (TROUBLE[message.code] || (() => 'its page could not be read'))(message);
          own.progress.done += 1;
        } else if (type === 'end') {
          halt = null;
          own.message = 'Putting them on the map';
          try {
            const read = Object.values(captured).some((list) => list.length);
            if (read) await finish(limits, captured, stats, started);
            const why = ENDS[message.problem] || (read || message.problem ? null : Object.entries(stats).map(([id, { error }]) => `${SITE[id]}: ${error}`).join('. '));
            if (why && !read) own.message = why;
            own.status = message.problem === 'stopped' && !read ? 'cancelled' : why && !read ? 'failed' : 'done';
          } catch (error) {
            own.message = `The homes could not be kept (${error.message})`;
            own.status = 'failed';
          }
        }
      });
      return { job: { ...own } };
    },
    async cancel() {
      halt?.();
    },
    async save(patch) {
      fresh();
      Object.assign(kept.settings, patch);
      keep();
      return { ok: true };
    },
    // Adds the home, or puts it in the place of the one with its id.
    async put(home) {
      const { photos, ...facts } = home;
      fresh();
      const before = [...kept.homes];
      const at = kept.homes.findIndex((h) => h.id === facts.id);
      if (at < 0) kept.homes.push(facts);
      else kept.homes[at] = facts;
      try {
        keep();
      } catch {
        kept.homes = before;
        throw new Error('This browser has no room for another home');
      }
      return facts;
    },
    async remove(id) {
      fresh();
      kept.homes = kept.homes.filter((home) => home.id !== id);
      keep();
    },
    async addPhoto(blob) {
      const key = `photo-${crypto.randomUUID()}`;
      memory.set(key, URL.createObjectURL(blob));
      await inPhotos('readwrite', (store) => store.put(blob, key)).catch(() => {}); // Shown until the page closes.
      return { key, address: memory.get(key) };
    },
    photoAddress,
    // Photos no home uses any more; called at the start, so an undo can still bring one back.
    async tidy() {
      const used = new Set(kept.homes.flatMap((home) => home.photo_keys || []));
      const keys = await inPhotos('readonly', (store) => store.getAllKeys()).catch(() => []);
      for (const key of keys) if (!used.has(key)) await inPhotos('readwrite', (store) => store.delete(key)).catch(() => {});
    },
    async clear() {
      fresh();
      const before = { homes: kept.homes, settings: { ...kept.settings }, search: kept.search };
      const found = await readFound();
      Object.assign(kept, { homes: [], settings: { ...kept.settings, marks: {} }, search: null });
      keep();
      await keepFound([]);
      return async () => {
        await keepFound(found);
        Object.assign(kept, before);
        keep();
      };
    },
  };
}
