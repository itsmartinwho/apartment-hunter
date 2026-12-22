// What happened to a listing since it was first seen: new, or a changed rent.

import { isNum } from './geo.js';

// price_history is oldest first and its last entry is the current rent.
export function changes(home, lastSearchStarted) {
  const out = {
    isNew: Boolean(lastSearchStarted && (home.first_seen || '') >= lastSearchStarted), drop: null, rise: null,
  };
  const [before, after] = (home.price_history || []).slice(-2);
  if (after && isNum(before.price) && isNum(after.price) && before.price !== after.price) {
    out[after.price < before.price ? 'drop' : 'rise'] = { was: before.price, now: after.price, date: after.t };
  }
  return out;
}
