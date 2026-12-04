// The sky: a watercolour wash laid on a dome round the camera, and a few
// clouds drawn in pencil on cards set into it. Both ignore the camera's
// position, so the sky stays at infinity, and neither writes depth, so the
// ink pass still sees empty sky behind the hills.

import * as THREE from 'three';
import { makeNoise } from '../util/noise.js';
import { NOISE_GLSL, pencil } from './sketch.js';

const CELL_W = 512;
const CELL_H = 256;
const COLS = 4;
const ROWS = 3;

/** A cumulus: a flat-ish base and a row of puffs, drawn in a 512x256 cell. */
function drawCumulus(ctx, random, ox, oy) {
  const base = oy + CELL_H * (0.72 + random() * 0.08);
  const left = ox + 40 + random() * 40;
  const right = ox + CELL_W - 40 - random() * 40;
  const span = right - left;
  const puffs = 4 + Math.floor(random() * 3);
  // Puffs over the top, tallest in the middle. Only their upper envelope
  // is drawn, so the outline is one scalloped line.
  const circles = [];
  for (let p = 0; p < puffs; p++) {
    const t = (p + 0.5) / puffs;
    const w = (span / puffs) * (1.05 + random() * 0.4);
    const r = w * (0.42 + random() * 0.22);
    const rise = Math.sin(t * Math.PI) * CELL_H * (0.2 + random() * 0.1);
    circles.push({ cx: left + span * t + (random() - 0.5) * 12, cy: base - rise - r * 0.2, r });
  }
  // The outline: a slightly wavy base, right to left, then the puffs'
  // envelope left to right, across their full extent inside the cell.
  const outline = [];
  const xmin = Math.max(ox + 6, Math.min(...circles.map((c) => c.cx - c.r)) + 2);
  const xmax = Math.min(ox + CELL_W - 6, Math.max(...circles.map((c) => c.cx + c.r)) - 2);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    outline.push([xmax - (xmax - xmin) * t, base + Math.sin(t * 9) * 2]);
  }
  for (let i = 0; i <= 80; i++) {
    const px = xmin + ((xmax - xmin) * i) / 80;
    let py = base;
    for (const c of circles) {
      const dx = px - c.cx;
      if (Math.abs(dx) < c.r) py = Math.min(py, c.cy - Math.sqrt(c.r * c.r - dx * dx) * 0.82);
    }
    outline.push([px, Math.max(oy + 8, py)]);
  }
  outline.push(outline[0]);

  // Body: the white of the paper, a little warmer than the sky wash.
  ctx.save();
  ctx.beginPath();
  outline.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.fillStyle = 'rgba(250, 246, 236, 0.96)';
  ctx.fill();
  ctx.clip();
  // A blue-grey wash pooled along the underside, with a hard wet edge.
  ctx.fillStyle = 'rgba(150, 165, 178, 0.32)';
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const px = left - 10 + (span + 20) * t;
    const py = base - CELL_H * (0.12 + 0.06 * Math.sin(t * 7 + random() * 0.6)) - random() * 4;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineTo(right + 20, base + 20);
  ctx.lineTo(left - 20, base + 20);
  ctx.closePath();
  ctx.fill();
  // Hatching under the base, short diagonal strokes.
  ctx.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const hx = left + 10 + ((span - 20) * i) / 25 + (random() - 0.5) * 6;
    const len = 12 + random() * 16;
    ctx.strokeStyle = `rgba(74, 68, 60, ${0.22 + random() * 0.18})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(hx, base - 2);
    ctx.lineTo(hx + len * 0.7, base - 2 - len);
    ctx.stroke();
  }
  ctx.restore();

  // Outline, then a couple of the inner puff lines.
  pencil(ctx, outline, random, { width: 2.2, alpha: 0.6, lift: 0.5 });
}

/** A long thin streak of cloud: a few loose pencil lines over a light wash. */
function drawStreak(ctx, random, ox, oy) {
  const y0 = oy + CELL_H * (0.4 + random() * 0.2);
  const left = ox + 30;
  const right = ox + CELL_W - 30;
  ctx.save();
  ctx.fillStyle = 'rgba(250, 246, 236, 0.85)';
  ctx.beginPath();
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    ctx.lineTo(left + (right - left) * t, y0 - Math.sin(t * Math.PI) * (22 + random() * 6));
  }
  for (let i = 20; i >= 0; i--) {
    const t = i / 20;
    ctx.lineTo(left + (right - left) * t, y0 + Math.sin(t * Math.PI) * (10 + random() * 4));
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  for (let k = 0; k < 3; k++) {
    const pts = [];
    const a = left + random() * 60 + k * 30;
    const b = right - random() * 60 - (2 - k) * 20;
    const yy = y0 - 14 + k * 12 + (random() - 0.5) * 4;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      pts.push([a + (b - a) * t, yy + Math.sin(t * 5 + k) * 2 - Math.sin(t * Math.PI) * (6 - k * 3)]);
    }
    pencil(ctx, pts, random, { width: 1.8, alpha: 0.5 - k * 0.1, passes: 1, lift: 0 });
  }
}

function cloudAtlas(seed) {
  const { random } = makeNoise(seed);
  const canvas = document.createElement('canvas');
  canvas.width = CELL_W * COLS;
  canvas.height = CELL_H * ROWS;
  const ctx = canvas.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (let i = 0; i < COLS * ROWS; i++) {
    const ox = (i % COLS) * CELL_W;
    const oy = Math.floor(i / COLS) * CELL_H;
    if (i % 4 === 3) drawStreak(ctx, random, ox, oy);
    else drawCumulus(ctx, random, ox, oy);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.premultiplyAlpha = true;
  tex.anisotropy = 4;
  return tex;
}

export function createSky({ horizon = '#e8dec8', seed = 4242 } = {}) {
  const group = new THREE.Group();

  // ---- the wash ---------------------------------------------------------
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uHorizon: { value: new THREE.Color(horizon) },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Rotation only: the sky never gets closer.
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHorizon;
      uniform float uTime;
      varying vec3 vDir;
      ${NOISE_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        // Project onto a high flat plane, so marks shrink toward the horizon.
        vec2 p = d.xz / max(d.y + 0.16, 0.05);
        p.x += uTime * 0.004;
        float n = fbm(p * 0.8 + 3.0);
        float elev = smoothstep(-0.05, 0.34, d.y);
        // Where the brush reached: uneven, with a little paper left bare
        // near the horizon.
        float m = elev + (n - 0.5) * 0.45;
        float wet = smoothstep(0.08, 0.11, m);
        float body = smoothstep(0.2, 0.95, m);
        vec3 pale = vec3(0.76, 0.84, 0.86);
        vec3 deep = vec3(0.55, 0.69, 0.78);
        vec3 blue = mix(pale, deep, body);
        // Pigment settles unevenly, and dries darker at the edge of the wash.
        float settle = vnoise(p * 2.6 + 11.0);
        blue *= 0.95 + 0.08 * settle;
        float edge = wet * (1.0 - smoothstep(0.13, 0.22, m));
        blue -= edge * vec3(0.07, 0.05, 0.03);
        // A second, smaller wash dropped in while the first was wet.
        float bloom = smoothstep(0.7, 0.74, vnoise(p * 1.1 + 27.0)) * elev;
        blue = mix(blue, deep * 0.95, bloom * 0.35);
        vec3 col = mix(uHorizon, blue, wet);
        // A faint warm band where the sky meets the hills.
        col = mix(col, uHorizon * vec3(1.0, 0.97, 0.92), (1.0 - smoothstep(0.0, 0.08, abs(d.y - 0.02))) * 0.25);
        // Below the horizon there is only fog over the desk.
        col = mix(uHorizon, col, smoothstep(-0.04, 0.0, d.y));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), domeMat);
  dome.frustumCulled = false;
  dome.renderOrder = -20;
  group.add(dome);

  // ---- the clouds -------------------------------------------------------
  const { random } = makeNoise(seed + 7);
  const pos = [];
  const uv = [];
  const index = [];
  const R = 480;
  const cards = 13;
  for (let i = 0; i < cards; i++) {
    const cell = i % (COLS * ROWS);
    const streak = cell % 4 === 3;
    // Spread round the horizon, low in the sky where the camera looks.
    const az = (i / cards) * Math.PI * 2 + (random() - 0.5) * 0.4;
    // Mostly low, where a landscape camera looks; every third card higher
    // for tall phone screens.
    const el = (streak ? 0.2 : 0.08) + random() * 0.2 + (i % 3 === 2 ? 0.22 : 0);
    const width = (streak ? 0.5 : 0.3) + random() * 0.18; // radians across
    const height = width * (CELL_H / CELL_W);
    const c = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    const right = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));
    const up = new THREE.Vector3().crossVectors(right, c).normalize().negate();
    if (up.y < 0) up.negate();
    const o = pos.length / 3;
    const u0 = (cell % COLS) / COLS;
    const v0 = 1 - (Math.floor(cell / COLS) + 1) / ROWS;
    const du = 1 / COLS;
    const dv = 1 / ROWS;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const p = c
        .clone()
        .multiplyScalar(R)
        .addScaledVector(right, sx * width * 0.5 * R)
        .addScaledVector(up, sy * height * 0.5 * R);
      pos.push(p.x, p.y, p.z);
      uv.push(u0 + ((sx + 1) / 2) * du, v0 + ((sy + 1) / 2) * dv);
    }
    index.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const cloudGeo = new THREE.BufferGeometry();
  cloudGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  cloudGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  cloudGeo.setIndex(index);
  // Blended by hand but kept in the opaque list, so the clouds draw right
  // after the dome and before anything on the ground.
  const cloudMat = new THREE.ShaderMaterial({
    transparent: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: cloudAtlas(seed) },
      uTime: { value: 0 },
      uHorizon: { value: new THREE.Color(horizon) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying float vLow;
      void main() {
        vUv = uv;
        // Drift slowly round the sky.
        float a = uTime * 0.004;
        vec3 p = vec3(position.x * cos(a) - position.z * sin(a), position.y, position.x * sin(a) + position.z * cos(a));
        vLow = p.y / 480.0;
        vec4 c = projectionMatrix * vec4(mat3(viewMatrix) * p, 1.0);
        gl_Position = c.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uHorizon;
      varying vec2 vUv;
      varying float vLow;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        // Clouds near the horizon sink into the haze.
        float haze = 1.0 - smoothstep(0.02, 0.16, vLow);
        // The atlas is premultiplied.
        float a = t.a * (1.0 - haze * 0.35);
        vec3 col = mix(t.rgb, uHorizon * t.a, haze * 0.55) * (a / max(t.a, 1e-4));
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const clouds = new THREE.Mesh(cloudGeo, cloudMat);
  clouds.frustumCulled = false;
  clouds.renderOrder = -19;
  group.add(clouds);

  return {
    group,
    tick(time) {
      domeMat.uniforms.uTime.value = time;
      cloudMat.uniforms.uTime.value = time;
    },
  };
}
