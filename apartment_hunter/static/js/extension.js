// The page's side of the browser extension (extension/): is it here, can it be, and one search at a time.

const NAME = 'apartment-hunter-extension';
export const FILE = 'apartment-hunter-extension.zip';
export const STORE = null; // Its address in the Chrome Web Store, once it is there: installing is then one press.

export const hasExtension = () => Boolean(document.documentElement.dataset.extension);

// 'yes': this browser takes it. 'computer': only a computer does. 'browser': this one does not.
export function canInstall() {
  const { userAgentData: agent, userAgent, maxTouchPoints } = navigator;
  // An iPad calls itself a Mac, but no Mac has a touch screen.
  if (agent?.mobile || /iPhone|iPad|Android/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'computer';
  return agent?.brands.some(({ brand }) => brand === 'Chromium') ? 'yes' : 'browser';
}

const listeners = new Set();
window.addEventListener('message', ({ source, origin, data }) => {
  if (source === window && origin === window.location.origin && data?.from === NAME) for (const listener of [...listeners]) listener(data.message);
});

// Runs `then` once the extension arrives while the page is open. Returns a way to stop waiting.
export function onArrival(then) {
  const listener = (message) => message.type === 'here' && then();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Asks for these pages and tells `onMessage` everything until the search has ended. Returns a way to stop it.
export function askFor(request, onMessage) {
  const send = (message) => window.postMessage({ to: NAME, message }, window.location.origin);
  const listener = (message) => {
    if (message.type === 'end') listeners.delete(listener);
    onMessage(message);
  };
  listeners.add(listener);
  send({ type: 'search', ...request });
  return () => send({ type: 'stop' });
}
