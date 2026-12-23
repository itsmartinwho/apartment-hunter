// Runs only on the Apartment Hunter page. Carries what the page asks to the extension, and the homes back to the page.

(() => {
  const NAME = 'apartment-hunter-extension';
  const me = crypto.randomUUID();
  let line = null;
  let retired = false;
  const say = (message) => window.postMessage({ from: NAME, message }, window.location.origin);

  function connect() {
    line = chrome.runtime.connect({ name: 'page' });
    line.onMessage.addListener(say);
    line.onDisconnect.addListener(() => {
      line = null;
      say({ type: 'end', problem: 'stopped' }); // Without a search under way the page ignores it.
    });
  }

  window.addEventListener('message', ({ source, origin, data }) => {
    if (source !== window || origin !== window.location.origin || retired) return;
    if (data?.from === NAME && data.message.type === 'here' && data.message.id !== me) retired = true; // An updated extension took over.
    if (data?.to !== NAME) return;
    try {
      if (!line) connect();
      line.postMessage(data.message);
    } catch {
      say({ type: 'end', problem: 'replaced' }); // The extension was updated or removed after this page opened.
    }
  });

  document.documentElement.dataset.extension = chrome.runtime.getManifest().version;
  say({ type: 'here', id: me });
})();
