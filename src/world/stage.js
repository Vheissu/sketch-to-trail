// The 3D side of the demo: a sketchbook page that can lie flat as a photo
// and rise into hatched, washed hills. Everything here is drawn in raw sRGB
// so the colours match the paper and pencil of the 2D screens.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeNoise } from '../util/noise.js';
import { createRider } from './rider.js';
import { createInk } from './ink.js';

THREE.ColorManagement.enabled = false;

export const PALETTE = {
  paper: '#f3ead8',
  paperShade: '#e6d9c0',
  ink: '#2a2622',
  graphite: '#6d675e',
  pencil: '#c2452f',
  desk: '#cdbfa4',
  sky: '#e8dec8',
  creek: '#4f86a8',
  sap: '#7d9a5b',
  ochre: '#c9a24b',
  sienna: '#b5673a',
  wood: '#b58d62',
  rock: '#9a948a',
};

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + 17.1;
    a *= 0.5;
  }
  return s / 0.9375;
}
`;

const FOG_GLSL = /* glsl */ `
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uSky;
vec3 applyFade(vec3 col, vec3 world) {
  float d = length(world - cameraPosition);
  return mix(col, uSky, smoothstep(uFogNear, uFogFar, d) * 0.9);
}
`;

const col = (hex) => new THREE.Color(hex);

function terrainMaterial(photo) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPhoto: { value: photo },
      uRise: { value: 0 },
      uReveal: { value: 0 },
      uPage: { value: new THREE.Vector2(1, 1) },
      uPaper: { value: col(PALETTE.paper) },
      uInk: { value: col(PALETTE.ink) },
      uSky: { value: col(PALETTE.sky) },
      uFogNear: { value: 260 },
      uFogFar: { value: 900 },
      uLight: { value: new THREE.Vector3(-0.5, 1, 0.35).normalize() },
    },
    vertexShader: /* glsl */ `
      attribute float aHeight;
      attribute vec3 aNormal;
      uniform float uRise;
      uniform vec2 uPage;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying vec2 vPage;
      varying float vH;
      void main() {
        vec3 p = vec3(position.x, aHeight * uRise, position.z);
        vH = aHeight;
        vNormalW = normalize(mix(vec3(0.0, 1.0, 0.0), aNormal, uRise));
        vWorld = p;
        vPage = vec2(p.x / uPage.x + 0.5, 0.5 - p.z / uPage.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPhoto;
      uniform float uReveal;
      uniform vec3 uPaper;
      uniform vec3 uInk;
      uniform vec3 uLight;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying vec2 vPage;
      varying float vH;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      void main() {
        vec2 uv = vPage;
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        vec3 paper = uPaper;
        vec3 photo = mix(paper, texture2D(uPhoto, vec2(uv.x, 1.0 - uv.y)).rgb, inside);

        // Uneven watercolour washes, banded by height with a wandering edge.
        float warp = fbm(vWorld.xz * 0.045 + 3.0);
        float band = vH + (warp - 0.5) * 11.0;
        float t1 = smoothstep(-5.0, 1.5, band);
        float t2 = smoothstep(3.0, 9.5, band);
        vec3 washLow = vec3(0.62, 0.76, 0.52);
        vec3 washMid = vec3(0.86, 0.79, 0.52);
        vec3 washHigh = vec3(0.84, 0.63, 0.52);
        vec3 wash = mix(mix(washLow, washMid, t1), washHigh, t2);
        // Brush marks: the pigment is thicker in some strokes than others.
        float strokes = fbm(vec2(vWorld.x * 0.06 + vWorld.z * 0.02, vWorld.z * 0.21) + 11.0);
        float density = 0.42 + 0.58 * fbm(vWorld.xz * 0.085 + 11.0);
        vec3 painted = mix(paper, wash, clamp(0.6 * density + 0.26 * strokes, 0.0, 0.86));
        // Pigment gathers at the edge of each wash.
        float rim = smoothstep(0.02, 0.1, t1) * (1.0 - smoothstep(0.1, 0.34, t1)) + smoothstep(0.02, 0.1, t2) * (1.0 - smoothstep(0.1, 0.34, t2));
        painted -= rim * 0.085;

        // Three tones of light, cut hard like a poster.
        vec3 N = normalize(vNormalW);
        float ndl = dot(N, uLight);
        float lit = smoothstep(0.38, 0.92, ndl);
        float tone = mix(lit, floor(lit * 3.0 + 0.5) / 3.0, 0.85);
        // Shadow is a thinner wash of the same pigment, not a darker one, so
        // the hills stay the colour of the paper they are painted on.
        painted = mix(paper, painted, mix(0.72, 1.0, tone));

        float dist = length(vWorld - cameraPosition);
        float near = 1.0 - smoothstep(150.0, 380.0, dist);

        // Loose graphite contours, a couple of pixels wide at any distance,
        // dropped where the slope is too steep to resolve them.
        float ch = vH / 2.0 + (warp - 0.5) * 0.8;
        float cfw = fwidth(ch);
        float cw = clamp(cfw, 0.002, 0.08);
        float contour = (1.0 - smoothstep(cw * 0.5, cw * 1.5, abs(fract(ch) - 0.5))) * (1.0 - smoothstep(0.14, 0.34, cfw));
        painted = mix(painted, uInk, contour * 0.5 * near);

        // Hatching where the light is off the surface, cross-hatched where it
        // is darkest or the hill is steep. The lines keep a pencil width at
        // any distance.
        float slope = 1.0 - N.y;
        float need = max(1.0 - tone, smoothstep(0.1, 0.42, slope));
        float h1 = dot(vWorld.xz, vec2(0.7071, 0.7071)) * 1.5 + fbm(vWorld.xz * 0.2) * 2.4;
        float h2 = dot(vWorld.xz, vec2(-0.7071, 0.7071)) * 1.5 + fbm(vWorld.xz * 0.2 + 9.0) * 2.4;
        float f1 = fwidth(h1);
        float f2 = fwidth(h2);
        float w1 = clamp(f1, 0.01, 0.5);
        float w2 = clamp(f2, 0.01, 0.5);
        // Lines thinner than a pixel are dropped rather than left to shimmer.
        float hatchA = (1.0 - smoothstep(0.08, 0.08 + w1, abs(fract(h1) - 0.5))) * smoothstep(0.22, 0.5, need) * (1.0 - smoothstep(0.18, 0.42, f1));
        float hatchB = (1.0 - smoothstep(0.08, 0.08 + w2, abs(fract(h2) - 0.5))) * smoothstep(0.55, 0.85, need) * (1.0 - smoothstep(0.18, 0.42, f2));
        painted = mix(painted, uInk, max(hatchA, hatchB) * 0.26 * near);

        vec3 outc = mix(photo, painted, uReveal);
        // A faint ruled edge where the photo sits on the page.
        float edge = min(min(uv.x, 1.0 - uv.x) * 1.0, min(uv.y, 1.0 - uv.y));
        float rule = (1.0 - smoothstep(0.0, 0.004, edge)) * inside;
        outc = mix(outc, uInk, rule * 0.25 * (1.0 - uReveal));
        gl_FragColor = vec4(applyFade(outc, vWorld), 1.0);
      }
    `,
  });
}

function trailMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInk: { value: 0 },
      uRise: { value: 0 },
      uPencil: { value: col(PALETTE.pencil) },
      uInkColor: { value: col(PALETTE.ink) },
      uDirt: { value: col('#d9c7a2') },
      uSky: { value: col(PALETTE.sky) },
      uFogNear: { value: 260 },
      uFogFar: { value: 900 },
      uProgress: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aCentre;
      attribute vec3 aOffset;
      uniform float uInk;
      uniform float uRise;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        // The ribbon is a pencil line at first, then widens into the trail,
        // and tapers away at both ends.
        float taper = smoothstep(0.0, 0.03, uv.y) * smoothstep(0.0, 0.03, 1.0 - uv.y);
        vec3 p = aCentre + aOffset * mix(0.16, 1.0, uInk) * mix(0.3, 1.0, taper);
        p.y *= uRise;
        vUv = uv;
        vWorld = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uInk;
      uniform float uProgress;
      uniform vec3 uPencil;
      uniform vec3 uInkColor;
      uniform vec3 uDirt;
      varying vec2 vUv;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      void main() {
        float across = abs(vUv.x - 0.5) * 2.0;
        float grain = vnoise(vWorld.xz * 2.6);
        float fine = vnoise(vWorld.xz * 7.5);
        // The traced route: a red pencil line with a little tooth.
        vec3 pencil = mix(uPencil, vec3(0.93, 0.9, 0.84), 0.22) * (0.84 + 0.26 * grain);
        pencil = mix(pencil, vec3(0.93, 0.9, 0.84), step(0.86, fine) * 0.35);
        // The trail: stippled dirt between two pencil lines, with a ghost of
        // the red route still showing down the middle.
        vec3 dirt = mix(uDirt, uDirt * 0.82, grain);
        dirt = mix(dirt, uInkColor, step(0.86, fine) * 0.14);
        float wob = (vnoise(vWorld.xz * 1.9) - 0.5) * 0.07 + (fine - 0.5) * 0.03;
        float px = clamp(fwidth(across), 0.004, 0.2);
        float edge = 1.0 - smoothstep(px * 0.8, px * 1.9, abs(across + wob - 0.9));
        float inner = (1.0 - smoothstep(px, px * 2.2, abs(across + wob - 0.8))) * 0.22;
        vec3 trail = mix(dirt, uInkColor, max(edge, inner));
        trail = mix(trail, uPencil, (1.0 - smoothstep(0.0, 0.07, across)) * 0.2);
        vec3 outc = mix(pencil, trail, smoothstep(0.15, 0.85, uInk));
        gl_FragColor = vec4(applyFade(outc, vWorld), 1.0);
      }
    `,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function waterMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uRise: { value: 0 },
      uSky: { value: col(PALETTE.sky) },
      uFogNear: { value: 260 },
      uFogFar: { value: 900 },
    },
    vertexShader: /* glsl */ `
      uniform float uRise;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec3 p = vec3(position.x, position.y * uRise, position.z);
        vWorld = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      void main() {
        float across = abs(vUv.x - 0.5) * 2.0;
        float n = fbm(vWorld.xz * 0.3 + vec2(uTime * 0.06, 0.0));
        float edge = 1.0 - smoothstep(0.5 + 0.3 * n, 1.0, across);
        vec3 blue = mix(vec3(0.42, 0.62, 0.74), vec3(0.26, 0.46, 0.62), n);
        float ripple = smoothstep(0.62, 0.78, fbm(vWorld.xz * 1.3 + vec2(uTime * 0.25, uTime * 0.1)));
        blue = mix(blue, vec3(0.94, 0.96, 0.97), ripple * 0.55);
        float rim = smoothstep(0.3, 0.55, across) * edge;
        blue = mix(blue, vec3(0.17, 0.33, 0.47), rim * 0.4);
        gl_FragColor = vec4(applyFade(blue, vWorld), edge * 0.84 * uOpacity);
      }
    `,
  });
}

function deskMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDesk: { value: col(PALETTE.desk) },
      uSky: { value: col(PALETTE.sky) },
      uFogNear: { value: 140 },
      uFogFar: { value: 700 },
      uPage: { value: new THREE.Vector2(1, 1) },
      uMargin: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        // The desk lies flat in the world, so the mesh transform matters.
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uDesk;
      uniform vec2 uPage;
      uniform float uMargin;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      void main() {
        // The hills dip below the desk in creek beds, so the desk is cut away
        // under the page; otherwise it shows through as a slab of board.
        if (abs(vWorld.x) < uPage.x * 0.5 && abs(vWorld.z) < uPage.y * 0.5) discard;
        float grain = vnoise(vWorld.xz * 0.11) * 0.7 + vnoise(vWorld.xz * 0.45) * 0.3;
        vec3 c = uDesk * (0.97 + 0.05 * grain);
        // The page casts a soft shadow on the desk.
        vec2 extent = uPage * 0.5 + vec2(uMargin);
        vec2 q = abs(vWorld.xz) - extent;
        float outside = length(max(q, 0.0));
        c *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 14.0, outside));
        gl_FragColor = vec4(applyFade(c, vWorld), 1.0);
      }
    `,
  });
}

function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/** A strip of torn paper with a word written on it. */
function labelTexture(text, { size = 96, rotate = -0.03, seed = 1 } = {}) {
  const { random } = makeNoise(seed);
  const pad = 34;
  const fontSpec = `${size}px "Reenie Beanie", "Kalam", cursive`;
  let width = 0;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = fontSpec;
  width = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = Math.ceil(size * 1.35);
  canvas.width = width;
  canvas.height = h;
  ctx.font = fontSpec;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  // Torn edges: a wobbly outline with no stroke, so it reads as paper.
  ctx.fillStyle = PALETTE.paper;
  ctx.beginPath();
  let first = true;
  const edge = (x0, y0, x1, y1) => {
    const steps = Math.max(3, Math.round(Math.hypot(x1 - x0, y1 - y0) / 14));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = x0 + (x1 - x0) * t + (random() - 0.5) * 7;
      const y = y0 + (y1 - y0) * t + (random() - 0.5) * 7;
      // One continuous outline: only the very first point starts the path.
      if (first) {
        ctx.moveTo(x, y);
        first = false;
      } else ctx.lineTo(x, y);
    }
  };
  edge(8, 10, width - 8, 12);
  edge(width - 8, 12, width - 10, h - 10);
  edge(width - 10, h - 10, 10, h - 8);
  edge(10, h - 8, 8, 10);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = PALETTE.ink;
  ctx.save();
  ctx.translate(width / 2, h / 2 + size * 0.04);
  ctx.rotate(rotate);
  ctx.fillText(text, 0, 0);
  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return { texture: tex, aspect: width / h };
}

/** A scribbled pine on a card, the way the sketches draw them. */
function pineTexture(seed) {
  const { random } = makeNoise(seed);
  return canvasTexture(256, 512, (ctx, w, h) => {
    const cx = w / 2;
    const top = h * 0.05;
    const bottom = h * 0.95;
    const tiers = 5;
    const tierY = (t) => top + ((bottom - top) * (t + 1)) / (tiers + 0.7);
    const tierHalf = (t) => w * 0.42 * ((t + 1) / tiers);
    ctx.beginPath();
    ctx.moveTo(cx, top);
    for (let t = 0; t < tiers; t++) {
      ctx.lineTo(cx + tierHalf(t), tierY(t));
      ctx.lineTo(cx + tierHalf(t) * 0.42, tierY(t) - (bottom - top) * 0.035);
    }
    ctx.lineTo(cx + w * 0.06, bottom);
    ctx.lineTo(cx - w * 0.06, bottom);
    for (let t = tiers - 1; t >= 0; t--) {
      ctx.lineTo(cx - tierHalf(t) * 0.42, tierY(t) - (bottom - top) * 0.035);
      ctx.lineTo(cx - tierHalf(t), tierY(t));
    }
    ctx.closePath();
    ctx.fillStyle = '#eef1e3';
    ctx.fill();
    // A green wash, uneven, inside the shape.
    ctx.save();
    ctx.clip();
    ctx.filter = 'blur(7px)';
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = '#6f8f5a';
    ctx.fillRect(w * 0.1, top, w * 0.8, bottom - top);
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#4f6b45';
    ctx.fillRect(w * 0.45, top, w * 0.45, bottom - top);
    ctx.restore();
    // Graphite: a trunk and a stack of chevrons.
    ctx.strokeStyle = 'rgba(42, 38, 34, 0.9)';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, bottom);
    ctx.lineTo(cx, top + 12);
    for (let t = 0; t < tiers; t++) {
      const y = tierY(t);
      const half = tierHalf(t);
      const j = (random() - 0.5) * 10;
      ctx.moveTo(cx - half + j, y);
      ctx.lineTo(cx, y - (bottom - top) * 0.15);
      ctx.lineTo(cx + half + j, y);
    }
    ctx.stroke();
  });
}

function rockGeometry(seed) {
  const { random } = makeNoise(seed);
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const pos = geo.attributes.position;
  const moved = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    if (!moved.has(key)) moved.set(key, 0.78 + random() * 0.4);
    const k = moved.get(key);
    pos.setXYZ(i, pos.getX(i) * k, Math.max(-0.25, pos.getY(i) * k * 0.8), pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Three flat tones, so lit surfaces read as poster colour rather than plastic. */
function toonRamp() {
  const ramp = new THREE.DataTexture(new Uint8Array([105, 190, 255]), 3, 1, THREE.RedFormat);
  ramp.minFilter = THREE.NearestFilter;
  ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  return ramp;
}

function arrowTexture() {
  return canvasTexture(128, 256, (ctx, w, h) => {
    ctx.strokeStyle = PALETTE.pencil;
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(w / 2, h * 0.9);
    ctx.lineTo(w / 2, h * 0.18);
    ctx.moveTo(w * 0.2, h * 0.42);
    ctx.lineTo(w / 2, h * 0.14);
    ctx.lineTo(w * 0.8, h * 0.42);
    ctx.stroke();
  });
}

function puffTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(246, 239, 224, 0.92)';
    ctx.strokeStyle = 'rgba(42, 38, 34, 0.75)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const r = w * 0.36 * (1 + 0.16 * Math.sin(a * 3.1));
      const x = w / 2 + Math.cos(a) * r;
      const y = h / 2 + Math.sin(a) * r * 0.8;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
}

/** A watercolour sky with a few pencil clouds, painted once. */
function skyTexture() {
  const { random } = makeNoise(4242);
  return canvasTexture(1024, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#b9cfd6');
    g.addColorStop(0.45, '#d9e0d6');
    g.addColorStop(0.8, '#ece3cf');
    g.addColorStop(1, '#e8dec8');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Blotches so the wash is not one flat tone.
    for (let i = 0; i < 40; i++) {
      const x = random() * w;
      const y = random() * h * 0.8;
      const r = 60 + random() * 160;
      const b = ctx.createRadialGradient(x, y, 0, x, y, r);
      b.addColorStop(0, random() > 0.5 ? 'rgba(255,252,244,0.22)' : 'rgba(140,170,190,0.16)');
      b.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = b;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Clouds: a paper-white body with a graphite edge.
    for (let i = 0; i < 4; i++) {
      const x = 60 + random() * (w - 260);
      const y = 40 + random() * (h * 0.42);
      const s = 0.5 + random() * 0.6;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      ctx.beginPath();
      for (let k = 0; k <= 20; k++) {
        const a = (k / 20) * Math.PI * 2;
        const r = 46 * (1 + 0.28 * Math.sin(a * 2.0 + i));
        const px = Math.cos(a) * r * 1.9;
        const py = Math.sin(a) * r * 0.62;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(250, 246, 236, 0.85)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(96, 90, 82, 0.5)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }
  });
}

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);

  const scene = new THREE.Scene();
  scene.background = skyTexture();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.3, 1200);
  const look = new THREE.Vector3();
  scene.add(new THREE.HemisphereLight(0xfff6e6, 0x8d7f68, 2.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 1.5);
  sun.position.set(-0.5, 1, 0.35);
  scene.add(sun);

  const root = new THREE.Group();
  scene.add(root);

  const deskMat = deskMaterial();
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), deskMat);
  desk.rotation.x = -Math.PI / 2;
  desk.position.y = -0.35;
  scene.add(desk);

  const rider = createRider();
  scene.add(rider.group);

  const ink = createInk(renderer, { ink: PALETTE.ink, paper: PALETTE.paper });

  // Dust: a small pool of scribbled puffs thrown up by landings and brakes.
  const puffMat = new THREE.SpriteMaterial({ map: puffTexture(), transparent: true, depthWrite: false, opacity: 0 });
  const puffs = [];
  for (let i = 0; i < 26; i++) {
    const sprite = new THREE.Sprite(puffMat.clone());
    sprite.visible = false;
    scene.add(sprite);
    puffs.push({ sprite, life: 0, max: 1, vx: 0, vy: 0, vz: 0, size: 1 });
  }
  let puffNext = 0;
  function puff(x, y, z, count = 4, spread = 1.6) {
    for (let k = 0; k < count; k++) {
      const p = puffs[puffNext++ % puffs.length];
      const a = Math.random() * Math.PI * 2;
      p.life = 0;
      p.max = 0.45 + Math.random() * 0.4;
      p.size = 0.7 + Math.random() * 0.9;
      p.vx = Math.cos(a) * spread * (0.4 + Math.random());
      p.vz = Math.sin(a) * spread * (0.4 + Math.random());
      p.vy = 1.2 + Math.random() * 1.8;
      p.sprite.position.set(x, y + 0.2, z);
      p.sprite.visible = true;
    }
  }

  const shadowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(42,38,34,0.55)');
    g.addColorStop(1, 'rgba(42,38,34,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 2.6),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.visible = false;
  scene.add(blob);

  let world = null;
  let built = null;
  let photoTexture = null;
  let finishBanner = null;
  const state = { rise: 0, reveal: 0, ink: 0, pop: 0 };

  function disposeBuilt() {
    if (!built) return;
    for (const obj of built.objects) {
      root.remove(obj);
      obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (m.map) m.map.dispose();
            m.dispose();
          }
        }
      });
    }
    built = null;
    finishBanner = null;
  }

  function buildTerrain(w) {
    const { nx, nz, cell, minX, minZ } = w.bounds;
    const count = (nx + 1) * (nz + 1);
    const pos = new Float32Array(count * 3);
    const height = new Float32Array(count);
    const nor = new Float32Array(count * 3);
    const H = w.heights;
    for (let iz = 0; iz <= nz; iz++) {
      for (let ix = 0; ix <= nx; ix++) {
        const i = iz * (nx + 1) + ix;
        pos[i * 3] = minX + ix * cell;
        pos[i * 3 + 2] = minZ + iz * cell;
        height[i] = H[i];
        const hx = H[iz * (nx + 1) + Math.min(nx, ix + 1)] - H[iz * (nx + 1) + Math.max(0, ix - 1)];
        const hz = H[Math.min(nz, iz + 1) * (nx + 1) + ix] - H[Math.max(0, iz - 1) * (nx + 1) + ix];
        const sx = hx / (2 * cell);
        const sz = hz / (2 * cell);
        const len = Math.hypot(sx, 1, sz);
        nor[i * 3] = -sx / len;
        nor[i * 3 + 1] = 1 / len;
        nor[i * 3 + 2] = -sz / len;
      }
    }
    const index = new Uint32Array(nx * nz * 6);
    let k = 0;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * (nx + 1) + ix;
        const b = a + 1;
        const c = a + nx + 1;
        const d = c + 1;
        index[k++] = a;
        index[k++] = c;
        index[k++] = b;
        index[k++] = b;
        index[k++] = c;
        index[k++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aHeight', new THREE.BufferAttribute(height, 1));
    geo.setAttribute('aNormal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    const mat = terrainMaterial(photoTexture);
    mat.uniforms.uPage.value.set(w.page.w, w.page.d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  function buildTrail(w) {
    const T = w.trail;
    const across = [-1, -0.55, 0, 0.55, 1];
    const rows = T.n;
    const cols = across.length;
    const centre = new Float32Array(rows * cols * 3);
    const offset = new Float32Array(rows * cols * 3);
    const uv = new Float32Array(rows * cols * 2);
    for (let i = 0; i < rows; i++) {
      const cy = T.h[i] + 0.07;
      for (let c = 0; c < cols; c++) {
        const d = across[c] * w.halfWidth;
        const px = T.x[i] - T.tz[i] * d;
        const pz = T.z[i] + T.tx[i] * d;
        const py = w.groundAt(px, pz, d) + 0.07;
        const o = (i * cols + c) * 3;
        centre[o] = T.x[i];
        centre[o + 1] = cy;
        centre[o + 2] = T.z[i];
        offset[o] = px - T.x[i];
        offset[o + 1] = py - cy;
        offset[o + 2] = pz - T.z[i];
        uv[(i * cols + c) * 2] = (across[c] + 1) / 2;
        uv[(i * cols + c) * 2 + 1] = T.s[i] / T.length;
      }
    }
    const index = [];
    for (let i = 0; i < rows - 1; i++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        index.push(a, b, d, b, e, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(centre, 3));
    geo.setAttribute('aCentre', new THREE.BufferAttribute(centre, 3));
    geo.setAttribute('aOffset', new THREE.BufferAttribute(offset, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    const mesh = new THREE.Mesh(geo, trailMaterial());
    mesh.frustumCulled = false;
    return mesh;
  }

  function buildWater(w) {
    const group = new THREE.Group();
    const mat = waterMaterial();
    for (const c of w.creeks) {
      const pts = c.points;
      const pos = [];
      const uv = [];
      const index = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        let tx = b.x - a.x;
        let tz = b.z - a.z;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len;
        tz /= len;
        const half = c.halfWidth * 1.3;
        pos.push(pts[i].x - tz * half, c.level, pts[i].z + tx * half);
        pos.push(pts[i].x + tz * half, c.level, pts[i].z + tx * half);
        uv.push(0, i / pts.length, 1, i / pts.length);
        if (i < pts.length - 1) {
          const o = i * 2;
          index.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(index);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      group.add(mesh);
    }
    group.userData.material = mat;
    return group;
  }

  function buildProps(w) {
    const group = new THREE.Group();
    const popItems = [];
    const ramp = toonRamp();

    // Trees are crossed cards with a scribbled pine on them, so they look
    // drawn from any side.
    const cardA = new THREE.PlaneGeometry(2.7, 5.4);
    cardA.translate(0, 2.7, 0);
    const cardB = cardA.clone();
    cardB.rotateY(Math.PI / 2);
    const treeGeo = mergeGeometries([cardA, cardB]);
    const treeMat = new THREE.MeshBasicMaterial({ map: pineTexture(w.seed), alphaTest: 0.5, side: THREE.DoubleSide });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, Math.max(1, w.props.trees.length));
    const rockGeo = rockGeometry(w.seed);
    const rockMat = new THREE.MeshToonMaterial({ color: PALETTE.rock, gradientMap: ramp, flatShading: true });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, Math.max(1, w.props.rocks.length));
    for (const mesh of [trees, rocks]) {
      mesh.frustumCulled = false;
      group.add(mesh);
    }

    const place = (list, mesh, kind) => {
      list.forEach((p, i) => {
        const y = w.heightAt(p.x, p.z) - 0.05;
        const scale = kind === 'rock' ? [p.scale * 1.15, p.scale * 0.8, p.scale] : [p.scale, p.scale, p.scale];
        popItems.push({ mesh, index: i, x: p.x, y, z: p.z, rot: p.rot, scale, delay: 0, order: p.s });
      });
    };
    place(w.props.trees, trees, 'tree');
    place(w.props.rocks, rocks, 'rock');

    const T = w.trail;
    const at = (s) => {
      const i = Math.min(T.n - 1, Math.max(0, Math.round(s / T.ds)));
      return { i, x: T.x[i], z: T.z[i], tx: T.tx[i], tz: T.tz[i], y: T.h[i] };
    };
    const wood = new THREE.MeshToonMaterial({ color: PALETTE.wood, gradientMap: ramp });
    const ink = new THREE.MeshBasicMaterial({ color: PALETTE.ink });
    const red = new THREE.MeshBasicMaterial({ color: PALETTE.pencil });

    const pole = (x, y, z, h, mat = ink, r = 0.07) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 6), mat);
      m.position.set(x, y + h / 2, z);
      return m;
    };

    // A red pencil arrow on the ground, pointing at what is coming.
    const arrowMat = new THREE.MeshBasicMaterial({
      map: arrowTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    const arrow = (s) => {
      const half = 1.1;
      const len = 2.6;
      const pos = [];
      const uv = [];
      const idx = [];
      for (let k = 0; k < 2; k++) {
        const p = at(s + (k === 0 ? -len : 0));
        for (const side of [-1, 1]) {
          const x = p.x - p.tz * side * half;
          const z = p.z + p.tx * side * half;
          pos.push(x, w.groundAt(x, z) + 0.08, z);
          uv.push(side > 0 ? 1 : 0, k);
        }
      }
      idx.push(0, 2, 1, 1, 2, 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(geo, arrowMat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      group.add(mesh);
      popItems.push({ object: mesh, delay: 0, order: s, baseY: 0 });
    };

    for (const b of w.bridges) {
      const mid = at((b.s0 + b.s1) / 2);
      const len = b.s1 - b.s0 + 1.5;
      const bridge = new THREE.Group();
      bridge.position.set(mid.x, b.deck - 0.12, mid.z);
      bridge.rotation.y = Math.atan2(mid.tx, mid.tz);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(b.halfWidth * 2, 0.24, len), wood);
      bridge.add(deck);
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, len), ink);
        rail.position.set(side * (b.halfWidth - 0.12), 1.0, 0);
        bridge.add(rail);
        for (let k = -2; k <= 2; k++) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.0, 0.12), ink);
          post.position.set(side * (b.halfWidth - 0.12), 0.5, (k / 2) * (len / 2 - 0.3));
          bridge.add(post);
        }
      }
      group.add(bridge);
      popItems.push({ object: bridge, delay: 0.2, order: mid.s, baseY: bridge.position.y });
    }

    for (const j of w.features.jumps) {
      // Planks laid up the ramp, so the kicker reads as something built.
      const run = j.kind === 'tabletop' ? 7.5 : 8.5;
      const kicker = new THREE.Group();
      for (let k = 0; k < 6; k++) {
        const s = j.s - run + ((k + 0.5) * run) / 6;
        const p = at(s);
        const slope = Math.atan2(at(s + 0.7).y - at(s - 0.7).y, 1.4);
        const plank = new THREE.Mesh(new THREE.BoxGeometry(w.halfWidth * 2 - 0.2, 0.09, run / 6 - 0.12), wood);
        plank.position.set(p.x, p.y + 0.06, p.z);
        plank.rotation.set(-slope, Math.atan2(p.tx, p.tz), 0, 'YXZ');
        kicker.add(plank);
      }
      group.add(kicker);
      popItems.push({ object: kicker, delay: 0.2, order: j.s, baseY: 0 });
      arrow(j.s - run - 5);
    }
    for (const d of w.features.drops) arrow(d.s - 7);
    for (const c of w.creeks) if (!c.bridged) arrow(c.s - 9);

    const gate = (s, text, red2) => {
      const p = at(s);
      const g = new THREE.Group();
      const span = w.halfWidth + 0.5;
      for (const side of [-1, 1]) {
        const x = p.x - p.tz * side * span;
        const z = p.z + p.tx * side * span;
        g.add(pole(x, w.heightAt(x, z), z, 3.3, red2 ? red : ink, 0.09));
      }
      const { texture, aspect } = labelTexture(text, { size: 120, rotate: 0, seed: s });
      const heightM = 0.85;
      const banner = new THREE.Mesh(
        new THREE.PlaneGeometry(heightM * aspect, heightM),
        new THREE.MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide }),
      );
      banner.position.set(p.x, p.y + 2.75, p.z);
      banner.rotation.y = Math.atan2(p.tx, p.tz) + Math.PI;
      banner.userData.facing = banner.rotation.y;
      g.add(banner);
      group.add(g);
      popItems.push({ object: g, delay: 0, order: s, baseY: 0 });
      return { ...p, banner };
    };
    gate(Math.min(11, T.length * 0.05), 'START', false);
    const fin = gate(T.length - 0.5, 'FINISH', true);
    finishBanner = fin.banner;
    // A red pencil cross on the ground at the finish.
    const cross = new THREE.Group();
    for (const rot of [0.6, -0.6]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.05, 0.28), red);
      bar.rotation.y = Math.atan2(fin.tx, fin.tz) + rot;
      cross.add(bar);
    }
    cross.position.set(fin.x, fin.y + 0.12, fin.z);
    group.add(cross);
    popItems.push({ object: cross, delay: 0, order: T.length, baseY: cross.position.y });

    // Handwritten tags on torn paper above each landmark.
    const labels = [];
    for (const lm of (w.course.landmarks || []).filter((l) => l.type !== 'jump' || true)) {
      const p = at(lm.t * T.length);
      const { texture, aspect } = labelTexture(lm.label, { seed: Math.round(lm.t * 1000) });
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0 }),
      );
      const heightM = 1.7;
      sprite.scale.set(heightM * aspect, heightM, 1);
      const y = Math.max(p.y, w.heightAt(p.x, p.z));
      sprite.position.set(p.x, y + 5.6, p.z);
      sprite.renderOrder = 5;
      group.add(sprite);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 4.4, 4), ink);
      stem.position.set(p.x, y + 2.2, p.z);
      group.add(stem);
      labels.push({ sprite, stem, order: p.s });
      popItems.push({ object: stem, delay: 0.35, order: p.s, baseY: stem.position.y });
    }

    // Stagger the pop-in by distance along the trail.
    const maxOrder = Math.max(1, T.length);
    for (const item of popItems) item.delay = (item.order / maxOrder) * 0.7;

    return { group, popItems, labels };
  }

  function applyPop(p) {
    if (!built) return;
    const dummy = new THREE.Object3D();
    const rise = state.rise;
    for (const item of built.popItems) {
      const local = Math.min(1, Math.max(0, (p - item.delay) / 0.3));
      // Overshoot a touch so things spring off the page.
      const e = local <= 0 ? 0 : 1 + 0.22 * Math.sin(local * Math.PI) * (1 - local) - Math.pow(1 - local, 3);
      if (item.mesh) {
        dummy.position.set(item.x, item.y * rise, item.z);
        dummy.rotation.set(0, item.rot, 0);
        dummy.scale.set(item.scale[0] * e, item.scale[1] * e, item.scale[2] * e);
        dummy.updateMatrix();
        item.mesh.setMatrixAt(item.index, dummy.matrix);
      } else if (item.object) {
        item.object.scale.setScalar(Math.max(0.0001, e));
        item.object.position.y = item.baseY * rise;
      }
    }
    for (const mesh of [built.trees, built.rocks]) {
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const l of built.labels) {
      const local = Math.min(1, Math.max(0, (p - (l.order / Math.max(1, world.trail.length)) * 0.7) / 0.3));
      l.sprite.material.opacity = local * (state.labelOpacity ?? 1);
      l.stem.visible = local > 0.02;
    }
  }

  function build(w) {
    disposeBuilt();
    world = w;
    const terrain = buildTerrain(w);
    const trail = buildTrail(w);
    const water = buildWater(w);
    const props = buildProps(w);
    const objects = [terrain, trail, water, props.group];
    for (const o of objects) root.add(o);
    deskMat.uniforms.uPage.value.set(w.page.w, w.page.d);
    deskMat.uniforms.uMargin.value = w.bounds.minX + w.page.w / 2;
    built = {
      objects,
      terrain,
      trail,
      water,
      popItems: props.popItems,
      labels: props.labels,
      trees: props.group.children[0],
      rocks: props.group.children[1],
    };
    applyState();
  }

  function applyState() {
    if (!built) return;
    built.terrain.material.uniforms.uRise.value = state.rise;
    built.terrain.material.uniforms.uReveal.value = state.reveal;
    built.trail.material.uniforms.uInk.value = state.ink;
    built.trail.material.uniforms.uRise.value = state.rise;
    built.water.userData.material.uniforms.uOpacity.value = state.reveal;
    built.water.userData.material.uniforms.uRise.value = state.rise;
    applyPop(state.pop);
  }

  const api = {
    renderer,
    scene,
    camera,
    look,
    rider,
    blob,
    get world() {
      return world;
    },
    setPhoto(texture) {
      photoTexture = texture;
    },
    build,
    setState(patch) {
      Object.assign(state, patch);
      applyState();
    },
    getState() {
      return { ...state };
    },
    setLabelOpacity(v) {
      state.labelOpacity = v;
      applyState();
    },
    tick(time) {
      if (built) built.water.userData.material.uniforms.uTime.value = time;
      const dt = Math.min(0.05, Math.max(0, time - (api._lastTick ?? time)));
      api._lastTick = time;
      for (const p of puffs) {
        if (!p.sprite.visible) continue;
        p.life += dt;
        const t = p.life / p.max;
        if (t >= 1) {
          p.sprite.visible = false;
          continue;
        }
        p.sprite.position.x += p.vx * dt;
        p.sprite.position.y += p.vy * dt;
        p.sprite.position.z += p.vz * dt;
        p.vy -= 4 * dt;
        p.sprite.scale.setScalar(p.size * (0.5 + t * 1.3));
        p.sprite.material.opacity = (1 - t) * 0.85;
      }
    },
    resize(width, height) {
      renderer.setSize(width, height, false);
      ink.setSize(width, height, pixelRatio);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    puff,
    setInk(v) {
      ink.uniforms.uInk.value = v;
    },
    /** Turn the finish banner round once the rider is past it. */
    faceFinish(on) {
      if (!finishBanner) return;
      finishBanner.rotation.y = finishBanner.userData.facing + (on ? Math.PI : 0);
    },
    render() {
      ink.render(scene, camera, performance.now() / 1000);
    },
  };
  return api;
}

/** Load a photo (URL or data URL) as a texture for the page. */
export function loadPhoto(url) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (tex) => {
        tex.colorSpace = THREE.NoColorSpace;
        tex.anisotropy = 8;
        resolve(tex);
      },
      undefined,
      () => reject(new Error('The sketch image could not be loaded.')),
    );
  });
}
