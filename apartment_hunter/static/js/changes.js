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

// A home first found on one site and now on both goes by another id: what you said about it goes along.
export function carriedMarks(marks, homes) {
  const out = { ...marks };
  let moved = false;
  for (const { id, merged_ids: ids } of homes) {
    for (const other of ids || []) {
      if (other === id || !out[other]) continue;
      out[id] ||= out[other];
      delete out[other];
      moved = true;
    }
  }
  return moved ? out : marks;
}
