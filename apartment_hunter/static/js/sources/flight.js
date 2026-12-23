// Reads the data a StreetEasy page carries for itself (React flight rows). The same reader as rsc.py.

const HEX = /^[0-9a-f]+$/;
const REF = /^\$([0-9a-f]+)$/;
const MAX_DEPTH = 80;

const bytesOf = (point) => (point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4);

// Splits the text into rows: id -> {text} or {source}. Text rows state their length in bytes.
function rowsOf(raw) {
  const out = new Map();
  let i = 0;
  while (i < raw.length) {
    const colon = raw.indexOf(':', i);
    if (colon < 0) break;
    const key = raw.slice(i, colon);
    const newline = raw.indexOf('\n', i);
    if (!HEX.test(key)) {
      i = newline < 0 ? raw.length : newline + 1;
      continue;
    }
    const from = colon + 1;
    const comma = raw.startsWith('T', from) ? raw.indexOf(',', from) : -1;
    if (comma > 0 && comma < from + 12 && HEX.test(raw.slice(from + 1, comma))) {
      const length = parseInt(raw.slice(from + 1, comma), 16);
      let at = comma + 1;
      for (let size = 0; size < length && at < raw.length;) {
        const point = raw.codePointAt(at);
        size += bytesOf(point);
        at += point > 0xffff ? 2 : 1;
      }
      out.set(key, { text: raw.slice(comma + 1, at) });
      i = at;
    } else {
      const end = raw.indexOf('\n', from);
      out.set(key, { source: raw.slice(from, end < 0 ? raw.length : end) });
      i = end < 0 ? raw.length : end + 1;
    }
  }
  return out;
}

// Every row's value, with "$<id>" replaced by the row it names. Rows about code become null.
export function parseFlight(raw) {
  const table = rowsOf(raw);
  const done = new Map();
  function get(key, depth) {
    if (done.has(key)) return done.get(key);
    done.set(key, null); // A row that names itself ends here.
    const row = table.get(key);
    let value = null;
    if (row?.text !== undefined) value = row.text;
    else if (row && !/^[IHEDW][[{L]/.test(row.source)) {
      try {
        value = resolve(JSON.parse(row.source), depth + 1);
      } catch { /* Not a row of data. */ }
    }
    done.set(key, value);
    return value;
  }
  function resolve(value, depth) {
    if (depth > MAX_DEPTH) return value;
    if (typeof value === 'string') {
      const ref = REF.exec(value);
      return ref ? get(ref[1], depth + 1) : value;
    }
    if (Array.isArray(value)) return value.map((item) => resolve(item, depth + 1));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, depth + 1)]));
    return value;
  }
  return [...table.keys()].map((key) => get(key, 0));
}

// Every object inside `root` that passes the test, in reading order.
export function findObjects(root, test) {
  const found = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const item = stack.pop();
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    if (!Array.isArray(item) && test(item)) found.push(item);
    stack.push(...(Array.isArray(item) ? [...item] : Object.values(item)).reverse());
  }
  return found;
}
