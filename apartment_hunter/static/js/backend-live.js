// Talks to the tool running on this computer: its listings, its settings and its jobs.

const token = document.querySelector('meta[name="hunter-token"]')?.content || '';

async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`The tool answered ${response.status}`);
  return response.json();
}

async function send(path, body, options = {}) {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hunter-Token': token }, body: JSON.stringify(body), ...options,
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error || `The tool answered ${response.status}`);
  return answer;
}

export const liveBackend = {
  demo: false,
  config: () => read('/api/config'),
  listings: () => read('/api/listings'),
  status: () => read('/api/status'),
  save: (patch, leaving = false) => send('/api/settings', patch, { keepalive: leaving }),
  search: (limits, safety) => send('/api/search', { limits, safety }),
  inspect: (ids) => send('/api/inspect', { ids }),
  deep: (ids, safety) => send('/api/deep', { ids, safety }),
  cancel: () => send('/api/cancel', {}),
  describe: (text, limits, weights, tiers) => send('/api/preferences', { text, limits, weights, tiers }),
};
