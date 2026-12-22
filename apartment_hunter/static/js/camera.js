// Small matrix and camera helpers. Metres, x east, y north, z up; matrices are column by column.

import { clamp } from './geo.js';

export const RAD = Math.PI / 180;
export const FOV = 30; // Degrees. A long lens keeps towers upright, like a photograph of a model.

export function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function unitVector(v) {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

export function basis(right, up, back, origin) {
  return new Float32Array([
    right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0,
    -dot(right, origin), -dot(up, origin), -dot(back, origin), 1,
  ]);
}

export function perspective(fov, aspect, near, far, shiftX = 0, shiftY = 0) {
  const f = 1 / Math.tan((fov * RAD) / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, -shiftX, -shiftY, (far + near) / (near - far), -1, 0, 0,
    (2 * far * near) / (near - far), 0]);
}

export function ortho(halfWidth, halfHeight, near, far) {
  return new Float32Array([1 / halfWidth, 0, 0, 0, 0, 1 / halfHeight, 0, 0, 0, 0, 2 / (near - far), 0, 0, 0,
    (far + near) / (near - far), 1]);
}

// Where a camera stands. `view` is either an orbit {x, y, distance, bearing, pitch} around a point on the ground,
// or a pair of eyes {eye: [x, y, z], bearing, look} at a window (look: degrees above the horizon).
export function placeCamera(view, width, height, pad = { left: 0, right: 0, top: 0, bottom: 0 }) {
  const b = view.bearing * RAD;
  const forwardFlat = [Math.sin(b), Math.cos(b), 0];
  let eye;
  let forward;
  let near;
  let far;
  let fov = view.fov || FOV;
  if (view.eye) {
    const l = (view.look || 0) * RAD;
    eye = view.eye;
    forward = [forwardFlat[0] * Math.cos(l), forwardFlat[1] * Math.cos(l), Math.sin(l)];
    near = 0.6;
    far = 30_000;
    fov = view.fov || 62;
  } else {
    const p = view.pitch * RAD;
    forward = [forwardFlat[0] * Math.sin(p), forwardFlat[1] * Math.sin(p), -Math.cos(p)];
    eye = [view.x - forward[0] * view.distance, view.y - forward[1] * view.distance, -forward[2] * view.distance];
    near = Math.max(2, view.distance * 0.08);
    far = view.distance * 6 + 6000;
  }
  const right = [Math.cos(b), -Math.sin(b), 0];
  const up = cross(right, forward);
  const back = [-forward[0], -forward[1], -forward[2]];
  const shiftX = (pad.left - pad.right) / width;
  const shiftY = (pad.bottom - pad.top) / height;
  const matrix = multiply(perspective(fov, width / height, near, far, shiftX, shiftY), basis(right, up, back, eye));
  return { matrix, eye, forward, right, up, width, height, fov, shiftX, shiftY, far };
}

// Screen place of a point in the city; null when it is behind the camera.
export function project(camera, x, y, z = 0) {
  const m = camera.matrix;
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (w <= 0) return null;
  return {
    x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * 0.5 * camera.width,
    y: (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5 * camera.height,
    depth: w,
  };
}

// The direction a screen point looks in.
export function rayAt(camera, sx, sy) {
  const t = Math.tan((camera.fov * RAD) / 2);
  const u = ((sx / camera.width) * 2 - 1 - camera.shiftX) * t * (camera.width / camera.height);
  const v = (1 - (sy / camera.height) * 2 - camera.shiftY) * t;
  return unitVector([0, 1, 2].map((i) => camera.forward[i] + camera.right[i] * u + camera.up[i] * v));
}

// The ground point under a screen point, no further than `reach` metres from the eye.
export function groundAt(camera, sx, sy, reach = 40_000, level = 0) {
  const ray = rayAt(camera, sx, sy);
  const down = camera.eye[2] - level;
  let t = ray[2] < -1e-5 ? down / -ray[2] : reach;
  t = Math.min(t, reach);
  return [camera.eye[0] + ray[0] * t, camera.eye[1] + ray[1] * t];
}

// The nearest orbit that shows every point [x, y, z] inside the padded frame.
export function fitPoints(points, width, height, pad, { bearing, pitch, closest = 700, furthest = 34_000 }) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const view = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, bearing, pitch, distance: closest,
  };
  const inner = { l: pad.left, r: width - pad.right, t: pad.top, b: height - pad.bottom };
  for (let round = 0; round < 40; round += 1) {
    const camera = placeCamera(view, width, height, pad);
    const seen = points.map(([x, y, z = 0]) => project(camera, x, y, z));
    if (seen.some((p) => !p)) {
      view.distance *= 1.6;
      continue;
    }
    const left = Math.min(...seen.map((p) => p.x));
    const rightmost = Math.max(...seen.map((p) => p.x));
    const top = Math.min(...seen.map((p) => p.y));
    const bottom = Math.max(...seen.map((p) => p.y));
    // Centre what is seen, then step closer or further.
    const from = groundAt(camera, (left + rightmost) / 2, (top + bottom) / 2);
    const to = groundAt(camera, (inner.l + inner.r) / 2, (inner.t + inner.b) / 2);
    view.x += clamp(from[0] - to[0], -4000, 4000) * 0.8;
    view.y += clamp(from[1] - to[1], -4000, 4000) * 0.8;
    const need = Math.max((rightmost - left) / Math.max(40, inner.r - inner.l), (bottom - top) / Math.max(40, inner.b - inner.t));
    view.distance = clamp(view.distance * clamp(need, 0.6, 1.6), closest, furthest);
  }
  return view;
}
