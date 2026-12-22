// A home's trips: to each place the renter goes to, leg by leg, and the lines nearby.

import { bullet, bullets, h, icon, info, lineLook } from './dom.js';

const round = (minutes) => Math.max(1, Math.round(minutes));

// One trip as a bar: as long as it takes, coloured like the trains.
export function tripBar(found, longest) {
  const total = found.minutes;
  return h('div', { class: 'trip-bar', style: { width: `${Math.max(16, (total / longest) * 100)}%` } }, found.legs.map((leg) => {
    const minutes = leg.minutes + (leg.wait || 0);
    if (minutes < 0.4) return null;
    const share = { 'flex-grow': String(minutes) };
    if (leg.kind === 'walk') return h('span', { class: 'leg is-walk', style: share, 'data-tip': `Walk ${round(minutes)} min${leg.to ? `|to ${leg.to}` : ''}` });
    const look = lineLook(leg.line);
    return h('span', { class: 'leg is-ride', style: { ...share, background: look.colour, color: look.ink }, 'data-tip': `${leg.line} from ${leg.from} to ${leg.to}|${leg.stops} ${leg.stops === 1 ? 'stop' : 'stops'}, ${round(leg.minutes)} min, plus about ${round(leg.wait)} min of waiting` }, leg.line);
  }));
}

export function tripWords(found) {
  const rides = found.legs.filter((leg) => leg.kind === 'ride');
  if (!rides.length) return 'on foot';
  return rides.map((leg) => `${leg.line} from ${leg.from}`).join(', then ');
}

export function tripsSection(page, home) {
  const { model } = page;
  const trips = model.tripsOf(home);
  const known = trips.filter(({ trip }) => trip);
  const longest = Math.max(20, ...known.map(({ trip }) => trip.minutes));
  const walk = home.subway?.walk_min;
  const others = (home.lines_nearby || []).filter((line) => !(home.subway?.lines || []).includes(line));
  const title = known.length ? `${round(known[0].trip.minutes)} minutes to ${known[0].place.label}` : walk ? `${round(walk)} minutes to the subway` : 'Getting around';
  return h('section', { class: 'part-of-home' },
    h('div', { class: 'part-head' }, icon('train', 24), h('h3', null, title),
      known.length ? info('Typical weekday daytime, from the MTA timetable.|Walks are estimated. Delays, buses and ferries are not counted.') : null),
    h('div', { class: 'trips' }, trips.map(({ place, trip }, i) => h('button', {
      type: 'button', class: 'trip', 'aria-pressed': String(page.shownTrip === i), disabled: !trip, onclick: () => page.showTrip(i),
    },
    h('span', { class: 'trip-name' }, place.label), h('b', { class: 'trip-min' }, trip ? `${round(trip.minutes)} min` : 'No way found'),
    trip ? tripBar(trip, longest) : null, trip ? h('span', { class: 'trip-how' }, tripWords(trip)) : null)),
    trips.length < 3 ? h('button', { type: 'button', class: 'quiet-button', onclick: () => page.openPlaces?.() }, icon('plus'), trips.length ? 'Another place you go to' : 'Add a place you go to') : null),
    home.subway ? h('p', { class: 'station' }, icon('walk', 20), h('span', null, `${round(walk)} min to ${home.subway.station}`), bullets(home.subway.lines),
      others.length ? h('span', { class: 'station-more' }, 'near ', others.slice(0, 10).map(bullet)) : null) : null);
}
