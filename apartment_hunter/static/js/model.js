// Everything the page knows and works out: homes, wishes, sun, trips, fair rent, the ranking and the five to see.
// Parts of the page listen with on(event); `change(fn)` edits the state, saves it and ranks again.

import { buildAreas } from './areas.js';
import { carriedMarks, changes } from './changes.js';
import { fairRents } from './fair.js';
import { hasPoint, isNum, toXY } from './geo.js';
import { averageTrip, centralTrip, five, rank, within } from './rank.js';
import { explain } from './reasons.js';
import { relaxations, widerThanLastSearch } from './relax.js';
import { homeLight } from './sun.js';
import { buildNetwork, reach, trip, tripMinutes, tripPath } from './travel.js';

const SAVED = ['limits', 'weights', 'tiers', 'safety', 'marks', 'places'];
const SAVE_AFTER_MS = 700;
const CENTERS = [{ lat: 40.7536, lon: -73.9832 }, { lat: 40.7102, lon: -74.0079 }]; // Midtown (Bryant Park) and Downtown (Fulton St).

export class Model {
  constructor(backend) {
    this.backend = backend;
    this.listeners = new Map();
    this.homes = [];
    this.byId = new Map();
    this.light = new Map();
    this.trips = new Map();
    this.central = new Map();
    this.fair = new Map();
    this.ranked = [];
    this.excluded = {};
    this.five = [];
    this.relax = [];
    this.view = 'five';
    this.open = null;
    this.compare = [];
    this.lightDone = false;
    this.unsaved = {};
    this.reached = [];
  }

  on(event, listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(listener);
  }

  emit(event, detail) {
    for (const listener of this.listeners.get(event) || []) listener(detail);
  }

  async start() {
    const [config, answer, transit] = await Promise.all([
      this.backend.config(), this.backend.listings(), fetch('data/transit.json').then((r) => r.json())]);
    this.config = config;
    for (const key of SAVED) this[key] = config[key];
    this.areas = buildAreas(config.areas);
    this.transit = transit;
    this.network = buildNetwork(transit);
    this.reachPlaces();
    this.take(answer);
  }

  // New listings from the tool. Sun is measured only for homes not seen before.
  take({ listings, last_search: lastSearch }) {
    this.homes = listings;
    this.byId = new Map(listings.map((home) => [home.id, home]));
    this.lastSearch = lastSearch || null;
    const marks = carriedMarks(this.marks, listings);
    if (marks !== this.marks) this.save({ marks: this.marks = marks });
    this.fair = fairRents(listings);
    this.measureTrips();
    this.measureLight();
    this.rank();
  }

  // The worker of the city view does the measuring; main.js connects it.
  connectWorker(worker) {
    this.worker = worker;
    this.round = 0;
    worker.addEventListener('message', ({ data }) => {
      if (data.type !== 'light' || data.round !== this.round) return;
      for (const [id, light] of data.lights) this.light.set(id, light);
      if (!data.done) return;
      this.lightDone = true;
      this.rank();
      this.emit('light');
    });
    this.measureLight();
  }

  measureLight() {
    if (!this.worker) return;
    const homes = this.homes.filter((home) => hasPoint(home) && this.lightOf(home) === undefined)
      .map(({ id, lat, lon, floor, is_penthouse: top, detail }) => ({
        id, lat, lon, floor, is_penthouse: top, detail: detail && { description: detail.description },
      }));
    this.round += 1;
    if (!homes.length) {
      this.lightDone = true;
      return;
    }
    this.lightDone = false;
    this.worker.postMessage({ type: 'light', round: this.round, homes, known: this.marks });
  }

  // undefined: not measured for these words and this place yet; null: no building there.
  lightOf(home) {
    const light = this.light.get(home.id);
    if (!light) return light;
    return light.words === (home.detail?.description || '') ? light : undefined;
  }

  relight(id) {
    if (!this.city) return;
    const home = this.byId.get(id);
    this.light.set(id, homeLight(this.city, home, this.marks[id]));
  }

  // Places the renter goes to ---------------------------------------------------------------------------------------

  reachPlaces() {
    this.reached = this.places.map((place) => reach(this.network, place));
  }

  measureTrips() {
    this.trips = new Map(this.homes.map((home) => [home.id,
      hasPoint(home) ? this.reached.map((reached) => tripMinutes(this.network, reached, home)) : []]));
    if (this.places.length) return;
    this.centers ||= CENTERS.map((place) => reach(this.network, place));
    this.central = new Map(this.homes.map((home) => [home.id,
      hasPoint(home) ? this.centers.map((reached) => tripMinutes(this.network, reached, home)) : []]));
  }

  tripsOf(home) {
    return this.places.map((place, i) => ({ place, trip: hasPoint(home) ? trip(this.network, this.reached[i], home) : null }));
  }

  tripBetween(from, to) {
    return trip(this.network, reach(this.network, to), from);
  }

  // The way to one of the renter's places, drawn on the city: [{line, points: [[lat, lon], ...]}].
  pathTo(home, i) {
    return tripPath(this.network, this.reached[i], home);
  }

  pathBetween(from, to) {
    return tripPath(this.network, reach(this.network, to), from);
  }

  // Ranking ---------------------------------------------------------------------------------------------------------

  context(limits = this.limits) {
    return {
      limits, weights: this.weights, tiers: this.tiers, areas: this.areas, light: this.light, trips: this.trips, central: this.central,
      fair: this.fair, places: this.places,
    };
  }

  rank() {
    this.ctx = this.context();
    const result = rank(this.homes, this.ctx);
    this.ranked = result.homes;
    this.excluded = result.excluded;
    this.rankedById = new Map(this.ranked.map((home) => [home.id, home]));
    this.five = five(this.ranked, this.marks);
    this.emit('rank');
    clearTimeout(this.relaxing);
    this.relaxing = setTimeout(() => {
      this.relax = relaxations(this.homes, this.context(), this.marks);
      this.emit('relax');
    }, 120);
  }

  explain(home) {
    return explain(home, this.ranked, this.ctx);
  }

  // The ranked record when the home matches, else the plain listing.
  home(id) {
    return this.rankedById.get(id) || this.byId.get(id) || null;
  }

  news(home) {
    return changes(home, this.lastSearch?.first ? null : this.lastSearch?.started); // At first everything would be new.
  }

  averageTrip(home) {
    return averageTrip(home, this.ctx);
  }

  // To the renter's places, or to Midtown and Downtown while there are none.
  tripOf(home) {
    return averageTrip(home, this.ctx) ?? centralTrip(home, this.ctx);
  }

  // The homes every other limit lets through.
  besides(limit) {
    return within(this.homes, this.ctx, limit);
  }

  fitting(limits) {
    return within(this.homes, this.context(limits)).length;
  }

  needsSearch() {
    return Boolean(this.lastSearch) && widerThanLastSearch(this.limits, this.lastSearch.limits, this.areas);
  }

  kept() {
    return Object.entries(this.marks).filter(([id, mark]) => mark.state === 'keep' && this.byId.has(id)).map(([id]) => this.home(id));
  }

  // Edits -----------------------------------------------------------------------------------------------------------

  change(patch, { quiet = false } = {}) {
    for (const [key, value] of Object.entries(patch)) this[key] = value;
    if (patch.places) {
      this.reachPlaces();
      this.measureTrips();
      this.emit('places');
    }
    this.save(patch);
    if (!quiet) this.rank();
    this.emit('change', patch);
  }

  setLimits(patch) {
    this.change({ limits: { ...this.limits, ...patch } });
  }

  mark(id, patch) {
    const mark = { state: null, side: null, level: null, ...this.marks[id], ...patch };
    const marks = { ...this.marks };
    delete marks[id]; // Back in as the newest.
    if (mark.state || mark.side || isNum(mark.level)) marks[id] = mark;
    this.marks = marks;
    if ('side' in patch || 'level' in patch) this.relight(id);
    this.change({ marks });
    this.emit('mark', id);
  }

  save(patch) {
    Object.assign(this.unsaved, Object.fromEntries(Object.entries(patch).filter(([key]) => SAVED.includes(key))));
    if (!Object.keys(this.unsaved).length) return;
    clearTimeout(this.saving);
    this.saving = setTimeout(() => this.flush(), SAVE_AFTER_MS);
  }

  async flush(leaving = false) {
    clearTimeout(this.saving);
    const patch = this.unsaved;
    if (!Object.keys(patch).length) return;
    this.unsaved = {};
    try {
      await this.backend.save(patch, leaving);
      this.emit('saved', true);
    } catch (error) {
      this.unsaved = { ...patch, ...this.unsaved };
      this.emit('saved', false);
    }
  }

  async reload() {
    this.take(await this.backend.listings());
    this.emit('homes');
  }

  spot(home) {
    const [x, y] = toXY(home.lat, home.lon);
    const light = this.light.get(home.id);
    const b = light ? light.building : -1;
    return { x, y, z: (b >= 0 && this.city ? this.city.height[b] : 14) + 2, building: b };
  }
}
