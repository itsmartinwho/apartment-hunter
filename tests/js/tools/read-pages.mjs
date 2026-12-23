// Runs the page's readers on what test_sources_js.py sends, so Python can compare both answers.

import * as found from '../../../apartment_hunter/static/js/found.js';

let text = '';
for await (const chunk of process.stdin) text += chunk;
const { searches = [], lists, captures = [], join = [], complete = null } = JSON.parse(text);
const out = {
  urls: searches.map(({ site, limits }) => found.SOURCES[site].searchUrl(limits, lists)),
  unverified: searches.map(({ site, limits }) => found.SOURCES[site].unverified(limits, lists)),
  captures: captures.map(({ site, extracted, answers }) => found.readCapture(site, { extracted, answers })),
  joined: found.joinSites(join),
  completed: complete ? complete.homes.map(found.completer(complete)) : [],
};
process.stdout.write(JSON.stringify(out));
