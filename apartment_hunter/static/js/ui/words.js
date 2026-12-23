// "Say it in your own words". The page reads the sentence itself, as it is typed. The tool on a computer can ask a paid
// model instead, and then shows the changes first, to use or drop.

import { count, h, icon, isText, plural } from './dom.js';
import { TASTE } from './limits.js';
import { AMENITY_LABELS } from '../rank.js';
import { money } from './dom.js';
import { layer, toast } from './layers.js';
import { wishBox } from './wish-box.js';

const IDEAS = ['Two bedrooms under $7,000, 4 hours of sun, near Prospect Park', '20 minutes to Bryant Park, elevator, washer/dryer, not on the ground floor', 'Fair rent, 5 minutes to the subway, in the East Village or Williamsburg'];

const NAMES = {
  price_min: 'Lowest rent', price_max: 'Highest rent', beds_min: 'Fewest bedrooms', beds_max: 'Most bedrooms', baths_min: 'Bathrooms', sqft_min: 'Smallest size',
  move_in_from: 'Move in from', move_in_by: 'Move in by', strict_move_in: 'Only with a date', areas: 'Neighborhoods', max_tier: 'Lowest feeling shown', max_walk_min: 'Walk to the subway',
  max_travel_min: 'Longest trip', sun_min: 'Hours of sun', fair_max: 'Percent over similar homes', no_ground_floor: 'Not on the ground floor', must_have: 'Must have', sources: 'Sites', include_building_groups: 'Whole buildings', use_net_effective: 'Count free months',
};

export function mountWords(page) {
  const { model } = page;
  const worded = (group, id, value) => {
    if (value === null || value === undefined) return 'Any';
    if (group === 'weights') return `${value} of 10`;
    if (group === 'tiers') return TASTE[value] || String(value);
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (id.startsWith('price')) return money(value);
    if (id === 'areas') return value.map((a) => model.areas.byId.get(Number(a))?.name || a).join(', ');
    if (id === 'must_have') return value.map((a) => AMENITY_LABELS[a] || a).join(', ') || 'Nothing';
    if (id === 'max_tier') return TASTE[value];
    if (id.endsWith('_min') && /walk|travel/.test(id)) return value ? `${value} min` : 'Any';
    if (id === 'sqft_min') return `${value} ft²`;
    return Array.isArray(value) ? value.join(', ') : String(value);
  };
  const nameOf = (group, id) => (group === 'weights' ? model.config.criteria.find((c) => c.id === id)?.label : group === 'tiers' ? model.areas.byId.get(Number(id))?.name : NAMES[id]) || id;

  page.openWords = () => {
    if (page.demo || !model.config.keys?.text) return openBox();
    let answer = null;
    layer('Say it in your own words', (body, close) => {
      const box = h('textarea', { rows: 4, class: 'text', maxlength: 2000, placeholder: 'Quiet one-bedroom under $4,500, lots of light, near the L or the G, a dishwasher if possible', 'aria-label': 'What you want' });
      const go = h('button', { type: 'button', class: 'button is-main' }, 'See what changes');
      const out = h('div', { class: 'word-changes', 'aria-live': 'polite' });
      const ask = async (text) => {
        if (!isText(text)) return box.focus();
        go.disabled = true;
        out.replaceChildren(h('p', { class: 'quiet is-working' }, 'Reading'));
        try {
          answer = await model.backend.describe(text, model.limits, model.weights, model.tiers);
          show();
        } catch (error) {
          out.replaceChildren(h('p', { class: 'flag' }, icon('warn'), error.message));
        }
        go.disabled = false;
        return undefined;
      };
      const show = () => {
        const { changes = [], notes = [] } = answer;
        out.replaceChildren(
          changes.length ? h('ul', { class: 'change-list' }, changes.map((c) => h('li', { 'data-tip': c.evidence ? `You said “${c.evidence}”|${Math.round((c.confidence || 0) * 100)}% sure` : null },
            h('span', null, nameOf(c.group, c.id)), h('s', null, worded(c.group, c.id, c.from)), icon('next', 16), h('b', null, worded(c.group, c.id, c.to))))) : h('p', { class: 'quiet' }, 'Nothing to change'),
          notes.length ? h('ul', { class: 'notes-list' }, notes.map((note) => h('li', null, typeof note === 'string' ? note : note.text || ''))) : '',
          changes.length ? h('button', {
            type: 'button', class: 'button is-main', onclick: () => {
              const before = { limits: model.limits, weights: model.weights, tiers: model.tiers };
              model.change({ limits: { ...model.limits, ...answer.limits }, weights: { ...answer.weights }, tiers: { ...answer.tiers } });
              close();
              toast(`${changes.length} ${changes.length === 1 ? 'change' : 'changes'} made`, () => model.change(before));
            },
          }, icon('check'), 'Use these') : '');
      };
      go.addEventListener('click', () => ask(box.value));
      box.addEventListener('keydown', (event) => event.key === 'Enter' && (event.metaKey || event.ctrlKey) && ask(box.value));
      body.append(box, go, out);
    });
    return undefined;
  };

  // The sentence sets the filters as it is typed. It stays for the next time the drawer opens.
  let kept = null;
  function openBox() {
    const chips = h('div', { class: 'chips' });
    const fits = h('b');
    const ideas = h('div', { class: 'sentences' }, IDEAS.map((idea) => h('button', { type: 'button', class: 'sentence', onclick: () => {
      kept.set(idea);
      kept.input.focus();
    } }, idea)));
    const paint = () => {
      const parts = kept.parts();
      fits.textContent = `${count(model.ranked.length)} of ${plural(model.homes.length, 'home')} fit`;
      ideas.hidden = Boolean(kept.input.value.trim());
      chips.replaceChildren(...parts.map((part) => h('button', {
        type: 'button', class: `chip${part.needs ? ' is-asking' : ''}`, 'aria-label': part.needs ? 'Where do you work?' : `Remove ${part.text}`,
        onclick: () => (part.needs ? page.openPlaces() : kept.drop(part)),
      }, icon(part.icon, 16), part.needs ? `${part.text.replace(/ to .*/, '')} to where?` : part.text, part.needs ? null : icon('close', 14))));
    };
    kept ||= wishBox(page, { placeholder: 'Sunny one-bedroom under $5,000, 25 minutes to Union Square, fair rent', onread: () => kept?.repaint?.() });
    kept.repaint = paint;
    kept.input.addEventListener('input', paint);
    const shown = layer('Say it in your own words', (body) => body.append(kept, chips, ideas), {
      foot: [fits, h('button', { type: 'button', class: 'button is-main', onclick: () => shown.close() }, 'Show them')],
      onclose: () => { kept.repaint = null; },
    });
    paint();
    setTimeout(() => kept.input.focus(), 60);
  }
}
