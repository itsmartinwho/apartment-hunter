// The demo's stand-in for the tool: invented homes, the same answers, and settings kept in this browser only.
// Nothing here talks to a server; "searching" shows a second batch of the same invented homes.

const KEY = 'apartment-hunter-demo';
const DAY_MS = 86_400_000;

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
};
const two = (n) => String(n).padStart(2, '0');
const day = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const inDays = (n) => day(new Date(Date.now() + n * DAY_MS));
const hoursAgo = (n) => {
  const date = new Date(Date.now() - n * 3_600_000);
  return `${day(date)}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
};

// The demo file holds ages, not dates, so the homes are as fresh next year as today.
function limitsOf({ move_in_from_in: from, move_in_by_in: by, ...limits }) {
  return { ...limits, ...(from === undefined ? {} : { move_in_from: inDays(from) }), ...(by === undefined ? {} : { move_in_by: inDays(by) }) };
}
const detailOf = (detail) => {
  if (!detail) return null;
  const { read_ago: ago, ...rest } = detail;
  return { ...rest, read_at: hoursAgo(ago || 0) };
};
const inspectionOf = (seen) => {
  if (!seen) return null;
  const { created_ago: ago, ...rest } = seen;
  return { ...rest, created: hoursAgo(ago || 0) };
};
function homeOf(raw, saved) {
  const { available_in: free, first_seen_ago: first, last_seen_ago: last, price_history: history, pending_inspection: photos, pending_detail: words, ...home } = raw;
  home.available_at = free === null || free === undefined ? null : inDays(free);
  home.first_seen = hoursAgo(first);
  home.last_seen = hoursAgo(last);
  home.price_history = (history || []).map(({ ago, price }) => ({ t: hoursAgo(ago), price }));
  home.inspection = inspectionOf(home.inspection || (saved.inspected.includes(home.id) ? photos : null));
  home.detail = detailOf(home.detail || (saved.read.includes(home.id) ? words : null));
  if (home.detail?.photos?.length) home.photos = home.detail.photos;
  return home;
}

// On the first screen only the sentence rules homes out.
const OPEN = {
  price_min: 0, price_max: 15_000, no_budget: false, beds_min: 0, beds_max: 4, baths_min: 0, sqft_min: 0, areas: [100, 300], max_tier: 4,
  max_walk_min: 99, max_travel_min: 0, sun_min: 0, fair_max: 100, move_in_from: null, move_in_by: null, strict_move_in: false, no_ground_floor: false, must_have: [],
};

// `afresh`: the first screen starts with nothing set, whatever was set in the example before.
export function demoBackend({ afresh = false } = {}) {
  const saved = { inspected: [], read: [], searched: null, settings: {}, ...load() };
  if (afresh) saved.settings = saved.settings.marks ? { marks: saved.settings.marks } : {};
  const keep = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch { /* Private windows: the demo simply forgets. */ }
  };
  let data = null;
  let job = null;
  let stopped = false;
  const events = [];
  const homes = async () => {
    data ||= await fetch('demo/homes.json').then((r) => r.json());
    return data;
  };
  const lastSearch = () => {
    if (saved.searched) return { ...saved.searched, limits: limitsOf(data.last_search.limits) };
    const { started_ago: a, finished_ago: b, limits, stats } = data.last_search;
    return { started: hoursAgo(a), finished: hoursAgo(b), limits: limitsOf(limits), stats };
  };

  const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
  const log = (message) => events.push({ t: hoursAgo(0), level: 'info', message });
  // Each step: [milliseconds, message, site]; the page follows it exactly as it follows the real tool.
  function run(kind, total, steps, finish) {
    job = { id: `${kind}-${Date.now()}`, kind, status: 'running', message: '', site: null, progress: { done: 0, total }, stats: null };
    stopped = false;
    const own = job;
    (async () => {
      for (const [ms, message, site] of steps) {
        if (stopped) break;
        own.message = message;
        own.site = site || null;
        log(message);
        await sleep(ms);
        own.progress.done = Math.min(total, own.progress.done + 1);
      }
      if (!stopped) finish(own);
      own.status = stopped ? 'cancelled' : 'done';
      keep();
    })();
    return { job: { ...job } };
  }

  return {
    demo: true,
    async config() {
      const [config, file] = await Promise.all([fetch('demo/config.json').then((r) => r.json()), homes()]);
      const limits = { ...config.limits, move_in_from: inDays(14), move_in_by: inDays(56), ...limitsOf(file.limits) };
      return { ...config, default_limits: { ...limits }, limits, places: file.places, last_search: lastSearch(), ...(afresh ? { limits: { ...limits, ...OPEN }, places: [] } : {}), ...saved.settings };
    },
    async listings() {
      const { listings, second } = await homes();
      let list = listings;
      if (saved.searched) {
        const ago = (Date.now() - Date.parse(saved.searched.started)) / 3_600_000;
        const now = new Map(second.prices.map((p) => [p.id, p.price]));
        list = listings.filter((home) => !second.gone.includes(home.id))
          .map((home) => (now.has(home.id) ? { ...home, price: now.get(home.id), price_history: [...home.price_history, { ago: ago - 0.001, price: now.get(home.id) }] } : home))
          .concat(second.listings.map((home) => ({ ...home, first_seen_ago: ago - 0.001, last_seen_ago: ago - 0.001 })));
      }
      return { listings: list.map((home) => homeOf(home, saved)), last_search: lastSearch() };
    },
    async status() {
      return { job: job && { ...job, progress: { ...job.progress } }, events: [...events], chrome: null, source_cooldowns: {} };
    },
    async save(patch) {
      Object.assign(saved.settings, patch);
      keep();
      return { ok: true };
    },
    async search() {
      return run('search', 2, [[1600, 'Loading one StreetEasy page', 'streeteasy'], [1600, 'Loading one Zillow page', 'zillow']], (own) => {
        const { stats } = data.last_search;
        own.stats = stats;
        own.message = 'Search done';
        saved.searched = saved.searched || { started: hoursAgo(0.0005), finished: hoursAgo(0), stats };
      });
    },
    async inspect(ids) {
      return run('inspect', ids.length, ids.map(() => [Math.max(120, 2400 / ids.length), 'Looking at the photos']), () => {
        saved.inspected = [...new Set([...saved.inspected, ...ids])];
      });
    },
    async deep(ids) {
      return run('deep', ids.length, ids.map(() => [1800, 'Reading the description, photos and amenities']), () => {
        saved.read = [...new Set([...saved.read, ...ids])];
      });
    },
    async cancel() {
      stopped = true;
      return { ok: true };
    },
    startOver() {
      localStorage.removeItem(KEY);
      saved.settings = {};
      window.location.reload();
    },
  };
}
