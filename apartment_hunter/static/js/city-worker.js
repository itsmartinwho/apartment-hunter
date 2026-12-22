// Heavy work off the main thread, so the page never stutters: building the city's shapes and every home's sun.

import { loadCity } from './city-data.js';
import { buffersOf, cityMesh } from './city-mesh.js';
import { homeLight } from './sun.js';

let ready = null;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      ready = loadCity(data.url);
      const mesh = cityMesh(await ready);
      self.postMessage({ type: 'mesh', mesh }, buffersOf(mesh));
    } else if (data.type === 'light') {
      const city = await ready;
      const batch = 24; // Small batches, so the first homes show their sun at once.
      for (let i = 0; i < data.homes.length; i += batch) {
        const lights = data.homes.slice(i, i + batch).map((home) => [home.id, homeLight(city, home, data.known[home.id])]);
        self.postMessage({ type: 'light', round: data.round, lights, done: i + batch >= data.homes.length });
      }
      if (!data.homes.length) self.postMessage({ type: 'light', round: data.round, lights: [], done: true });
    }
  } catch (error) {
    self.postMessage({ type: 'failed', message: String(error && error.message ? error.message : error) });
  }
};
