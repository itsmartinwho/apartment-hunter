// The places the renter goes to: work, school, someone's home. Up to three; found offline, sent nowhere.

import { findPlaces, parseAddresses } from '../places.js';
import { fetchPacked } from '../city-data.js';
import { bullets, h, icon } from './dom.js';
import { layer } from './layers.js';

const LABELS = ['Work', 'School', 'Partner', 'Gym', 'Family'];
let book = null;
const addresses = () => {
  book ||= fetchPacked('data/addresses.json.gz').then((buffer) => parseAddresses(new TextDecoder().decode(buffer)));
  return book;
};

export function mountPlaces(page) {
  const { model } = page;
  page.openPlaces = () => {
    layer('Places you go to', async (body) => {
      const list = h('div', { class: 'place-list' });
      const input = h('input', { type: 'search', class: 'text', placeholder: 'Address, station or neighborhood', 'aria-label': 'Find a place', autocomplete: 'off' });
      const hits = h('div', { class: 'hits' });
      const adding = h('div', { class: 'adding' }, input, hits);
      const paint = () => {
        list.replaceChildren(...model.places.map((place, i) => {
          const name = h('input', { class: 'text place-label', value: place.label, maxlength: 24, 'aria-label': 'Name of this place', list: 'place-names', onchange: () => {
            const label = name.value.trim() || place.label;
            model.change({ places: model.places.map((p, j) => (j === i ? { ...p, label } : p)) });
          } });
          return h('div', { class: 'place-row' }, icon('location'), name, h('button', { type: 'button', class: 'icon-button', 'aria-label': `Remove ${place.label}`, onclick: () => {
            model.change({ places: model.places.filter((_, j) => j !== i) });
            paint();
          } }, icon('close')));
        }));
        adding.hidden = model.places.length >= 3;
      };
      body.append(list, adding, h('datalist', { id: 'place-names' }, LABELS.map((label) => h('option', { value: label }))));
      paint();
      let ready = null;
      const search = async () => {
        ready ||= await addresses().catch(() => parseAddresses({}));
        const found = findPlaces(input.value, { addresses: ready, stations: model.transit.stations, neighborhoods: model.outlines || [] }, 6);
        hits.replaceChildren(...found.map((hit) => h('button', { type: 'button', class: 'hit', onclick: () => {
          const used = model.places.map((p) => p.label);
          const label = LABELS.find((name) => !used.includes(name));
          model.change({ places: [...model.places, { id: `${label.toLowerCase()}-${Date.now().toString(36)}`, label, lat: hit.lat, lon: hit.lon }] });
          input.value = '';
          hits.replaceChildren();
          paint();
          list.lastChild?.querySelector('input')?.select();
        } }, icon(hit.kind === 'station' ? 'train' : 'location'), h('b', null, hit.label), hit.lines ? bullets(hit.lines) : h('span', null, hit.detail || (hit.kind === 'area' ? 'Neighborhood' : '')))));
        if (!found.length && input.value.trim().length > 2) hits.replaceChildren(h('p', { class: 'quiet' }, 'Not found'));
      };
      input.addEventListener('input', search);
      input.addEventListener('keydown', (event) => event.key === 'Enter' && hits.querySelector('.hit')?.click());
      setTimeout(() => input.focus(), 60);
    });
  };
}
