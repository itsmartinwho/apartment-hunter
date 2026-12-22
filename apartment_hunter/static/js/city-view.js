// The city on the page: moves the camera, tells the time of day, and puts names, dots and pins on the model.

import { fitPoints, groundAt, placeCamera, project } from './camera.js';
import { CityGL } from './city-gl.js';
import { clamp } from './geo.js';
import { moodOf } from './sky.js';
import { clockTime, sunPosition } from './sun.js';

const RAMP = / (?:En|Ex|Nb|Sb|Eb|Wb|Entrance|Exit|Ramp|Path|Loop|Transverse|Approach)\b/i;
const NORTH = 29; // Manhattan's avenues lean this far east of north; the city stands straight when seen along them.
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const turnBetween = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;

export class CityView {
  // `stage` is a positioned element; the view fills it. Callbacks: onDot(id | null), onOpen(id), onMove(), onGround(x, y).
  constructor(stage, { onDot = () => {}, onOpen = () => {}, onMove = () => {}, onGround = null } = {}) {
    Object.assign(this, { stage, onDot, onOpen, onMove, onGround });
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'city-canvas';
    this.over = document.createElement('canvas');
    this.over.className = 'city-names';
    this.pinLayer = document.createElement('div');
    this.pinLayer.className = 'city-pins';
    stage.append(this.canvas, this.over, this.pinLayer);
    this.paint = this.over.getContext('2d');
    this.view = { x: -900, y: 600, distance: 11_000, bearing: NORTH, pitch: 56 };
    this.pad = { left: 0, right: 0, top: 0, bottom: 0 };
    this.moment = { year: new Date().getFullYear(), month: 5, day: 21, minutes: 10 * 60 };
    this.picks = [];
    this.pins = [];
    this.dots = [];
    this.route = null;
    this.areas = [];
    this.stations = [];
    this.showStations = false;
    this.places = []; // Where the renter goes: {x, y, label}.
    this.tints = null;
    this.hovered = null;
    this.coarse = window.matchMedia('(pointer: coarse)').matches;
    try {
      this.gl = new CityGL(this.canvas, { shadowSize: this.coarse ? 2048 : 4096 });
    } catch (error) {
      this.gl = null; // Still a map: shores, parks and streets drawn flat.
      console.warn(error);
    }
    this.canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.lost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.gl = new CityGL(this.canvas, { shadowSize: this.coarse ? 2048 : 4096 });
      if (this.reload) this.reload();
    });
    this.resize();
    new ResizeObserver(() => this.resize()).observe(stage);
    this.gestures();
  }

  resize() {
    const { width, height } = this.stage.getBoundingClientRect();
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.dpr = Math.min(window.devicePixelRatio || 1, this.coarse ? 1.75 : 2);
    for (const canvas of [this.canvas, this.over]) {
      canvas.width = Math.round(this.width * this.dpr);
      canvas.height = Math.round(this.height * this.dpr);
    }
    if (this.gl) this.gl.ratio = this.dpr;
    this.draw();
  }

  load(mesh) {
    this.loaded = true;
    if (this.gl) this.gl.load(mesh);
    this.draw();
  }

  setCity(city) {
    this.city = city;
    this.draw();
  }

  // Frame of the page that panels cover, so the city centres on what is left.
  setPad(pad) {
    this.pad = { ...this.pad, ...pad };
    this.draw();
  }

  setMoment(moment) {
    this.moment = { ...this.moment, ...moment };
    this.draw();
  }

  sun() {
    const { year, month, day, minutes } = this.moment;
    return sunPosition(clockTime(year, month, day, minutes));
  }

  camera(view = this.view, width = this.width, height = this.height, pad = this.pad) {
    const eyes = Boolean(view.eye);
    return placeCamera(view, width, height, eyes ? { left: 0, right: 0, top: 0, bottom: 0 } : pad);
  }

  draw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.frame();
    });
  }

  scene(camera, view) {
    const far = view.eye ? 5200 : clamp(view.distance * 2.6, 2600, 60_000);
    const near = view.eye ? 700 : view.distance * 1.3;
    const ground = [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0], [0.5, 1]]
      .map(([u, v]) => groundAt(camera, u * camera.width, v * camera.height, view.eye ? 2600 : Math.min(far, 34_000)));
    if (view.eye) ground.push([camera.eye[0], camera.eye[1]]);
    return {
      ...moodOf(this.sun()), ground, hazeRange: [near, far * 1.25],
      glass: view.eye ? 1 : clamp((5200 - view.distance) / 2600), picks: view.eye ? [] : this.picks,
      glows: view.eye ? [] : this.picks.map((p) => [p.x, p.y, 0.62 * p.strength, clamp(view.distance * 0.022, 26, 230)]),
    };
  }

  frame() {
    const camera = this.camera();
    this.seen = camera;
    if (this.gl && this.loaded && !this.lost) this.gl.render(this.scene(camera, this.view), camera);
    this.drawOver(camera);
    this.placePins(camera);
    this.onMove(camera);
  }

  // What someone would see from a spot in the city, as a canvas.
  lookFrom(eye, bearing, look, width, height, fov) {
    if (!this.gl || !this.loaded) return null;
    const view = { eye, bearing, look, fov };
    const camera = this.camera(view, width, height);
    const picture = this.gl.snapshot(this.scene(camera, view), camera);
    this.draw();
    return picture;
  }

  // Movement -------------------------------------------------------------------------------------------------------

  flyTo(target, ms = 1400) {
    cancelAnimationFrame(this.flight);
    const from = { ...this.view };
    if (from.eye || target.eye) {
      this.view = { ...target };
      this.draw();
      return;
    }
    const to = { ...from, ...target };
    if (calm() || ms === 0) {
      this.view = to;
      this.draw();
      return;
    }
    const turn = turnBetween(from.bearing, to.bearing);
    const gap = Math.hypot(to.x - from.x, to.y - from.y);
    const rise = clamp(gap / Math.max(from.distance, to.distance), 0, 1.4) * 0.35;
    const start = performance.now();
    const step = (now) => {
      const t = clamp((now - start) / ms);
      const e = easeInOut(t);
      const distance = Math.exp(Math.log(from.distance) + (Math.log(to.distance) - Math.log(from.distance)) * e) * (1 + rise * Math.sin(Math.PI * e));
      this.view = {
        x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, distance,
        bearing: from.bearing + turn * e, pitch: from.pitch + (to.pitch - from.pitch) * e,
      };
      this.draw();
      if (t < 1) this.flight = requestAnimationFrame(step);
    };
    this.flight = requestAnimationFrame(step);
  }

  frameAll(points, options = {}) {
    if (!points.length) return;
    const pitch = options.pitch ?? 56;
    const fit = (bearing) => fitPoints(points, this.width, this.height, this.pad, { bearing, pitch, closest: options.closest ?? 900 });
    let view = fit(options.bearing ?? NORTH);
    if (options.bearing === undefined && view.distance > 6000) { // Turn a little, or lie the island on its side, when that shows them from much nearer.
      const cost = (v) => v.distance * (1 + Math.abs(turnBetween(NORTH, v.bearing)) / 260);
      for (const turn of [-15, -29, 15, 29, -90]) {
        const other = fit(NORTH + turn);
        if (cost(other) < cost(view)) view = other;
      }
    }
    this.flyTo(view, options.ms ?? 1400);
  }

  gestures() {
    const { stage } = this;
    const touches = new Map();
    let moved = 0;
    let last = null;
    const spot = (event) => {
      const box = stage.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    };
    const own = (event) => event.target === this.over || event.target === this.canvas;
    stage.addEventListener('pointerdown', (event) => {
      if (!own(event)) return;
      cancelAnimationFrame(this.flight);
      stage.setPointerCapture(event.pointerId);
      touches.set(event.pointerId, spot(event));
      moved = 0;
      last = null;
    });
    stage.addEventListener('pointermove', (event) => {
      if (!touches.has(event.pointerId)) {
        if (own(event) && event.pointerType !== 'touch') this.hoverAt(...spot(event));
        return;
      }
      const before = touches.get(event.pointerId);
      const now = spot(event);
      moved += Math.hypot(now[0] - before[0], now[1] - before[1]);
      touches.set(event.pointerId, now);
      if (moved < 4) return;
      stage.classList.add('moving');
      if (touches.size === 1) {
        if (event.buttons === 2 || event.ctrlKey || event.shiftKey || this.view.eye) {
          const slow = this.view.eye ? -0.12 : 0.3;
          this.turn((now[0] - before[0]) * slow, (now[1] - before[1]) * (this.view.eye ? 0.12 : -0.25));
        } else {
          this.drag(before, now);
        }
      } else if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        const pair = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, gap: Math.hypot(a[0] - b[0], a[1] - b[1]), angle: Math.atan2(b[1] - a[1], b[0] - a[0]) };
        if (last) {
          this.drag([last.x, last.y], [pair.x, pair.y]);
          this.zoom(last.gap / Math.max(20, pair.gap), pair.x, pair.y);
          this.turn((-(pair.angle - last.angle) * 180) / Math.PI, 0);
        }
        last = pair;
      }
    });
    const lift = (event) => {
      if (!touches.delete(event.pointerId)) return;
      last = null;
      stage.classList.remove('moving');
      if (moved < 5 && event.type === 'pointerup' && event.button === 0) this.clickAt(...spot(event));
    };
    stage.addEventListener('pointerup', lift);
    stage.addEventListener('pointercancel', lift);
    stage.addEventListener('pointerleave', () => this.hoverAt(-1, -1));
    stage.addEventListener('contextmenu', (event) => own(event) && event.preventDefault());
    stage.addEventListener('wheel', (event) => {
      if (!own(event)) return;
      event.preventDefault();
      cancelAnimationFrame(this.flight);
      if (this.view.eye) return;
      this.zoom(Math.exp(clamp(event.deltaY * (event.deltaMode ? 16 : 1), -120, 120) * (event.ctrlKey ? 0.012 : 0.0022)), ...spot(event));
    }, { passive: false });
    stage.addEventListener('dblclick', (event) => {
      if (own(event) && !this.view.eye) this.zoomBy(0.5, ...spot(event));
    });
  }

  drag(from, to) {
    const camera = this.camera();
    const reach = this.view.distance * 3;
    const a = groundAt(camera, from[0], from[1], reach);
    const b = groundAt(camera, to[0], to[1], reach);
    this.view = { ...this.view, x: clamp(this.view.x + a[0] - b[0], -9000, 9000), y: clamp(this.view.y + a[1] - b[1], -10_000, 16_500) };
    this.draw();
  }

  turn(bearing, pitch) {
    const { view } = this;
    this.view = view.eye
      ? { ...view, bearing: view.bearing + bearing, look: clamp((view.look || 0) + pitch, -60, 60) }
      : { ...view, bearing: view.bearing + bearing, pitch: clamp(view.pitch + pitch, 0, 78) };
    this.draw();
  }

  zoom(factor, sx = this.width / 2, sy = this.height / 2) {
    const reach = this.view.distance * 3;
    const before = groundAt(this.camera(), sx, sy, reach);
    this.view = { ...this.view, distance: clamp(this.view.distance * factor, 260, 32_000) };
    const after = groundAt(this.camera(), sx, sy, reach);
    this.view.x += before[0] - after[0];
    this.view.y += before[1] - after[1];
    this.draw();
  }

  turnBy(degrees) {
    if (!this.view.eye) this.flyTo({ ...this.view, bearing: this.view.bearing + degrees }, 700);
  }

  zoomBy(factor, sx, sy) {
    const target = { ...this.view };
    this.zoom(factor, sx, sy);
    const to = this.view;
    this.view = target;
    this.flyTo(to, 380);
  }

  // Homes ----------------------------------------------------------------------------------------------------------

  // dots: [{id, x, y, z, tone: 0..1, size}]; picks: buildings in gold [{building, x, y, strength, from, to}].
  setHomes({ dots = this.dots, picks = this.picks, pins = null, route = this.route }) {
    this.dots = dots;
    this.picks = picks;
    this.route = route;
    if (pins) {
      this.pinLayer.replaceChildren(...pins.map((pin) => pin.element));
      this.pins = pins;
    }
    this.draw();
  }

  nearestDot(sx, sy, reach = this.coarse ? 22 : 12) {
    let best = null;
    let bestDistance = reach;
    for (const dot of this.dots) {
      if (!dot.at) continue;
      const d = Math.hypot(dot.at.x - sx, dot.at.y - sy);
      if (d < bestDistance) {
        best = dot;
        bestDistance = d;
      }
    }
    return best;
  }

  hoverAt(sx, sy) {
    const dot = sx < 0 ? null : this.nearestDot(sx, sy);
    const id = dot ? dot.id : null;
    if (id === this.hovered) return;
    this.hovered = id;
    this.stage.classList.toggle('on-dot', Boolean(dot));
    this.onDot(id, dot && dot.at);
    this.draw();
  }

  clickAt(sx, sy) {
    const dot = this.nearestDot(sx, sy);
    if (dot) this.onOpen(dot.id);
    else if (this.onGround && !this.view.eye) this.onGround(...groundAt(this.camera(), sx, sy));
  }

  placePins(camera) {
    for (const pin of this.pins) {
      const at = this.view.eye ? null : project(camera, pin.x, pin.y, pin.z);
      const foot = at && project(camera, pin.x, pin.y, 0);
      pin.at = at;
      pin.element.style.visibility = at ? 'visible' : 'hidden';
      if (at) pin.element.style.transform = `translate(${at.x.toFixed(1)}px, ${(at.y - (pin.lift || 0)).toFixed(1)}px)`;
      if (at && foot) pin.element.style.setProperty('--stem', `${pin.lift || 0}px`);
    }
  }

  // Names, dots and the way there ----------------------------------------------------------------------------------

  drawOver(camera) {
    const { paint: c } = this;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.width, this.height);
    if (!this.gl && this.city) this.drawFlat(camera);
    if (this.view.eye) return;
    const dusk = this.sun().height < 2;
    if (this.tints) this.drawTints(camera);
    if (this.city) this.drawStreetNames(camera, dusk);
    this.drawAreas(camera, dusk);
    if (this.showStations) this.drawStations(camera);
    if (this.route) this.drawRoute(camera);
    this.drawDots(camera);
    this.drawPlaces(camera);
  }

  trace(camera, flat, close) {
    const { paint: c } = this;
    c.beginPath();
    let started = false;
    for (let i = 0; i < flat.length; i += 2) {
      const p = project(camera, flat[i], flat[i + 1]);
      if (!p) continue;
      if (started) c.lineTo(p.x, p.y);
      else c.moveTo(p.x, p.y);
      started = true;
    }
    if (close) c.closePath();
  }

  drawFlat(camera) {
    const { paint: c } = this;
    c.fillStyle = '#c6d8e8';
    c.fillRect(0, 0, this.width, this.height);
    for (const [rings, colour] of [[this.city.land, '#eef2f6'], [this.city.parks.map((p) => p.ring), '#d3e2d6']]) {
      c.fillStyle = colour;
      for (const ring of rings) {
        this.trace(camera, ring, true);
        c.fill();
      }
    }
    c.strokeStyle = '#ffffff';
    c.lineWidth = clamp(9000 / this.view.distance, 0.4, 8);
    for (const street of this.city.streets) {
      this.trace(camera, street.points, false);
      c.stroke();
    }
  }

  // Neighbourhoods coloured by tier, while the tiers are being set.
  drawTints(camera) {
    const { paint: c } = this;
    for (const { ring, colour } of this.tints) {
      this.trace(camera, ring, true);
      c.fillStyle = colour;
      c.fill();
      c.strokeStyle = 'rgba(16, 33, 58, .35)';
      c.lineWidth = 1;
      c.stroke();
    }
  }

  // What the numbered pins cover, so that names and labels keep clear of them.
  pinBoxes(camera) {
    return this.pins.map((pin) => {
      const p = project(camera, pin.x, pin.y, pin.z);
      return p && { x: p.x, y: p.y - (pin.lift || 0) * 0.8, w: 18, tall: 36 };
    }).filter(Boolean);
  }

  drawAreas(camera, dusk) {
    const { paint: c, view } = this;
    if (view.distance > 34_000) return;
    const strength = clamp((view.distance - 700) / 900);
    const size = clamp(13.5 - Math.log2(view.distance / 3000) * 1.2, 10, 13);
    c.font = `500 ${size}px "Jost", "Futura", system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.letterSpacing = '0.09em';
    // Names keep clear of the numbered pins.
    const taken = this.pinBoxes(camera);
    const levels = view.distance > 9000 ? 3 : 5;
    for (const area of this.areas) {
      if (area.level > levels) continue;
      const p = project(camera, area.x, area.y);
      if (!p || p.x < -80 || p.y < this.pad.top * 0.5 || p.x > this.width + 80 || p.y > this.height) continue;
      const words = area.name.toUpperCase();
      const w = c.measureText(words).width / 2 + 10;
      if (taken.some((t) => Math.abs(t.x - p.x) < t.w + w && Math.abs(t.y - p.y) < (t.tall || size * (view.distance > 15_000 ? 2.6 : 1.7)))) continue;
      taken.push({ x: p.x, y: p.y, w });
      const fade = strength * clamp(1.25 - (p.depth - view.distance) / (view.distance * 1.3));
      if (fade < 0.05) continue;
      c.globalAlpha = fade;
      c.strokeStyle = dusk ? 'rgba(24, 38, 66, .65)' : 'rgba(244, 248, 252, .82)';
      c.lineWidth = 3.5;
      c.lineJoin = 'round';
      c.strokeText(words, p.x, p.y);
      c.fillStyle = dusk ? '#eaf1fb' : '#4b6083';
      c.fillText(words, p.x, p.y);
    }
    c.globalAlpha = 1;
    c.letterSpacing = '0px';
  }

  drawStreetNames(camera, dusk) {
    const { paint: c, view } = this;
    if (view.distance > 2300) return;
    c.font = '500 11.5px "Atkinson", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const reach = view.distance * 1.1;
    const best = new Map();
    for (const { name, points } of this.city.streets) {
      if (!name || RAMP.test(name)) continue;
      for (let i = 0; i + 3 < points.length; i += 2) {
        const mx = (points[i] + points[i + 2]) / 2;
        const my = (points[i + 1] + points[i + 3]) / 2;
        // Long pieces run across the whole view: name them where they pass closest to its centre.
        const dx = points[i + 2] - points[i];
        const dy = points[i + 3] - points[i + 1];
        const len = Math.hypot(dx, dy) || 1;
        const along = clamp(((view.x - points[i]) * dx + (view.y - points[i + 1]) * dy) / (len * len), 0.1, 0.9);
        const x = len > 260 ? points[i] + dx * along : mx;
        const y = len > 260 ? points[i + 1] + dy * along : my;
        const away = Math.hypot(x - view.x, y - view.y);
        if (away > reach || (best.has(name) && best.get(name).away < away)) continue;
        best.set(name, { x, y, dx: dx / len, dy: dy / len, away });
      }
    }
    const taken = this.pinBoxes(camera);
    c.lineJoin = 'round';
    for (const [name, at] of [...best].sort((a, b) => a[1].away - b[1].away)) {
      const p = project(camera, at.x, at.y);
      const q = project(camera, at.x + at.dx * 20, at.y + at.dy * 20);
      if (!p || !q || p.x < 0 || p.y < 0 || p.x > this.width || p.y > this.height) continue;
      if (taken.some((t) => Math.hypot(t.x - p.x, t.y - p.y) < 58)) continue;
      taken.push(p);
      let angle = Math.atan2(q.y - p.y, q.x - p.x);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      c.save();
      c.translate(p.x, p.y);
      c.rotate(angle);
      c.strokeStyle = dusk ? 'rgba(24, 38, 66, .7)' : 'rgba(246, 250, 253, .9)';
      c.lineWidth = 3.5;
      c.strokeText(name, 0, 0);
      c.fillStyle = dusk ? '#eaf1fb' : '#3d5272';
      c.fillText(name, 0, 0);
      c.restore();
    }
  }

  drawPlaces(camera) {
    const { paint: c } = this;
    const pins = this.pinBoxes(camera);
    c.font = '600 13px "Atkinson", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const place of this.places) {
      const p = project(camera, place.x, place.y);
      if (!p || p.x < 0 || p.y < 0 || p.x > this.width || p.y > this.height) continue;
      const w = c.measureText(place.label).width / 2 + 8;
      const side = pins.some((t) => Math.abs(t.x - p.x) < t.w + w && Math.abs(t.y - (p.y - 20)) < 30) ? 1 : -1; // Below when a pin is in the way.
      c.fillStyle = '#10213a';
      c.beginPath();
      c.roundRect(p.x - w, p.y + side * 20.5 - 10.5, w * 2, 21, 4);
      c.moveTo(p.x - 5, p.y + side * 10);
      c.lineTo(p.x, p.y + side * 3);
      c.lineTo(p.x + 5, p.y + side * 10);
      c.fill();
      c.fillStyle = '#ffffff';
      c.fillText(place.label, p.x, p.y + side * 20.5);
    }
  }

  drawStations(camera) {
    const { paint: c, view } = this;
    const r = clamp(5600 / view.distance, 1.6, 5);
    for (const s of this.stations) {
      s.at = null;
      const p = project(camera, s.x, s.y);
      if (!p || p.x < 0 || p.y < 0 || p.x > this.width || p.y > this.height || p.depth > view.distance * 2.2) continue;
      s.at = p;
      c.beginPath();
      c.arc(p.x, p.y, r, 0, 7);
      c.fillStyle = '#ffffff';
      c.fill();
      c.strokeStyle = '#10213a';
      c.lineWidth = r * 0.45;
      c.stroke();
    }
    if (view.distance > 4200) return;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const s of this.stations) {
      if (!s.at) continue;
      const w = 14;
      const left = s.at.x - ((s.lines.length - 1) * w) / 2;
      s.lines.forEach((line, i) => {
        c.beginPath();
        c.arc(left + i * w, s.at.y - 15, 6.6, 0, 7);
        c.fillStyle = s.colours[i];
        c.fill();
        c.fillStyle = s.inks[i];
        c.font = `700 ${line.length > 1 ? 6 : 9}px "Helvetica Neue", Arial, sans-serif`;
        c.fillText(line, left + i * w, s.at.y - 14.5);
      });
    }
  }

  // route: [{colour, points: [[x, y], ...], walk}]
  drawRoute(camera) {
    const { paint: c } = this;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const under of [true, false]) {
      for (const leg of this.route) {
        this.trace(camera, leg.points.flat(), false);
        c.setLineDash(leg.walk ? [0.1, 8] : []);
        c.strokeStyle = under ? 'rgba(255, 255, 255, .92)' : leg.colour;
        c.lineWidth = (leg.walk ? 4 : 5) + (under ? 4 : 0);
        c.stroke();
      }
    }
    c.setLineDash([]);
    for (const leg of this.route) {
      if (leg.walk) continue;
      for (const end of [leg.points[0], leg.points[leg.points.length - 1]]) {
        const p = project(camera, end[0], end[1]);
        if (!p) continue;
        c.beginPath();
        c.arc(p.x, p.y, 5.5, 0, 7);
        c.fillStyle = '#fff';
        c.fill();
        c.strokeStyle = '#10213a';
        c.lineWidth = 2;
        c.stroke();
      }
    }
  }

  drawDots(camera) {
    const { paint: c } = this;
    const lit = [];
    for (const dot of this.dots) {
      dot.at = null;
      const p = project(camera, dot.x, dot.y, dot.z);
      if (!p || p.x < -10 || p.y < -10 || p.x > this.width + 10 || p.y > this.height + 10) continue;
      dot.at = p;
      if (dot.id === this.hovered || dot.strong) {
        lit.push(dot);
        continue;
      }
      c.globalAlpha = dot.fade ?? 1;
      c.beginPath();
      c.arc(p.x, p.y, dot.size, 0, 7);
      c.fillStyle = dot.colour;
      c.fill();
      c.strokeStyle = 'rgba(255, 255, 255, .95)';
      c.lineWidth = 1.5;
      c.stroke();
    }
    c.globalAlpha = 1;
    for (const dot of lit) {
      c.beginPath();
      c.arc(dot.at.x, dot.at.y, dot.size + 4, 0, 7);
      c.fillStyle = dot.colour;
      c.fill();
      c.strokeStyle = '#10213a';
      c.lineWidth = 2;
      c.stroke();
    }
  }
}
