// The visitor's own homes, kept in this browser and nowhere else: facts and wishes in local storage, photos in a small
// database. Nothing here talks to a server.

const KEY = 'apartment-hunter-homes';
const OPEN_LIMITS = { // Nothing is ruled out until the visitor says so.
  price_min: 0, price_max: 7500, no_budget: true, beds_min: 0, beds_max: 4, baths_min: 0, sqft_min: 0, areas: [100, 300], max_tier: 4,
  max_walk_min: 99, max_travel_min: 0, move_in_from: null, move_in_by: null, strict_move_in: false, no_ground_floor: false, must_have: [],
};

const load = () => {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY));
    return { homes: Array.isArray(kept?.homes) ? kept.homes : [], settings: kept?.settings || {} };
  } catch {
    return { homes: [], settings: {} };
  }
};
export const hasOwnHomes = () => load().homes.length > 0;

// Photos ------------------------------------------------------------------------------------------------------------

const memory = new Map(); // key -> address the page can show; also the only copy where the browser keeps nothing.
let base = null;
function database() {
  base ||= new Promise((resolve, reject) => {
    const ask = indexedDB.open('apartment-hunter', 1);
    ask.onupgradeneeded = () => ask.result.createObjectStore('photos');
    ask.onsuccess = () => resolve(ask.result);
    ask.onerror = () => reject(ask.error);
  });
  return base;
}
const inPhotos = async (mode, work) => {
  const db = await database();
  return new Promise((resolve, reject) => {
    const change = db.transaction('photos', mode);
    const ask = work(change.objectStore('photos'));
    change.oncomplete = () => resolve(ask.result);
    change.onerror = change.onabort = () => reject(change.error);
  });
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
  const idle = async () => ({ job: null, events: [], chrome: null, source_cooldowns: {} });

  return {
    demo: false,
    own: true,
    async config() {
      const config = await fetch('demo/config.json').then((r) => r.json());
      const limits = { ...config.limits, ...OPEN_LIMITS };
      // No neighborhood is loved or ruled out before the visitor says so.
      return { ...config, mode: 'own', keys: {}, default_limits: limits, limits, default_tiers: {}, tiers: {}, marks: {}, places: [], last_search: null, ...kept.settings };
    },
    async listings() {
      fresh();
      const listings = await Promise.all(kept.homes.map(async (home) => ({
        ...home, photos: (await Promise.all((home.photo_keys || []).map(photoAddress))).filter(Boolean),
      })));
      return { listings, last_search: null };
    },
    status: idle,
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
      const before = { homes: kept.homes, settings: { ...kept.settings } };
      kept.homes = [];
      kept.settings = { ...kept.settings, marks: {} };
      keep();
      return async () => {
        Object.assign(kept, before);
        keep();
      };
    },
  };
}
