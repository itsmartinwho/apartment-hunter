// Settings: how gently the tool treats the listing sites, the keys it has, what the last search did, and credits.

import { SITE, clock, count, h, icon, info, isText, plural, stamp } from './dom.js';
import { hasExtension } from '../extension.js';
import { REPO } from './add.js';
import { layer, toast } from './layers.js';

const GENTLE = [
  ['page_loads_per_site', 'Pages per site in one search', 1, 3, '', 'More than one splits the rent range, so more homes are found and a human check is likelier.'],
  ['pause_s', 'Pause between two pages', 20, 600, 'seconds', '20 seconds is the least.'],
  ['deep_look_max', 'Listings read in one go', 1, 10, '', null],
  ['deep_look_pause_s', 'Pause between two listings', 30, 600, 'seconds', '30 seconds is the least.'],
  ['human_wait_s', 'Wait for you at a human check', 30, 900, 'seconds', null],
  ['inspect_top_n', 'Homes to check photos for', 1, 60, '', null],
];
const IN_THE_BROWSER = ['page_loads_per_site', 'pause_s', 'human_wait_s']; // What the extension does.

export function mountSettings(page) {
  const { model } = page;
  page.openSettings = (part = null) => {
    layer('Settings', async (body) => {
      const { keys = {}, settings = {} } = model.config;
      const run = model.lastSearch;
      body.append(
        page.demo || page.own ? null : h('section', { class: `setting${part === 'keys' ? ' is-asked' : ''}`, id: 'setting-keys' }, h('h3', null, icon('key'), 'Keys'),
          h('p', { class: `key-state${keys.photos ? ' is-on' : ''}` }, icon(keys.photos ? 'check' : 'close', 18), keys.photos ? 'Photo checks are on' : 'Photo checks need two keys'),
          h('p', { class: `key-state${keys.text ? ' is-on' : ''}` }, icon(keys.text ? 'check' : 'close', 18), keys.text ? 'Searching in your own words is on' : 'Searching in your own words needs two keys'),
          keys.photos && keys.text ? null : h('div', { class: 'key-how' }, h('code', null, 'TYPESAFE_API_KEY=…', h('br'), 'TEXT_MODEL_API_KEY=…'), h('p', null, 'Put them in the file .env and start the tool again. The second is an OpenRouter key. Searching, sunlight, trips and fair rent need no key.'))),
        page.own ? h('section', { class: 'setting' }, h('h3', null, icon('keep'), 'Your homes', info('They stay in this browser. Nothing you add is sent anywhere.')),
          h('div', { class: 'choices' }, h('button', { type: 'button', class: 'button', disabled: !model.homes.length, onclick: async (event) => {
            event.currentTarget.disabled = true;
            const back = await model.backend.clear();
            await model.reload();
            toast('Your homes are removed', async () => {
              await back();
              await model.reload();
            });
          } }, icon('remove'), 'Remove them all'),
          h('a', { class: 'button', href: './?demo' }, icon('eye'), 'See an example'))) : null,
        page.own && !hasExtension() ? null : h('section', { class: 'setting' }, h('h3', null, icon('refresh'), 'Going easy on the sites', info('The same search is not loaded twice within 10 minutes.|After a human check or a refusal, a site rests for at least 15 minutes.|Nothing is retried by itself.')),
          GENTLE.filter(([key]) => !page.own || IN_THE_BROWSER.includes(key)).map(([key, label, low, high, unit, tip]) => {
            const input = h('input', { type: 'number', class: 'number', min: low, max: high, value: model.safety[key], onchange: () => {
              const value = Math.min(high, Math.max(low, Math.round(+input.value || low)));
              input.value = value;
              model.change({ safety: { ...model.safety, [key]: value } }, { quiet: true });
              model.emit('rank');
            } });
            return h('label', { class: 'setting-row' }, h('span', null, label, tip ? info(tip) : null), h('span', null, input, unit));
          })),
        run ? h('section', { class: 'setting' }, h('h3', null, icon('search'), `Last search, ${stamp(run.finished || run.started)}`),
          h('table', { class: 'runs' }, Object.entries(run.stats || {}).filter(([site]) => SITE[site]).map(([site, s]) => h('tr', null, h('th', null, SITE[site]), h('td', null, `${count(s.found) || 0} homes${s.total > s.found ? ` of ${count(s.total)}` : ''}`), h('td', null, plural(s.page_loads || 0, 'page')), h('td', { class: 'flag' }, s.error || ''))))) : null,
        model.events?.length ? h('details', { class: 'setting' }, h('summary', null, 'Activity'), h('ol', { class: 'log' }, [...model.events].reverse().map((e) => h('li', { class: e.level === 'error' ? 'is-error' : null }, h('span', null, time(e.t || e.time)), e.message)))) : null,
        page.own && !hasExtension() ? h('section', { class: 'setting' }, h('h3', null, icon('search'), 'StreetEasy and Zillow'), h('button', { type: 'button', class: 'button', onclick: (event) => {
          event.currentTarget.closest('dialog').close();
          page.offer();
        } }, icon('search'), 'Search them')) : null,
        page.demo ? h('section', { class: 'setting' }, h('h3', null, icon('undo'), 'Example homes'), h('div', { class: 'choices' }, h('button', { type: 'button', class: 'button', onclick: () => model.backend.startOver() }, 'Start over'),
          page.searchExample ? h('button', { type: 'button', class: 'button', onclick: (event) => {
            event.currentTarget.closest('dialog').close();
            page.searchExample();
          } }, 'Try a search') : null)) : null,
        h('details', { class: 'setting' }, h('summary', null, 'Sources and credits'), h('ul', { class: 'credits' },
          h('li', null, 'Buildings, heights and lots: NYC Open Data and NYC Planning'), h('li', null, 'Subway: Metropolitan Transportation Authority'),
          h('li', null, 'Streets, parks and shoreline: © ', h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, 'OpenStreetMap'), ' contributors'),
          h('li', null, 'Letters: Jost and Atkinson Hyperlegible Next'), h('li', null, 'Code: ', h('a', { href: REPO, target: '_blank', rel: 'noopener' }, 'GitHub')),
          page.demo || page.own ? null : [['Photo model', settings.vision_model], ['Judging model', settings.typesafe_model], ['Words model', settings.text_model], ['Chrome', settings.chrome_mode === 'dedicated' ? 'its own profile' : 'yours']].filter(([, v]) => isText(v)).map(([k, v]) => h('li', null, `${k}: ${v}`)),
          page.demo ? h('li', { class: 'photo-credits' }) : null)));
      if (page.demo) {
        const photos = await fetch('demo/photos/photos.json').then((r) => r.json()).catch(() => []);
        const people = new Map(photos.map((p) => [p.credit, p.credit_url]));
        body.querySelector('.photo-credits').append('Photos on Unsplash by ', ...[...people].flatMap(([name, url], i) => [i ? ', ' : '', h('a', { href: url, target: '_blank', rel: 'noopener' }, name)]));
      }
      for (const el of [...body.childNodes]) if (el.nodeType === 3) el.remove();
      if (part) body.querySelector(`#setting-${part}`)?.scrollIntoView();
    });
  };
  model.on('saved', (ok) => !ok && toast(page.own ? 'Your changes are not saved: this browser has no room' : 'Your changes are not saved: the tool does not answer', null, { warn: true }));
}
const time = (text) => {
  const m = /[T ](\d{2}):(\d{2})/.exec(text || '');
  return m ? clock(+m[1] * 60 + +m[2]) : '';
};
