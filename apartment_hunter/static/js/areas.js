// The neighbourhood tree from config.areas. Same inheritance rules as areas.py, so both sides agree.

export const DEFAULT_AREA_TIER = 3;

// Where a first search on the website looks: Manhattan up to Central Park's north end, and the Brooklyn next to it.
export const CENTRAL_AREAS = [102, 119, 135, 139, 301, 302, 303, 304, 305, 306, 307, 319, 320, 321, 322, 326, 328, 364];

export function buildAreas(list) {
  const byId = new Map();
  for (const a of list || []) {
    const id = Number(a.id);
    byId.set(id, { ...a, id, parent_id: a.parent_id == null ? null : Number(a.parent_id) });
  }

  const children = new Map();
  const roots = [];
  for (const a of byId.values()) {
    if (a.parent_id !== null && a.parent_id !== a.id && byId.has(a.parent_id)) {
      if (!children.has(a.parent_id)) children.set(a.parent_id, []);
      children.get(a.parent_id).push(a);
    } else {
      roots.push(a);
    }
  }

  // Ranking asks for the same chains thousands of times.
  const up = new Map();
  function ancestors(id) {
    let out = up.get(id);
    if (out) return out;
    out = [];
    const seen = new Set([id]);
    let node = byId.get(id);
    while (node && byId.has(node.parent_id) && !seen.has(node.parent_id)) {
      seen.add(node.parent_id);
      out.push(node.parent_id);
      node = byId.get(node.parent_id);
    }
    up.set(id, out);
    return out;
  }

  function descendants(id) {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      for (const child of children.get(stack.pop()) || []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        stack.push(child.id);
      }
    }
    seen.delete(id);
    return [...seen];
  }

  const within = (id, selected) => selected.has(id) || ancestors(id).some((a) => selected.has(a));

  // Also true when every part of the area is selected one by one.
  function covered(id, selected, depth = 0) {
    if (within(id, selected)) return true;
    const kids = children.get(id) || [];
    return depth < 8 && kids.length > 0 && kids.every((k) => covered(k.id, selected, depth + 1));
  }

  function tierOf(id, tiers) {
    if (id != null) {
      for (const current of [id, ...ancestors(id)]) {
        const tier = tiers?.[String(current)];
        if (tier === 1 || tier === 2 || tier === 3 || tier === 4) {
          return { tier, own: current === id, fromName: byId.get(current)?.name ?? null };
        }
      }
    }
    return { tier: DEFAULT_AREA_TIER, own: false, fromName: null };
  }

  function inSelection(id, selected) {
    if (id == null) return false;
    const set = selected instanceof Set ? selected : new Set((selected || []).map(Number));
    return within(id, set);
  }

  // Leaving one part out of a whole borough: the borough is replaced by its other parts.
  function leaveOut(selected, id) {
    let list = selected.filter((a) => a !== id && !descendants(id).includes(a));
    const keep = new Set([id, ...ancestors(id)]);
    for (const parent of [...ancestors(id)].reverse()) {
      if (!list.includes(parent)) continue;
      const parts = (children.get(parent) || []).map((c) => c.id).filter((c) => c !== id);
      list = [...list.filter((a) => a !== parent), ...parts.filter((c) => !keep.has(c)), ...parts.filter((c) => keep.has(c))];
    }
    return list;
  }

  return { byId, children, roots, ancestors, descendants, covered, tierOf, inSelection, leaveOut };
}
