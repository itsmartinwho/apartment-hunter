// Draws the city as an architect's white model in real sunlight: every building, with the shadows it casts.
// Plain WebGL2, no library. city-view.js moves the camera and puts the labels on top.

import { basis, cross, dot, multiply, ortho, RAD, unitVector } from './camera.js';
import { cityMeshUnit } from './geo.js';

const MAX_GLOWS = 8;

const SHARED = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
`;

// Every surface is lit the same way, so walls, roofs, ground and parks belong to one model.
const LIGHTING = `
uniform vec3 uEye;
uniform vec3 uSun;          // Towards the sun.
uniform vec3 uSunColor;
uniform vec3 uSkyColor;     // Light that reaches the shade.
uniform vec3 uHaze;
uniform vec2 uHazeRange;
#ifdef PLAIN_DEPTH           // Some phones cannot compare with a stored depth, so the shader does it.
uniform highp sampler2D uShadow;
float reached(vec3 at) { return step(at.z, texture(uShadow, at.xy).r); }
#else
uniform highp sampler2DShadow uShadow;
float reached(vec3 at) { return texture(uShadow, at); }
#endif
uniform mat4 uShadowMatrix;
uniform float uShadowTexel; // Metres.
uniform float uShadowSize;
uniform sampler2D uHeights;
uniform vec4 uHeightsBox;
uniform vec4 uGlow[${MAX_GLOWS}];
uniform int uGlows;
uniform vec3 uGold;

float sunlight(vec3 p, vec3 n) {
  if (uSun.z <= 0.0) return 0.0;
  float facing = dot(n, uSun);
  if (facing <= 0.0) return 0.0;
  vec3 q = p + n * uShadowTexel * (1.0 + 1.6 * (1.0 - facing)) + uSun * uShadowTexel * 0.6;
  vec4 s = uShadowMatrix * vec4(q, 1.0);
  vec3 c = s.xyz * 0.5 + 0.5;
  if (c.x <= 0.0 || c.y <= 0.0 || c.x >= 1.0 || c.y >= 1.0) return 1.0;
  float texel = 1.0 / uShadowSize;
  float lit = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++)
    lit += reached(vec3(c.xy + vec2(float(i), float(j)) * texel * 1.1, c.z));
  return lit / 9.0;
}

float around(vec2 at, float level) {
  vec2 uv = (at - uHeightsBox.xy) / uHeightsBox.zw;
  float s = exp2(level) / float(textureSize(uHeights, 0).x) * 0.5;
  return (textureLod(uHeights, uv + vec2(s, s * 0.4), level).r + textureLod(uHeights, uv + vec2(-s, s * 0.4), level).r
    + textureLod(uHeights, uv + vec2(0.0, -s * 0.4), level).r) * 100.0;
}

// How much sky a point sees, guessed from the roofs near it.
float openness(vec3 p) {
  float near = max(0.0, around(p.xy, 1.6) - p.z);
  float wide = max(0.0, around(p.xy, 3.4) - p.z);
  return 1.0 / (1.0 + near * 0.022 + wide * 0.020);
}

vec3 shade(vec3 paint, vec3 p, vec3 n, float glowShare) {
  float facing = max(dot(n, uSun), 0.0);
  float direct = sunlight(p, n) * pow(facing, 0.46);
  float open = openness(p);
  float skyward = 0.90 + 0.10 * n.z;
  vec3 light = uSkyColor * mix(0.66, 1.0, open) * skyward + uSunColor * direct;
  for (int i = 0; i < uGlows; i++) {
    vec3 d = p - vec3(uGlow[i].xy, 0.0);
    float r = uGlow[i].w;
    float glow = min(1.0, uGlow[i].z * exp(-dot(d.xy, d.xy) / (r * r)) * glowShare * 1.3);
    light = mix(light, light * vec3(1.08, 0.80, 0.36) + vec3(0.10, 0.05, 0.0), glow); // Amber, never lemon.
  }
  return paint * light;
}

vec3 haze(vec3 color, vec3 p) {
  float d = length(p - uEye);
  float f = smoothstep(uHazeRange.x, uHazeRange.y, d);
  return mix(color, uHaze, f * f);
}

vec3 film(vec3 c) { // Soft shoulder, so sunlit white keeps its shape.
  c = max(c, 0.0);
  return c - 0.045 * c * c * c * c;
}
`;

const WALL_VERTEX = `${SHARED}
layout(location = 0) in vec4 aEnds;
layout(location = 1) in vec2 aSpan;
uniform mat4 uMatrix;
out vec3 vPoint;
out vec2 vOnWall;
flat out vec3 vNormal;
flat out float vHeight;
flat out float vLength;
void main() {
  vec4 ends = aEnds * ${cityMeshUnit.unit.toFixed(1)} - ${cityMeshUnit.shift.toFixed(1)};
  bool second = gl_VertexID == 1 || gl_VertexID == 2 || gl_VertexID == 4;
  bool high = gl_VertexID == 2 || gl_VertexID == 4 || gl_VertexID == 5;
  vec2 along = ends.zw - ends.xy;
  float size = max(length(along), 0.01);
  vec2 xy = second ? ends.zw : ends.xy;
  float z = (high ? aSpan.y : aSpan.x) * 0.1;
  vPoint = vec3(xy, z);
  vOnWall = vec2(second ? size : 0.0, z);
  vNormal = vec3(along.y, -along.x, 0.0) / size;
  vHeight = aSpan.y * 0.1;
  vLength = size;
  gl_Position = uMatrix * vec4(vPoint, 1.0);
}`;

const ROOF_VERTEX = `${SHARED}
layout(location = 0) in vec2 aPoint;
layout(location = 1) in float aTop;
uniform mat4 uMatrix;
out vec3 vPoint;
flat out float vHeight;
void main() {
  vPoint = vec3(aPoint * ${cityMeshUnit.unit.toFixed(1)} - ${cityMeshUnit.shift.toFixed(1)}, aTop * 0.1);
  vHeight = vPoint.z;
  gl_Position = uMatrix * vec4(vPoint, 1.0);
}`;

const PAINT = `
uniform vec4 uPick;   // Gold share, floor from, floor to, x-ray.
uniform float uGlass; // Windows show only near the eye.
vec3 white(float height) {
  float tint = fract(sin(height * 91.7) * 437.5);
  return mix(vec3(0.945, 0.952, 0.965), vec3(1.0, 0.998, 0.992), tint);
}
`;

const WALL_FRAGMENT = `${SHARED}${LIGHTING}${PAINT}
in vec3 vPoint;
in vec2 vOnWall;
flat in vec3 vNormal;
flat in float vHeight;
flat in float vLength;
out vec4 oColor;
void main() {
  if (uPick.w > 0.0) { oColor = vec4(uGold, uPick.w); return; }
  vec3 paint = white(vHeight);
  float gold = uPick.x;
  if (gold > 0.0) {
    float floorBand = uPick.z > uPick.y ? smoothstep(uPick.y - 0.4, uPick.y, vPoint.z) * (1.0 - smoothstep(uPick.z, uPick.z + 0.4, vPoint.z)) : 0.0;
    paint = mix(paint, uGold, gold * mix(0.72, 1.0, floorBand));
  }
  float storeys = max(1.0, floor(vHeight / 3.4 + 0.5));
  float storey = vHeight / storeys;
  float bays = max(1.0, floor(vLength / 3.1));
  vec2 cell = vec2(vOnWall.x / (vLength / bays), vPoint.z / storey);
  vec2 blur = fwidth(cell);
  float seen = uGlass * (1.0 - smoothstep(0.12, 0.42, max(blur.x, blur.y))) * step(2.4, vLength);
  if (seen > 0.0) {
    vec2 f = abs(fract(cell) - vec2(0.5, 0.52));
    vec2 pane = 1.0 - smoothstep(vec2(0.24, 0.29) - blur * 0.5, vec2(0.24, 0.29) + blur * 0.5, f);
    float window = pane.x * pane.y * seen;
    float lift = fract(sin(dot(floor(cell), vec2(12.9, 78.2)) + vHeight) * 43758.5);
    paint = mix(paint, paint * mix(vec3(0.56, 0.66, 0.78), vec3(0.70, 0.78, 0.87), lift), window);
  }
  vec3 color = shade(paint, vPoint, vNormal, 0.9);
  if (gold > 0.0) color = mix(color, uGold * (0.62 + 0.38 * color), gold * 0.55);
  oColor = vec4(film(haze(color, vPoint)), 1.0);
}`;

const ROOF_FRAGMENT = `${SHARED}${LIGHTING}${PAINT}
in vec3 vPoint;
flat in float vHeight;
out vec4 oColor;
void main() {
  if (uPick.w > 0.0) { oColor = vec4(uGold, uPick.w); return; }
  vec3 paint = white(vHeight);
  if (uPick.x > 0.0) paint = mix(paint, uGold, uPick.x * 0.8);
  vec3 color = shade(paint, vPoint, vec3(0.0, 0.0, 1.0), 0.5);
  if (uPick.x > 0.0) color = mix(color, uGold * (0.7 + 0.3 * color), uPick.x * 0.5);
  oColor = vec4(film(haze(color, vPoint)), 1.0);
}`;

const FLAT_VERTEX = `${SHARED}
layout(location = 0) in vec2 aPoint;
uniform mat4 uMatrix;
out vec3 vPoint;
void main() {
  vPoint = vec3(aPoint * ${cityMeshUnit.unit.toFixed(1)} - ${cityMeshUnit.shift.toFixed(1)}, 0.0);
  gl_Position = uMatrix * vec4(vPoint, 1.0);
}`;

const STREET_VERTEX = `${SHARED}
layout(location = 0) in vec4 aEnds;
uniform mat4 uMatrix;
uniform float uWidth;
out vec3 vPoint;
void main() {
  vec4 ends = aEnds * ${cityMeshUnit.unit.toFixed(1)} - ${cityMeshUnit.shift.toFixed(1)};
  vec2 along = normalize(ends.zw - ends.xy + vec2(0.001, 0.0));
  vec2 side = vec2(-along.y, along.x);
  bool second = gl_VertexID == 1 || gl_VertexID == 2 || gl_VertexID == 4;
  bool left = gl_VertexID == 2 || gl_VertexID == 4 || gl_VertexID == 5;
  vec2 xy = (second ? ends.zw + along * uWidth * 0.5 : ends.xy - along * uWidth * 0.5) + side * (left ? 0.5 : -0.5) * uWidth;
  vPoint = vec3(xy, 0.0);
  gl_Position = uMatrix * vec4(vPoint, 1.0);
}`;

const WATER_VERTEX = `${SHARED}
uniform mat4 uMatrix;
uniform vec4 uBox;
out vec3 vPoint;
void main() {
  vec2 corner = vec2(gl_VertexID == 1 || gl_VertexID == 2 || gl_VertexID == 4, gl_VertexID == 2 || gl_VertexID == 4 || gl_VertexID == 5);
  vPoint = vec3(uBox.xy + uBox.zw * corner, 0.0);
  gl_Position = uMatrix * vec4(vPoint, 1.0);
}`;

const FLAT_FRAGMENT = `${SHARED}${LIGHTING}
uniform vec3 uPaint;
uniform float uWater;
in vec3 vPoint;
out vec4 oColor;
void main() {
  vec3 paint = uPaint;
  vec3 color = shade(paint, vPoint, vec3(0.0, 0.0, 1.0), 1.0 - uWater * 0.6);
  if (uWater > 0.0) {
    vec3 ray = normalize(vPoint - uEye);
    vec3 mirror = reflect(ray, vec3(0.0, 0.0, 1.0));
    float glint = pow(max(dot(mirror, uSun), 0.0), 60.0) * step(0.0, uSun.z);
    float rim = pow(1.0 - max(-ray.z, 0.0), 3.0);
    color = mix(color, uHaze, rim * 0.55) + uSunColor * glint * 0.55;
  }
  oColor = vec4(film(haze(color, vPoint)), 1.0);
}`;

const SKY_VERTEX = `${SHARED}
out vec2 vAt;
void main() {
  vAt = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(vAt, 0.0, 1.0);
}`;

const SKY_FRAGMENT = `${SHARED}
uniform vec3 uForward;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uSun;
uniform vec3 uSunColor;
uniform vec3 uHaze;
uniform vec3 uZenith;
in vec2 vAt;
out vec4 oColor;
void main() {
  vec3 ray = normalize(uForward + uRight * vAt.x + uUp * vAt.y);
  vec3 color = mix(uHaze, uZenith, smoothstep(0.0, 0.62, ray.z));
  float toSun = max(dot(ray, uSun), 0.0);
  color += uSunColor * (pow(toSun, 9.0) * 0.16 + pow(toSun, 90.0) * 0.30 + smoothstep(0.9994, 0.9997, toSun) * 1.2) * smoothstep(-0.10, 0.02, uSun.z);
  oColor = vec4(min(color, 1.0), 1.0);
}`;

const DEPTH_FRAGMENT = `${SHARED}
in vec3 vPoint;
void main() {}`;

const HEIGHT_FRAGMENT = `${SHARED}
in vec3 vPoint;
out vec4 oColor;
void main() { oColor = vec4(vPoint.z / 300.0, 0.0, 0.0, 1.0); }`;

const COMPARE_VERTEX = `${SHARED}
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }`;
const COMPARE_FRAGMENT = `${SHARED}
uniform highp sampler2DShadow uShadow;
out vec4 oColor;
void main() { oColor = vec4(texture(uShadow, vec3(0.5, 0.5, 0.5))); }`;

export class CityGL {
  constructor(canvas, { shadowSize = 4096, ratio = 1 } = {}) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL2');
    this.gl = gl;
    this.canvas = canvas;
    this.ratio = ratio;
    this.shadowSize = Math.min(shadowSize, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    this.shadow = this.shadowTarget();
    this.plainDepth = !this.comparesDepth();
    this.programs = {
      wall: this.program(WALL_VERTEX, WALL_FRAGMENT), roof: this.program(ROOF_VERTEX, ROOF_FRAGMENT),
      flat: this.program(FLAT_VERTEX, FLAT_FRAGMENT), street: this.program(STREET_VERTEX, FLAT_FRAGMENT),
      water: this.program(WATER_VERTEX, FLAT_FRAGMENT), sky: this.program(SKY_VERTEX, SKY_FRAGMENT),
      wallDepth: this.program(WALL_VERTEX, DEPTH_FRAGMENT), roofDepth: this.program(ROOF_VERTEX, DEPTH_FRAGMENT),
      roofHeight: this.program(ROOF_VERTEX, HEIGHT_FRAGMENT),
    };
    this.shadowRegion = null;
    this.mesh = null;
  }

  program(vertex, fragment) {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, this.plainDepth ? source.replace(SHARED, `${SHARED}#define PLAIN_DEPTH\n`) : source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getShaderInfoLog(shader));
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
    const at = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i += 1) {
      const name = gl.getActiveUniform(program, i).name.replace(/\[0\]$/, '');
      at[name] = gl.getUniformLocation(program, name);
    }
    return { program, at };
  }

  // Asks whether a point halfway is nearer than an empty depth picture. If the answer is no, the pictures are made plain.
  comparesDepth() {
    const { gl, shadow } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.frame);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, 1, 1);
    gl.disable(gl.DEPTH_TEST);
    const { program, at } = this.program(COMPARE_VERTEX, COMPARE_FRAGMENT);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
    gl.uniform1i(at.uShadow, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    gl.deleteProgram(program);
    if (pixel[0] > 128 || gl.isContextLost()) return true;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return false;
  }

  shadowTarget() {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, frame, matrix: new Float32Array(16), texel: 1 };
  }

  buffer(data, target = this.gl.ARRAY_BUFFER) {
    const { gl } = this;
    const buffer = gl.createBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return buffer;
  }

  load(mesh) {
    const { gl } = this;
    this.mesh = mesh;
    this.wallBuffer = this.buffer(mesh.walls);
    this.roofBuffer = this.buffer(mesh.roofs);
    this.streetBuffer = this.buffer(mesh.streets);
    this.streetCount = mesh.streets.length / 4;
    this.roofs = gl.createVertexArray();
    gl.bindVertexArray(this.roofs);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.roofBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, false, 8, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.UNSIGNED_SHORT, false, 8, 4);
    this.roofIndex = this.buffer(mesh.index, gl.ELEMENT_ARRAY_BUFFER);
    this.wallsAt = gl.createVertexArray();
    gl.bindVertexArray(this.wallsAt);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribDivisor(1, 1);
    for (const name of ['land', 'parks']) {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      this.buffer(mesh[name].points);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, false, 4, 0);
      this.buffer(mesh[name].index, gl.ELEMENT_ARRAY_BUFFER);
      this[name] = { array, count: mesh[name].index.length };
    }
    this.streets = gl.createVertexArray();
    gl.bindVertexArray(this.streets);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.streetBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.UNSIGNED_SHORT, false, 8, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null);
    this.empty = gl.createVertexArray();
    this.drawHeights();
    this.shadowRegion = null;
  }

  // The roofs seen from straight above, blurred: tells every surface how closed in it is.
  drawHeights() {
    const { gl, mesh } = this;
    const box = mesh.chunks.reduce((b, c) => [Math.min(b[0], c.minX), Math.min(b[1], c.minY), Math.max(b[2], c.maxX), Math.max(b[3], c.maxY)],
      [Infinity, Infinity, -Infinity, -Infinity]);
    const width = 1536;
    const height = 3840;
    const halfX = (box[2] - box[0]) / 2 + 100;
    const halfY = (box[3] - box[1]) / 2 + 100;
    const centre = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2, 0];
    this.heightsBox = [centre[0] - halfX, centre[1] - halfY, halfX * 2, halfY * 2];
    this.heights = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.heights);
    const levels = Math.floor(Math.log2(height)) + 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.R8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.heights, 0);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    const matrix = multiply(ortho(halfX, halfY, 0, 1200), basis([1, 0, 0], [0, 1, 0], [0, 0, 1], [centre[0], centre[1], 900]));
    const { program, at } = this.programs.roofHeight;
    gl.useProgram(program);
    gl.uniformMatrix4fv(at.uMatrix, false, matrix);
    gl.bindVertexArray(this.roofs);
    gl.drawElements(gl.TRIANGLES, mesh.index.length, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, this.heights);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.deleteFramebuffer(frame);
    gl.deleteRenderbuffer(depth);
  }

  walls(first) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.wallBuffer);
    gl.vertexAttribPointer(0, 4, gl.UNSIGNED_SHORT, false, 12, first * 12);
    gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, false, 12, first * 12 + 8);
  }

  drawChunks(chunks, wall, roof) {
    const { gl } = this;
    gl.useProgram(wall.program);
    gl.bindVertexArray(this.wallsAt);
    for (const chunk of chunks) {
      this.walls(chunk.wall);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, chunk.walls);
    }
    gl.useProgram(roof.program);
    gl.bindVertexArray(this.roofs);
    for (const chunk of chunks) gl.drawElements(gl.TRIANGLES, chunk.indices, gl.UNSIGNED_INT, chunk.index * 4);
  }

  drawBuilding(b, wall, roof) {
    const { gl, mesh } = this;
    gl.useProgram(wall.program);
    gl.bindVertexArray(this.wallsAt);
    this.walls(mesh.wallFrom[b]);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, mesh.wallFrom[b + 1] - mesh.wallFrom[b]);
    gl.useProgram(roof.program);
    gl.bindVertexArray(this.roofs);
    gl.drawElements(gl.TRIANGLES, mesh.roofFrom[b + 1] - mesh.roofFrom[b], gl.UNSIGNED_INT, mesh.roofFrom[b] * 4);
  }

  // Chunks inside the camera's view, tested against the four side planes.
  visible(matrix) {
    const planes = [];
    for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
      planes.push([0, 1, 2, 3].map((c) => matrix[c * 4 + 3] + sign * matrix[c * 4 + axis]));
    }
    planes.push([0, 1, 2, 3].map((c) => matrix[c * 4 + 3]));
    return this.mesh.chunks.filter((c) => planes.every((p) => p[0] * (p[0] > 0 ? c.maxX : c.minX)
      + p[1] * (p[1] > 0 ? c.maxY : c.minY) + p[2] * (p[2] > 0 ? c.top : 0) + p[3] > 0));
  }

  // `ground` holds the corners of the city that can be seen. Redrawn only when the sun or the view moves enough.
  drawShadows(sun, ground) {
    const { gl } = this;
    const right = unitVector(cross([0, 0, 1], sun));
    const up = cross(sun, right);
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of ground) {
      for (const z of [0, 260]) {
        const u = dot([x, y, z], right);
        const v = dot([x, y, z], up);
        x0 = Math.min(x0, u); x1 = Math.max(x1, u);
        y0 = Math.min(y0, v); y1 = Math.max(y1, v);
      }
    }
    const old = this.shadowRegion;
    const key = sun.map((v) => v.toFixed(4)).join();
    if (old && old.key === key && x0 >= old.x0 && x1 <= old.x1 && y0 >= old.y0 && y1 <= old.y1
      && (x1 - x0) > 0.45 * (old.x1 - old.x0) && (y1 - y0) > 0.3 * (old.y1 - old.y0)) return;
    const mx = (x1 - x0) * 0.12;
    const my = (y1 - y0) * 0.12;
    const region = { key, x0: x0 - mx, x1: x1 + mx, y0: y0 - my, y1: y1 + my };
    this.shadowRegion = region;
    const halfX = (region.x1 - region.x0) / 2;
    const halfY = (region.y1 - region.y0) / 2;
    const cu = (region.x0 + region.x1) / 2;
    const cv = (region.y0 + region.y1) / 2;
    const far = 60_000;
    const origin = [0, 1, 2].map((i) => right[i] * cu + up[i] * cv + sun[i] * far * 0.5);
    this.shadow.matrix = multiply(ortho(halfX, halfY, 0, far), basis(right, up, sun, origin));
    this.shadow.texel = (2 * Math.max(halfX, halfY)) / this.shadowSize;
    const casters = this.mesh.chunks.filter((c) => {
      let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = 0; i < 8; i += 1) {
        const p = [i & 1 ? c.maxX : c.minX, i & 2 ? c.maxY : c.minY, i & 4 ? c.top : 0];
        const u = dot(p, right);
        const v = dot(p, up);
        a0 = Math.min(a0, u); a1 = Math.max(a1, u);
        b0 = Math.min(b0, v); b1 = Math.max(b1, v);
      }
      return a1 > region.x0 && a0 < region.x1 && b1 > region.y0 && b0 < region.y1;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.frame);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    for (const name of ['wallDepth', 'roofDepth']) {
      gl.useProgram(this.programs[name].program);
      gl.uniformMatrix4fv(this.programs[name].at.uMatrix, false, this.shadow.matrix);
    }
    this.drawChunks(casters, this.programs.wallDepth, this.programs.roofDepth);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  light({ program, at }, scene, camera) {
    const { gl } = this;
    gl.useProgram(program);
    gl.uniformMatrix4fv(at.uMatrix, false, camera.matrix);
    gl.uniform3fv(at.uEye, camera.eye);
    gl.uniform3fv(at.uSun, scene.sun);
    gl.uniform3fv(at.uSunColor, scene.sunColor);
    gl.uniform3fv(at.uSkyColor, scene.skyColor);
    gl.uniform3fv(at.uHaze, scene.haze);
    gl.uniform2fv(at.uHazeRange, scene.hazeRange);
    gl.uniform3fv(at.uGold, scene.gold);
    gl.uniform1i(at.uShadow, 0);
    gl.uniform1i(at.uHeights, 1);
    gl.uniform4fv(at.uHeightsBox, this.heightsBox);
    gl.uniformMatrix4fv(at.uShadowMatrix, false, this.shadow.matrix);
    gl.uniform1f(at.uShadowTexel, this.shadow.texel);
    gl.uniform1f(at.uShadowSize, this.shadowSize);
    const glows = scene.glows.slice(0, MAX_GLOWS);
    gl.uniform1i(at.uGlows, glows.length);
    if (glows.length && at.uGlow) gl.uniform4fv(at.uGlow, glows.flat());
  }

  // Draws one picture. `target` null is the page's canvas; otherwise a frame buffer of the camera's size.
  render(scene, camera, target = null) {
    const { gl } = this;
    const scale = target ? 1 : this.ratio;
    if (scene.sun[2] > 0) this.drawShadows(scene.sun, scene.ground);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, Math.round(camera.width * scale), Math.round(camera.height * scale));
    gl.clearColor(...scene.haze, 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.mesh) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.heights);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadow.texture);

    // Flat things first, each painted over the last: sky, water, land, parks, streets.
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.empty);
    const sky = this.programs.sky;
    gl.useProgram(sky.program);
    const t = Math.tan((camera.fov * RAD) / 2);
    const aspect = camera.width / camera.height;
    gl.uniform3fv(sky.at.uForward, camera.forward.map((v, i) => v - camera.right[i] * camera.shiftX * t * aspect - camera.up[i] * camera.shiftY * t));
    gl.uniform3fv(sky.at.uRight, camera.right.map((v) => v * t * aspect));
    gl.uniform3fv(sky.at.uUp, camera.up.map((v) => v * t));
    gl.uniform3fv(sky.at.uSun, scene.sun);
    gl.uniform3fv(sky.at.uSunColor, scene.sunColor);
    gl.uniform3fv(sky.at.uHaze, scene.haze);
    gl.uniform3fv(sky.at.uZenith, scene.zenith);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const { water, flat, street, wall, roof } = this.programs;
    this.light(water, scene, camera);
    gl.uniform4f(water.at.uBox, -45_000, -45_000, 90_000, 90_000);
    gl.uniform3fv(water.at.uPaint, scene.water);
    gl.uniform1f(water.at.uWater, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    this.light(flat, scene, camera);
    gl.uniform1f(flat.at.uWater, 0);
    for (const [part, paint] of [[this.land, scene.land], [this.parks, scene.park]]) {
      gl.uniform3fv(flat.at.uPaint, paint);
      gl.bindVertexArray(part.array);
      gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
    }
    this.light(street, scene, camera);
    gl.uniform1f(street.at.uWater, 0);
    gl.uniform1f(street.at.uWidth, 9);
    gl.uniform3fv(street.at.uPaint, scene.street);
    gl.bindVertexArray(this.streets);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.streetCount);

    // Buildings.
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);
    for (const shader of [wall, roof]) {
      this.light(shader, scene, camera);
      gl.uniform4f(shader.at.uPick, 0, 0, 0, 0);
    }
    gl.useProgram(wall.program);
    gl.uniform1f(wall.at.uGlass, scene.glass);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    const chunks = this.visible(camera.matrix).sort((a, b) => this.away(a, camera) - this.away(b, camera));
    this.drawChunks(chunks, wall, roof);

    // Chosen homes: a faint gold shape through whatever stands in front, then the building itself in gold.
    if (scene.picks.length) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.depthFunc(gl.GREATER);
      for (const pick of scene.picks) this.pick(pick, [0, 0, 0, 0.16 + 0.12 * pick.strength], wall, roof);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1, -1);
      for (const pick of scene.picks) this.pick(pick, [pick.strength, pick.from || 0, pick.to || 0, 0], wall, roof);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(null);
  }

  pick(pick, values, wall, roof) {
    const { gl } = this;
    for (const shader of [wall, roof]) {
      gl.useProgram(shader.program);
      gl.uniform4f(shader.at.uPick, ...values);
    }
    this.drawBuilding(pick.building, wall, roof);
  }

  away(chunk, camera) {
    return Math.hypot((chunk.minX + chunk.maxX) / 2 - camera.eye[0], (chunk.minY + chunk.maxY) / 2 - camera.eye[1]);
  }

  // A small picture taken from somewhere else in the city, such as a home's window. Returns a canvas.
  snapshot(scene, camera) {
    const { gl } = this;
    const { width, height } = camera;
    const frame = gl.createFramebuffer();
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    const buffers = [[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]].map(([slot, format]) => {
      const buffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, buffer);
      return buffer;
    });
    this.render(scene, camera, frame);
    const plain = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, plain);
    const color = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, plain);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, plain);
    const pixels = new Uint8ClampedArray(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    [frame, plain].forEach((f) => gl.deleteFramebuffer(f));
    [...buffers, color].forEach((b) => gl.deleteRenderbuffer(b));
    this.shadowRegion = null;
    const image = new ImageData(width, height);
    for (let row = 0; row < height; row += 1) {
      image.data.set(pixels.subarray((height - 1 - row) * width * 4, (height - row) * width * 4), row * width * 4);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(image, 0, 0);
    return canvas;
  }
}
