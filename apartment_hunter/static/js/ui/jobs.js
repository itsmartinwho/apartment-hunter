// Searching, checking photos and reading a listing: what is going on, told in the header, and the human check.

import { SITE, h, icon, plural } from './dom.js';
import { toast } from './layers.js';

const EVERY_MS = 1000;
const DOING = { search: 'Searching', inspect: 'Checking photos', deep: 'Reading the listing' };

export function mountJobs(page, root) {
  const { model } = page;
  let job = null;
  let timer = 0;
  let known = new Set();
  const strip = page.jobSlot;
  const human = h('section', { class: 'human', role: 'alert', hidden: true });
  root.append(human);
  const active = () => Boolean(job) && ['running', 'waiting_for_user'].includes(job.status);

  function paint() {
    document.body.classList.toggle('is-busy', active());
    strip.hidden = !active();
    model.emit('job', active() ? job : null);
    human.hidden = job?.status !== 'waiting_for_user';
    if (!active()) return;
    const { done = 0, total = 0 } = job.progress || {};
    strip.replaceChildren(h('span', { class: 'spinner' }), h('div', null, h('b', null, DOING[job.kind] || 'Working', total > 1 ? h('span', null, ` ${done} of ${total}`) : null), h('span', { class: 'job-now' }, job.message || '')),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Stop', 'data-tip': 'Stop', onclick: async (event) => {
        event.currentTarget.disabled = true;
        await model.backend.cancel().catch(() => {});
      } }, icon('close')), h('i', { class: 'job-bar', style: { width: `${total ? (done / total) * 100 : 6}%` } }));
    if (!human.hidden) {
      const site = SITE[job.site] || 'The site';
      const wait = Math.round((model.safety.human_wait_s || 300) / 60);
      human.replaceChildren(icon('eye', 34), h('div', null, h('b', null, `${site} wants to know you are human`), h('span', null, page.own ? 'Answer it in the tab that just came forward. The rest goes on by itself.' : 'Answer it in the Chrome window that just came forward. The rest goes on by itself.')),
        h('span', { class: 'human-wait' }, job.kind === 'deep' ? `Stops after ${wait} min` : `Goes on without ${site} after ${wait} min`));
    }
  }

  async function look() {
    clearTimeout(timer);
    try {
      const status = await model.backend.status();
      const was = active();
      job = status.job;
      model.events = status.events || [];
      model.cooldowns = status.source_cooldowns || {};
      model.chrome = status.chrome;
      paint();
      if (active()) timer = setTimeout(look, EVERY_MS);
      else if (was && job) await finished();
    } catch (error) {
      toast(`The tool does not answer: ${error.message}`, null, { warn: true });
      timer = setTimeout(look, EVERY_MS * 5);
    }
  }

  async function finished() {
    const before = new Set(model.five.map((home) => home.id));
    await model.reload();
    const problems = Object.entries(job.stats || {}).filter(([, s]) => s && s.error).map(([site, s]) => `${SITE[site] || site}: ${s.error}`);
    page.problem = job.status === 'failed' ? job.message : null;
    model.emit('job', null);
    if (job.status === 'failed') return model.homes.length ? toast(job.message, null, { warn: true, stay: 15000 }) : undefined; // The first card shows it.
    if (job.status === 'cancelled') return toast('Stopped');
    if (job.kind !== 'search') return toast(job.kind === 'inspect' ? 'Photos checked' : 'Listing read');
    const fresh = model.ranked.filter((home) => !known.has(home.id)).length;
    const cheaper = model.ranked.filter((home) => model.news(home).drop?.date >= (model.lastSearch?.started || '')).length;
    const into = model.five.filter((home) => !before.has(home.id)).length;
    const words = [known.size ? `${fresh} new` : `${plural(model.ranked.length, 'home')} fit`, cheaper && known.size ? `${cheaper} cheaper` : null, into && known.size ? `${into} of them in your top 5` : null].filter(Boolean).join(', ');
    toast(problems.length ? `${words}. ${problems.join('. ')}` : words, null, { warn: problems.length > 0, stay: 12000 });
    page.show('five');
    return undefined;
  }

  const begin = async (work) => {
    if (active()) return toast('Something is still running');
    known = new Set(model.homes.map((home) => home.id));
    try {
      await model.flush();
      const answer = await work();
      job = answer.job;
      paint();
      timer = setTimeout(look, 400);
    } catch (error) {
      toast(error.message, null, { warn: true, stay: 12000 });
    }
    return undefined;
  };
  const withKeys = (work) => (model.config.keys?.photos ? begin(work) : page.openSettings('keys'));
  page.search = () => begin(() => model.backend.search(model.limits, model.safety));
  page.inspect = (ids) => withKeys(() => model.backend.inspect(ids));
  page.deepLook = (ids) => withKeys(() => model.backend.deep(ids, model.safety));
  look();
}
