// Why a home is where it is, and what it gives up, in a few plain words with its own numbers.

import { isNum } from './geo.js';
import {
  CRITERION_IDS, GROUPS, ODDLY_CHEAP, averageTrip, believedFloor, centralTrip, criterionScores, dayNumber, effectivePrice, estimatedFloor,
} from './rank.js';

const FAMILY = {
  light: 'light', windows: 'light', sunlight: 'light', size: 'space', bedrooms: 'space', space: 'space',
  price: 'money', value: 'money', deal: 'money', subway: 'subway', lines: 'subway',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const oneDecimal = (n) => String(Math.round(n * 10) / 10);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const ordinal = (n) => {
  const tail = n % 100;
  const end = tail > 10 && tail < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return `${n}${end}`;
};

// One function per criterion: (home, good, ctx, score) -> text, or null when there is nothing honest to say.
export const TEXT = {
  price(home, good, ctx) {
    const price = effectivePrice(home, ctx.limits);
    const max = ctx.limits?.price_max;
    if (!isNum(price) || !isNum(max) || max <= 0 || ctx.limits.no_budget) return null;
    if (good) return max - price >= 100 ? `${money(max - price)} under budget` : null;
    if (price > max) return 'Over your budget';
    return price >= 0.9 * max ? 'Top of your budget' : null;
  },
  value(home, good, ctx) {
    const entry = ctx.fair?.get(home.id);
    if (!isNum(entry?.gap) || (good ? entry.gap < 0.02 : entry.gap > -0.02)) return null;
    const own = isNum(home.net_effective) && home.net_effective > 0 ? home.net_effective : home.price;
    const fair = entry.fair ?? own / (1 - entry.gap);
    return `${money(Math.abs(fair - own))} ${good ? 'under' : 'over'} similar homes`;
  },
  neighborhood(home, good, ctx) {
    if (!home.area_name || home.area_id == null) return null;
    const { tier } = ctx.areas.tierOf(home.area_id, ctx.tiers);
    if (good) return { 1: 'An area you love', 2: 'An area you like' }[tier] || null;
    return tier === 4 ? 'Area low on your list' : null;
  },
  subway(home, good) {
    const walk = home.subway?.walk_min;
    if (!isNum(walk) || (good ? walk > 6 : walk < 9)) return null;
    const minutes = `${Math.max(1, Math.round(walk))} min`;
    if (!good) return `${minutes} to the subway`;
    const lines = home.subway.lines || [];
    return `${minutes} to the ${lines.length ? lines.join('/') : 'subway'}`;
  },
  lines(home, good) {
    const n = home.lines_nearby?.length || 0;
    if (good) return n >= 4 ? `${plural(n, 'subway line')} nearby` : null;
    if (n > 2) return null;
    if (n) return `Only ${plural(n, 'subway line')}`;
    const walk = home.subway?.walk_min;
    return isNum(walk) ? `${Math.round(walk)} min to the subway` : 'No subway nearby';
  },
  travel(home, good, ctx) {
    const average = averageTrip(home, ctx);
    const central = average === null ? centralTrip(home, ctx) : null;
    if (central !== null) {
      if (good ? central > 25 : central < 35) return null;
      return `${Math.round(central)} min to Midtown and Downtown`;
    }
    if (average === null || (good ? average > 30 : average < 35)) return null;
    const trips = ctx.trips.get(home.id).map((min, i) => ({ min, label: ctx.places?.[i]?.label }))
      .filter((t) => isNum(t.min));
    if (trips.length > 1 && good) return `${Math.round(average)} min average to your places`;
    const worst = trips.reduce((a, b) => (b.min > a.min ? b : a));
    return `${Math.round(worst.min)} min to ${worst.label || 'your place'}`;
  },
  size(home, good) {
    const { sqft } = home;
    if (!sqft) return TEXT.bedrooms(home, good); // An estimate comes from the bedrooms, so name those.
    if (good ? sqft < 750 : sqft > 600) return null;
    const text = `${Math.round(sqft).toLocaleString('en-US')} ft²`;
    return good ? text : `Only ${text}`;
  },
  bedrooms(home, good) {
    const { beds } = home;
    if (!isNum(beds)) return null;
    if (good) return beds >= 2 ? plural(beds, 'bedroom') : null;
    if (beds === 0) return 'Studio';
    return beds === 1 ? 'Only 1 bedroom' : null;
  },
  floor(home, good, ctx) {
    if (home.is_penthouse) return good ? 'Penthouse' : null;
    const floor = believedFloor(home, ctx);
    if (floor !== null) {
      if (good) return floor >= 5 ? `${ordinal(floor)} floor` : null;
      if (floor > 3) return null;
      return floor <= 0 ? 'Ground floor' : `${ordinal(floor)} floor`;
    }
    const estimate = estimatedFloor(home);
    if (estimate === null) return null;
    if (good) return estimate >= 8 ? 'High floor' : null;
    return estimate <= 3 ? 'Low floor' : null;
  },
  move_in(home, good, ctx) {
    const day = dayNumber(home.available_at);
    const start = dayNumber(ctx.limits?.move_in_from);
    const end = dayNumber(ctx.limits?.move_in_by);
    if (day === null || start === null || end === null || good !== (day >= start && day <= end)) return null;
    const date = new Date(day * 86_400_000);
    return `Free from ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
  },
  deal(home, good) {
    const { months_free: months, net_effective: net, price } = home;
    const off = isNum(net) && net > 0 && isNum(price) && price > net ? price - net : 0;
    if (!good) return months === 0 && !off ? 'No free months' : null;
    if (months > 0) return `${plural(months, 'month')} free`;
    return off ? `${money(off)} a month off` : null;
  },
  sunlight(home, good, ctx) {
    const hours = ctx.light?.get(home.id)?.expected;
    if (!isNum(hours) || (good ? hours < 2.5 : hours > 2)) return null;
    return hours < 0.05 ? 'No direct sun' : `${oneDecimal(hours)} h of sun a day`;
  },
  views(home, good, ctx, score) {
    if (!good) return score <= 0.25 ? 'No real view' : null;
    if (score < 0.65) return null;
    const seen = String(home.inspection?.observations?.view || '').toLowerCase();
    const what = ['skyline', 'park', 'water'].find((w) => seen.includes(w) && !seen.includes(`no ${w}`));
    return score >= 0.8 && what ? `${what[0].toUpperCase()}${what.slice(1)} view` : 'Open view';
  },
  light(home, good, ctx, score) {
    if (good) return score >= 0.65 ? 'Bright rooms' : null;
    return score <= 0.35 ? 'Little daylight' : null;
  },
  windows(home, good, ctx, score) {
    if (!good) return score <= 0.25 ? 'Small windows' : null;
    if (score >= 0.9) return 'Floor-to-ceiling windows';
    return score >= 0.6 ? 'Large windows' : null;
  },
  renovation(home, good, ctx, score) {
    if (!good) return score <= 0.4 ? 'Older finishes' : null;
    if (score >= 0.9) return 'Like new';
    return score >= 0.6 ? 'Just renovated' : null;
  },
  space(home, good, ctx, score) {
    if (good) return score >= 0.65 ? 'Feels roomy' : null;
    return score <= 0.25 ? 'Feels cramped' : null;
  },
};

const FEW = 6;
const medians = new WeakMap();

function median(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

// Medians of the matching homes, kept per list so explaining many homes costs one pass.
function fieldMedians(field, ctx) {
  let out = medians.get(field);
  if (out) return out;
  const scores = field.map((h) => h.scores || criterionScores(h, ctx));
  // A visitor's first homes are too few to be a yardstick: each is then held against the middle mark.
  const few = field.length < FEW && field[0]?.source === 'own';
  out = Object.fromEntries(CRITERION_IDS.map((id) => [id, few ? 0.5 : median(scores.map((s) => s[id]).filter(isNum))]));
  medians.set(field, out);
  return out;
}

// `field` is the list of matching homes (rank().homes); a new ranking is a new list.
export function explain(home, field, ctx) {
  const middle = fieldMedians(field, ctx);
  const scores = home.scores || criterionScores(home, ctx);
  const total = CRITERION_IDS.reduce((sum, id) => sum + Math.max(0, ctx.weights?.[id] ?? 0), 0);
  const lifts = [];
  for (const id of CRITERION_IDS) {
    const weight = ctx.weights?.[id] ?? 0;
    if (weight <= 0 || !isNum(scores[id]) || middle[id] === null) continue;
    const lift = (weight * (scores[id] - middle[id])) / total;
    if (Math.abs(lift) > 1e-9) lifts.push({ id, lift });
  }

  const pick = (good, most) => {
    const out = [];
    const used = new Set();
    const side = lifts.filter((l) => (good ? l.lift > 0 : l.lift < 0))
      .sort((a, b) => Math.abs(b.lift) - Math.abs(a.lift));
    for (const { id, lift } of side) {
      if (out.length === most) break;
      const family = FAMILY[id] || id;
      if (used.has(family)) continue;
      const text = TEXT[id](home, good, ctx, scores[id]);
      if (!text) continue;
      used.add(family);
      out.push({ id, group: GROUPS.find((g) => g.criteria.includes(id)).id, text, lift });
    }
    return out;
  };

  const cost = pick(false, 2);
  if (ctx.fair?.get(home.id)?.gap >= ODDLY_CHEAP) {
    cost.unshift({ id: 'value', group: 'cost', text: 'Oddly cheap: ask why', lift: 0 });
    cost.length = Math.min(2, cost.length);
  }
  return { why: pick(true, 3), cost };
}
