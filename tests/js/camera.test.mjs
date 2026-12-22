import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fitPoints, groundAt, placeCamera, project } from '../../apartment_hunter/static/js/camera.js';

const near = (value, want, within) => assert.ok(Math.abs(value - want) <= within, `${value} != ${want}`);
const orbit = { x: 200, y: -500, distance: 2500, bearing: 29, pitch: 45 };
const eyes = { eye: [100, 200, 60], bearing: 210, look: -5 };

test('project and groundAt undo each other, for an orbit and for eyes at a window', () => {
  for (const view of [orbit, eyes]) {
    const camera = placeCamera(view, 1440, 900, { left: 300, right: 0, top: 40, bottom: 0 });
    for (const [sx, sy] of [[720, 700], [100, 850], [1300, 620]]) {
      const [x, y] = groundAt(camera, sx, sy);
      const back = project(camera, x, y, 0);
      near(back.x, sx, 0.5);
      near(back.y, sy, 0.5);
    }
  }
});

test('padding moves the looked-at point to the middle of what is left', () => {
  const plain = placeCamera(orbit, 1000, 800);
  near(project(plain, orbit.x, orbit.y).x, 500, 0.01);
  near(project(plain, orbit.x, orbit.y).y, 400, 0.01);
  const padded = placeCamera(orbit, 1000, 800, { left: 300, right: 100, top: 0, bottom: 200 });
  near(project(padded, orbit.x, orbit.y).x, 600, 0.01);
  near(project(padded, orbit.x, orbit.y).y, 300, 0.01);
});

test('a point behind the camera has no place on screen', () => {
  assert.equal(project(placeCamera(eyes, 800, 600), 100 + 500 * 0.5, 200 + 500 * 0.866, 60), null);
});

const spread = [[-3000, -4000, 0], [2500, 3000, 200], [0, 800, 0], [1800, -2000, 40]];
const frames = [
  [1440, 900, { left: 440, right: 20, top: 80, bottom: 20 }],
  [390, 500, { left: 10, right: 10, top: 40, bottom: 60 }],
];
for (const [width, height, pad] of frames) {
  for (const [name, points] of Object.entries({
    spread, one: [[500, 700, 30]], close: [[500, 700, 0], [501, 700, 0], [500, 701, 5]],
  })) {
    test(`fitPoints shows ${name} points inside the padded frame at ${width}x${height}`, () => {
      const view = fitPoints(points, width, height, pad, { bearing: 29, pitch: 45 });
      const camera = placeCamera(view, width, height, pad);
      for (const [x, y, z] of points) {
        const seen = project(camera, x, y, z);
        assert.ok(seen.x >= pad.left - 2 && seen.x <= width - pad.right + 2, `x ${seen.x}`);
        assert.ok(seen.y >= pad.top - 2 && seen.y <= height - pad.bottom + 2, `y ${seen.y}`);
      }
      if (name !== 'spread') near(view.distance, 700, 1);
    });
  }
}
