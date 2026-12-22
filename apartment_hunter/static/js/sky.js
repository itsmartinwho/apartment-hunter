// The colours of the model at one moment: how warm the sun is, how blue the shade, how light the sky.

import { RAD } from './camera.js';
import { clamp } from './geo.js';

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const ease = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export const GOLD = [1.0, 0.70, 0.07];

export function sunVector({ azimuth, height }) {
  const h = height * RAD;
  return [Math.sin(azimuth * RAD) * Math.cos(h), Math.cos(azimuth * RAD) * Math.cos(h), Math.sin(h)];
}

export function moodOf(sun) {
  const up = ease(-4, 9, sun.height); // 0 before dawn, 1 in full day.
  const high = ease(4, 32, sun.height);
  const warm = mix([0.600, 0.365, 0.080], [0.335, 0.250, 0.070], high);
  return {
    sun: sunVector(sun),
    sunColor: warm.map((v) => v * ease(-1, 6, sun.height)),
    skyColor: mix([0.34, 0.42, 0.60], mix([0.675, 0.725, 0.850], [0.745, 0.812, 0.920], high), up),
    haze: mix([0.40, 0.48, 0.65], mix([0.965, 0.925, 0.890], [0.930, 0.955, 0.980], high), up),
    zenith: mix([0.20, 0.27, 0.46], mix([0.60, 0.71, 0.86], [0.52, 0.70, 0.90], high), up),
    water: [0.780, 0.880, 0.970],
    land: [0.930, 0.942, 0.958],
    park: [0.835, 0.905, 0.835],
    street: [0.975, 0.982, 0.990],
    gold: GOLD,
  };
}
