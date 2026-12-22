// Adding a home of one's own: paste what was copied from a listing, check the facts it gave, and it joins the ranking.

import { fetchPacked } from '../city-data.js';
import { isNum } from '../geo.js';
import { addressFinder, floorOf, missingFacts, ownHome, webLink } from '../own.js';
import { readListing } from '../paste.js';
import { parseAddresses } from '../places.js';
import { failures, prepareLimits } from '../rank.js';
import { h, icon, money, ordinal, placeName } from './dom.js';
import { choices, layer, toast } from './layers.js';

export const REPO = 'https://github.com/itsmartinwho/apartment-hunter';
const PHOTOS = 6;
const WIDE = 1200; // Pixels; larger pictures are made smaller before they are kept.

let book = null;
const addresses = () => {
  book ||= fetchPacked('data/addresses.json.gz').then((buffer) => parseAddresses(new TextDecoder().decode(buffer)));
  return book;
};

const stampNow = () => {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};

// A photo as the page keeps it: no larger than it is shown, and without what the camera wrote into it.
async function smaller(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, WIDE / Math.max(picture.width, picture.height));
  const canvas = h('canvas', { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return new Promise((resolve, reject) => { canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('not a picture'))), 'image/jpeg', 0.82); }); // Every browser can write this one.
}

// The form itself. `before` is a home to change; `done(home)` runs once it is kept.
export function homeForm(page, { before = null, done }) {
  const { model } = page;
  const facts = before ? {
    street: before.street, lat: before.lat, lon: before.lon, unit: before.unit, floor: before.floor, price: before.price, net_effective: before.net_effective, months_free: before.months_free,
    lease_months: before.lease_months, beds: before.beds, baths: before.baths, sqft: before.sqft, available_at: before.available_at, url: before.url,
    amenities: before.amenities, description: before.detail?.description, photo_keys: [...(before.photo_keys || [])],
  } : { photo_keys: [] };
  let find = null;
  const ready = Promise.all([addresses(), page.outlines]).then(([list]) => { find = addressFinder(list, model.outlines); });

  const wrap = (name, label, ...content) => h('div', { class: `fact is-${name}`, 'data-fact': name }, h('label', null, h('span', null, label), content));
  const number = (name, extra = {}) => {
    const input = h('input', { type: 'text', inputmode: 'decimal', class: 'text', autocomplete: 'off', ...extra });
    input.addEventListener('input', () => {
      const value = Number(input.value.replace(/[$,\s]/g, ''));
      facts[name] = input.value.trim() && Number.isFinite(value) ? value : null;
      if (name === 'price') facts.net_effective = null; // It belonged to the rent before.
      settle(name);
    });
    return input;
  };

  const paste = h('textarea', { class: 'text paste', rows: 3, placeholder: 'Paste the listing here: everything on its page, or just its link', 'aria-label': 'Paste the listing' });
  const street = h('input', { type: 'text', class: 'text', autocomplete: 'off', placeholder: '214 E 9th St' });
  const hits = h('div', { class: 'hits' });
  const unit = h('input', { type: 'text', class: 'text', autocomplete: 'off', placeholder: '4B', maxlength: 24 });
  const floor = number('floor');
  const price = number('price', { placeholder: '$' });
  const sqft = number('sqft', { placeholder: 'ft²' });
  const free = h('input', { type: 'date', class: 'date' });
  const link = h('input', { type: 'url', class: 'text', autocomplete: 'off', placeholder: 'https://' });
  const bedsAt = h('div');
  const bathsAt = h('div');
  const photosAt = h('div', { class: 'photo-row' });
  const files = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const save = h('button', { type: 'submit', class: 'button is-main is-big' }, icon(before ? 'check' : 'plus', 22), before ? 'Save' : 'Add this home');

  const rows = {
    address: wrap('address', 'Address', street), unit: wrap('unit', 'Unit', unit), floor: wrap('floor', 'Floor', floor),
    price: wrap('price', 'Rent a month', price), sqft: wrap('sqft', 'Size', sqft), available_at: wrap('available_at', 'Free from', free),
    beds: h('div', { class: 'fact is-beds', 'data-fact': 'beds' }, h('span', null, 'Bedrooms'), bedsAt), baths: h('div', { class: 'fact is-baths', 'data-fact': 'baths' }, h('span', null, 'Bathrooms'), bathsAt),
    url: wrap('url', 'Link', link),
  };
  const settle = (name) => rows[name]?.classList.remove('is-missing');

  function paintChoices() {
    bedsAt.replaceChildren(choices([[0, 'Studio'], [1, '1'], [2, '2'], [3, '3'], [4, '4+']], (n) => (n === 4 ? facts.beds >= 4 : facts.beds === n), (n) => {
      facts.beds = n;
      settle('beds');
    }, 'Bedrooms'));
    bathsAt.replaceChildren(choices([[1, '1'], [1.5, '1.5'], [2, '2'], [3, '3+']], (n) => (n === 3 ? facts.baths >= 2.5 : facts.baths === n), (n) => { facts.baths = n; }, 'Bathrooms'));
  }
  function paintFields() {
    street.value = facts.street || '';
    unit.value = facts.unit || '';
    floor.value = isNum(facts.floor) ? facts.floor : '';
    price.value = isNum(facts.price) ? money(facts.price) : '';
    sqft.value = isNum(facts.sqft) ? facts.sqft.toLocaleString('en-US') : '';
    free.value = facts.available_at || '';
    link.value = facts.url || '';
    paintChoices();
  }

  // Address -----------------------------------------------------------------------------------------------------------

  const choose = (hit) => {
    Object.assign(facts, { street: hit.label, lat: hit.lat, lon: hit.lon });
    street.value = hit.label;
    hits.replaceChildren();
    settle('address');
    rows.address.classList.add('is-sure');
  };
  const offer = (found) => hits.replaceChildren(...found.map((hit) => h('button', { type: 'button', class: 'hit', onclick: () => choose(hit) }, icon('location'), h('b', null, hit.label), h('span', null, [hit.detail, hit.borough].filter(Boolean).join(', ')))));
  street.addEventListener('input', async () => {
    facts.lat = facts.lon = facts.street = null;
    rows.address.classList.remove('is-sure');
    await ready;
    const typed = street.value.trim();
    const read = readListing(typed, { find }); // "214 E 9th St #4B" typed in one go.
    const found = read.hits || find(typed).filter((hit) => /^\d/.test(hit.label));
    offer(found.slice(0, 4));
    if (!found.length && /^\d+\S*\s+\S{4,}/.test(typed)) hits.replaceChildren(h('p', { class: 'quiet' }, 'Not found in Manhattan, Brooklyn or near Queens'));
    if (read.unit && !unit.value) takeUnit(read.unit);
  });
  street.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !hits.querySelector('.hit')) return;
    event.preventDefault();
    hits.querySelector('.hit').click();
    unit.focus();
  });
  function takeUnit(value) {
    const old = floorOf(facts.unit).floor;
    if (!isNum(facts.floor) || facts.floor === old) facts.floor = floorOf(value).floor;
    facts.unit = value;
    if (document.activeElement !== unit) unit.value = value;
    floor.value = isNum(facts.floor) ? facts.floor : '';
  }
  unit.addEventListener('input', () => takeUnit(unit.value.trim()));
  free.addEventListener('change', () => { facts.available_at = free.value || null; });
  link.addEventListener('input', () => { facts.url = link.value.trim() || null; });

  // Paste -------------------------------------------------------------------------------------------------------------

  const said = h('p', { class: 'paste-said', 'aria-live': 'polite', hidden: true });
  const tell = (words, warn = false) => {
    said.hidden = false;
    said.classList.toggle('flag', warn);
    said.replaceChildren(icon(warn ? 'warn' : 'check'), words);
  };
  async function readPaste() {
    if (!paste.value.trim()) {
      said.hidden = true;
      return;
    }
    await ready;
    const { hits: found, ...read } = readListing(paste.value, { find });
    Object.assign(facts, read);
    if (read.unit) {
      facts.floor = null;
      takeUnit(read.unit);
    }
    paintFields();
    if (found?.length === 1) choose(found[0]);
    else if (found) {
      facts.lat = facts.lon = null;
      street.value = found[0].label;
      offer(found);
    }
    const names = Object.keys(rows).filter((name) => (name === 'address' ? found : name in read));
    for (const name of names) {
      settle(name);
      rows[name].classList.remove('is-filled');
      requestAnimationFrame(() => rows[name].classList.add('is-filled'));
    }
    const left = missingFacts(facts);
    const labels = { address: 'the address', price: 'the rent', beds: 'the bedrooms' };
    if (!names.length) tell('No address or rent in this text. Type them below.', true);
    else if (!found && read.url && names.length === 1) tell('This link does not say the address. Copy the whole page of the listing.', true);
    else if (found?.length > 1) tell('Which of these addresses is it?', true);
    else if (left.length) tell(`Still needed: ${left.map((name) => labels[name]).join(', ').replace(/, ([^,]*)$/, ' and $1')}`, true);
    else tell('Read. Check it below.');
    for (const name of left) if (names.length) rows[name].classList.add('is-missing');
  }
  let reading = 0;
  paste.addEventListener('input', () => {
    clearTimeout(reading);
    reading = setTimeout(readPaste, 250);
  });

  // Photos ------------------------------------------------------------------------------------------------------------

  async function paintPhotos() {
    const seen = await Promise.all(facts.photo_keys.map(async (key) => [key, await model.backend.photoAddress(key)]));
    photosAt.replaceChildren(...seen.filter(([, address]) => address).map(([key, address]) => h('div', { class: 'photo-kept' }, h('img', { src: address, alt: '' }),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Take this photo out', onclick: () => {
        facts.photo_keys = facts.photo_keys.filter((k) => k !== key);
        paintPhotos();
      } }, icon('close', 16)))),
    facts.photo_keys.length < PHOTOS ? h('button', { type: 'button', class: 'photo-add', onclick: () => files.click() }, icon('photo', 24), facts.photo_keys.length ? 'More' : 'Photos') : '');
  }
  async function takePhotos(list) {
    for (const file of [...list].filter((f) => f.type.startsWith('image/')).slice(0, PHOTOS - facts.photo_keys.length)) {
      try {
        const { key } = await model.backend.addPhoto(await smaller(file));
        facts.photo_keys.push(key);
      } catch {
        toast('That picture could not be read', null, { warn: true });
      }
    }
    paintPhotos();
  }
  files.addEventListener('change', () => {
    takePhotos(files.files);
    files.value = '';
  });

  const form = h('form', { class: 'home-form', novalidate: true },
    before ? null : h('div', { class: 'paste-box' }, paste, said),
    h('div', { class: 'facts-grid' }, rows.address, rows.unit, rows.floor, h('div', { class: 'hits-row' }, hits), rows.price, rows.beds, rows.sqft, rows.baths, rows.available_at, rows.url),
    photosAt, files, h('div', { class: 'form-go' }, save));
  form.addEventListener('paste', (event) => {
    const pictures = [...(event.clipboardData?.files || [])];
    if (!pictures.length) return;
    event.preventDefault();
    takePhotos(pictures);
  });
  form.addEventListener('dragover', (event) => event.preventDefault());
  form.addEventListener('drop', (event) => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    takePhotos(event.dataTransfer.files);
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const missing = missingFacts(facts);
    if (facts.url && !webLink(facts.url)) missing.push('url');
    for (const [name, row] of Object.entries(rows)) row.classList.toggle('is-missing', missing.includes(name));
    if (missing.length) {
      if (missing[0] === 'address' && hits.querySelector('.hit')) hits.querySelector('.hit').focus();
      else (rows[missing[0]].querySelector('input, button')).focus();
      return;
    }
    try {
      const home = ownHome(facts, { outlines: model.outlines, stations: model.transit.stations, now: stampNow(), id: `own:${crypto.randomUUID().slice(0, 8)}`, before });
      await model.backend.put(home);
      await model.reload();
      done(model.home(home.id));
    } catch (error) {
      toast(error.message, null, { warn: true });
    }
  });
  paintFields();
  if (before) rows.address.classList.add('is-sure');
  paintPhotos();
  return form;
}

export function mountAdd(page) {
  const { model } = page;
  // Says only what the page does not show by itself: why a home is not among the five.
  const told = (home) => {
    const [first] = failures(model.byId.get(home.id), prepareLimits(model.ctx));
    if (first) toast(`${placeName(home)} is outside your limits: ${first.reason[0].toLowerCase()}${first.reason.slice(1)}`, null, { warn: true });
    else if (home.rank && !model.five.some((one) => one.id === home.id)) toast(`${placeName(home)} is ${ordinal(home.rank)} of ${model.ranked.length}`);
  };
  page.added = (home) => {
    page.fresh = home.id;
    page.show('five');
    told(home);
  };
  page.openAdd = (before = null) => {
    layer(before ? 'Change this home' : 'Add a home', (body, close) => {
      body.append(homeForm(page, { before, done: (home) => {
        close();
        if (before) {
          page.repaintHome();
          told(home);
        } else page.added(home);
      } }));
      if (!before) setTimeout(() => body.querySelector('.paste').focus(), 60);
    });
  };
  page.removeHome = async (home) => {
    const { photos, scores, ...facts } = model.byId.get(home.id);
    page.closeHome();
    await model.backend.remove(home.id);
    await model.reload();
    toast(`${placeName(home)} removed`, async () => {
      await model.backend.put(facts);
      await model.reload();
    });
  };
}
