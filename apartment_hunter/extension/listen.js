// Runs in a listing page that Apartment Hunter opened, before the page's own code. Keeps a copy of the homes the page
// itself asks for and receives for its map. It sends nothing and changes nothing.

(() => {
  const WANTED = [
    (url) => url.replace(/\/+$/, '') === 'https://api-v6.streeteasy.com',
    (url) => url.startsWith('https://www.zillow.com/') && /async-create-search-page-state|GetSearchPageState/.test(url),
  ];
  const MOST = 60;
  const heard = { waiting: 0, answers: [] };
  window.apartmentHunter = heard;

  const wanted = (address) => {
    try {
      const { href } = new URL(address, window.location.href);
      return WANTED.some((test) => test(href));
    } catch {
      return false;
    }
  };
  const keep = (status, body) => {
    if (heard.answers.length < MOST) heard.answers.push({ status, body });
  };

  const { fetch } = window;
  window.fetch = function apartmentHunterFetch(...request) {
    const answer = fetch.apply(this, request);
    if (wanted(request[0] instanceof Request ? request[0].url : request[0])) {
      heard.waiting += 1;
      answer.then(async (response) => keep(response.status, await response.clone().text()))
        .catch(() => {}).finally(() => { heard.waiting -= 1; });
    }
    return answer;
  };

  const { open, send } = XMLHttpRequest.prototype;
  const asked = new WeakSet();
  XMLHttpRequest.prototype.open = function apartmentHunterOpen(method, url, ...rest) {
    if (wanted(url)) asked.add(this);
    return open.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function apartmentHunterSend(...body) {
    if (asked.has(this)) {
      heard.waiting += 1;
      this.addEventListener('loadend', () => {
        heard.waiting -= 1;
        try {
          keep(this.status, this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText);
        } catch { /* An answer that is not text holds no homes. */ }
      }, { once: true });
    }
    return send.apply(this, body);
  };
})();
