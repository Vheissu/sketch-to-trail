// The 3D side of the demo: a sketchbook page that can lie flat as a photo
// and rise into hatched, washed hills. Everything here is drawn in raw sRGB
// so the colours match the paper and pencil of the 2D screens.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeNoise } from '../util/noise.js';
import { createRider } from './rider.js';
import { createInk } from './ink.js';
import { NOISE_GLSL, FOG_GLSL, HATCH_GLSL, TEAR_GLSL, PIXEL_RATIO, tearFor, addInkEdges, sketchMaterial, pencil } from './sketch.js';
import { createSky } from './sky.js';
import { createDesk } from './desk.js';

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
  dirt: '#e2cfa8',
  shadow: '#8d97a8',
  eraser: '#d79a86',
};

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
      uGraphite: { value: col(PALETTE.graphite) },
      uShadow: { value: col(PALETTE.shadow) },
      uSky: { value: col(PALETTE.sky) },
      uFogNear: { value: 260 },
      uFogFar: { value: 900 },
      uLight: { value: new THREE.Vector3(-0.5, 1, 0.35).normalize() },
      uBounds: { value: new THREE.Vector4(-1, 1, -1, 1) },
      uTear: { value: new THREE.Vector2(3, 1) },
      uPx: PIXEL_RATIO,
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
      uniform vec2 uPage;
      uniform vec3 uPaper;
      uniform vec3 uInk;
      uniform vec3 uGraphite;
      uniform vec3 uShadow;
      uniform vec3 uLight;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying vec2 vPage;
      varying float vH;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      ${HATCH_GLSL}
      ${TEAR_GLSL}
      void main() {
        // The sheet was torn from a sketchbook: a ragged edge with loose
        // fibres, the same at every stage of the rise.
        float torn = tornInside(vWorld.xz);
        float fibre = vnoise(vWorld.xz * 3.1) * 0.5 + vnoise(vWorld.xz * 11.0) * 0.3;
        if (torn < fibre * 0.55) discard;

        vec2 uv = vPage;
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        vec3 paper = uPaper;
        vec3 photo = mix(paper, texture2D(uPhoto, vec2(uv.x, 1.0 - uv.y)).rgb, inside);

        // How far outside the drawn page this is.
        vec2 o2 = abs(vWorld.xz) - uPage * 0.5;
        float over = max(max(o2.x, o2.y), 0.0);

        // Washes banded by height, each with a wandering, hard-dried edge.
        float warp = fbm(vWorld.xz * 0.045 + 3.0);
        float band = vH + (warp - 0.5) * 11.0;
        float t1 = smoothstep(-3.2, -1.6, band);
        float t2 = smoothstep(5.2, 6.8, band);
        vec3 washLow = vec3(0.56, 0.72, 0.47);
        vec3 washMid = vec3(0.87, 0.76, 0.45);
        vec3 washHigh = vec3(0.83, 0.58, 0.45);
        vec3 wash = mix(mix(washLow, washMid, t1), washHigh, t2);
        // Brush marks: some strokes carry more pigment, some lift to paper.
        float strokes = fbm(vec2(vWorld.x * 0.06 + vWorld.z * 0.02, vWorld.z * 0.21) + 11.0);
        float density = fbm(vWorld.xz * 0.085 + 11.0);
        float dens = smoothstep(0.22, 0.78, density);
        wash = mix(wash, washMid * vec3(0.96, 1.0, 0.9), (strokes - 0.5) * 0.5);
        float amount = 0.3 + 0.62 * dens + 0.28 * (strokes - 0.5);
        vec3 painted = mix(paper, wash, clamp(amount, 0.08, 0.95));
        // Pigment dries darker where a wash stops.
        float pool = 1.0 - smoothstep(0.0, 0.05, abs(density - 0.42));
        float rim = smoothstep(0.0, 0.2, t1) * (1.0 - smoothstep(0.2, 0.6, t1)) + smoothstep(0.0, 0.2, t2) * (1.0 - smoothstep(0.2, 0.6, t2));
        painted *= 1.0 - (pool * 0.06 + rim * 0.1);
        // The paint gives out before the edge of the sheet.
        float S = uPage.y;
        float reach = over + (warp - 0.5) * 0.14 * S;
        float fade = 1.0 - smoothstep(0.11 * S, 0.125 * S, reach);
        float fadeRim = smoothstep(0.09 * S, 0.12 * S, reach) * fade;
        painted = mix(paper, painted * (1.0 - fadeRim * 0.12), fade);

        // Light in three tones; the shadow is a cooler glaze laid over the
        // wash, not a darker version of it.
        vec3 N = normalize(vNormalW);
        float ndl = dot(N, uLight);
        float lit = smoothstep(0.38, 0.92, ndl + (warp - 0.5) * 0.12);
        float tone = mix(lit, floor(lit * 3.0 + 0.5) / 3.0, 0.85);
        painted *= mix(vec3(1.0), mix(vec3(1.0), uShadow, 0.55 * fade + 0.15), 1.0 - tone);

        float dist = length(vWorld - cameraPosition);
        float near = 1.0 - smoothstep(180.0, 440.0, dist);

        // Graphite contours every two metres, heavier every ten, pressed
        // unevenly and lifted now and then.
        float ch = vH / 2.0 + (warp - 0.5) * 0.8;
        float cfw = max(fwidth(ch), 1e-4);
        float cpx = cfw * uPx;
        float cd = abs(fract(ch + 0.5) - 0.5);
        float idx = floor(ch + 0.5);
        float major = 1.0 - step(0.5, mod(idx + 1000.0, 5.0));
        float cw = mix(1.15, 1.9, major);
        float contour = 1.0 - smoothstep(cpx * cw * 0.5, cpx * (cw * 0.5 + 1.0), cd);
        contour *= 1.0 - smoothstep(0.12, 0.3, cfw);
        contour *= 0.55 + 0.45 * vnoise(vWorld.xz * 0.12 + idx * 1.7);
        contour *= smoothstep(0.1, 0.2, vnoise(vWorld.xz * 0.05 + idx * 3.1));
        // On steep ground keep only the ten-metre lines, so contours and
        // hatching do not knit into a grid.
        contour *= mix(1.0, major, smoothstep(0.18, 0.4, 1.0 - normalize(vNormalW).y));
        float contourFade = 1.0 - smoothstep(0.08 * S, 0.12 * S, reach);
        painted = mix(painted, uInk, contour * mix(0.55, 0.78, major) * near * contourFade);

        // Hatching on the side away from the light and on steep ground.
        // The second direction sits at sixty degrees and only comes in where
        // it is darkest. Spacing stays a pencil apart at any distance and
        // the strokes give out into the distance.
        float slope = 1.0 - N.y;
        float need = max(1.0 - tone, smoothstep(0.14, 0.5, slope));
        vec2 dA = vec2(0.7071, 0.7071);
        vec2 dB = vec2(-0.2588, 0.9659);
        float cA = dot(vWorld.xz, dA) * 1.3 + (warp - 0.5) * 3.0;
        float cB = dot(vWorld.xz, dB) * 1.3 + (warp - 0.5) * 2.0;
        float hA = hatchLines(cA, dot(vWorld.xz, vec2(-dA.y, dA.x)) * 1.3, 7.0, 1.1, 3.0, 0.0);
        float hB = hatchLines(cB, dot(vWorld.xz, vec2(-dB.y, dB.x)) * 1.3, 8.0, 1.0, 2.6, 5.0);
        float hatchNear = 1.0 - smoothstep(110.0, 260.0, dist);
        float hatch = hA * smoothstep(0.25, 0.5, need) * 0.42 + hB * smoothstep(0.55, 0.8, 1.0 - tone) * 0.3;
        painted = mix(painted, uGraphite * 0.7, hatch * hatchNear * contourFade);

        vec3 outc = mix(photo, painted, uReveal);
        // A faint ruled edge where the photo sits on the page.
        float edge = min(min(uv.x, 1.0 - uv.x) * 1.0, min(uv.y, 1.0 - uv.y));
        float rule = (1.0 - smoothstep(0.0, 0.004, edge)) * inside;
        outc = mix(outc, uInk, rule * 0.25 * (1.0 - uReveal));
        // The torn fibres are whiter than the face of the sheet.
        outc = mix(outc, min(vec3(1.0), uPaper * 1.05), (1.0 - smoothstep(0.0, 0.9, torn - fibre * 0.55)) * 0.7);
        gl_FragColor = vec4(applyFade(outc, vWorld), 1.0);
      }
    `,
  });
}

function trailMaterial() {
  return new THREE.ShaderMaterial({
    // Blended over the hills so the wash can feather out at its edge rather
    // than stopping at a hard slab boundary.
    transparent: true,
    depthWrite: false,
    uniforms: {
      uInk: { value: 0 },
      uRise: { value: 0 },
      uLength: { value: 300 },
      uPencil: { value: col(PALETTE.pencil) },
      uInkColor: { value: col(PALETTE.ink) },
      uGraphite: { value: col(PALETTE.graphite) },
      uPaper: { value: col(PALETTE.paper) },
      uDirt: { value: col(PALETTE.dirt) },
      uPx: PIXEL_RATIO,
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
      uniform float uLength;
      uniform vec3 uPencil;
      uniform vec3 uInkColor;
      uniform vec3 uGraphite;
      uniform vec3 uPaper;
      uniform vec3 uDirt;
      uniform float uPx;
      varying vec2 vUv;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      void main() {
        float side = vUv.x - 0.5;
        float across = abs(side) * 2.0;
        float along = vUv.y * uLength;
        float grain = vnoise(vWorld.xz * 2.6);
        float fine = vnoise(vWorld.xz * 7.5);
        float px = clamp(fwidth(across) * uPx, 0.003, 0.25);

        // The traced route: a red pencil line with a little tooth.
        vec3 pencilCol = mix(uPencil, uPaper, 0.22) * (0.84 + 0.26 * grain);
        pencilCol = mix(pencilCol, uPaper, step(0.86, fine) * 0.35);

        // The trail is paper the painter left bare, with a thin dry-brush
        // wash of dirt dragged along it.
        float drag = vnoise(vec2(across * 7.0 + sign(side) * 3.0, along * 0.18));
        float dirtAmt = 0.42 + 0.3 * drag + 0.12 * (grain - 0.5);
        vec3 trail = mix(uPaper, uDirt, dirtAmt);
        // Two faint tyre lines worn into it.
        float rut = 1.0 - smoothstep(px, px + 0.04, abs(across - 0.3));
        trail = mix(trail, uDirt * 0.88, rut * 0.14 * (0.6 + 0.4 * vnoise(vec2(side * 9.0, along * 0.4))));
        // Crisp graphite edges: thin, light, with only a slow wander so they
        // run straight at speed.
        float wob = (vnoise(vec2(along * 0.07, sign(side) * 5.0)) - 0.5) * 0.05;
        float ed = abs(across + wob - 0.84);
        float edge = 1.0 - smoothstep(px * 0.55, px * 1.5, ed);
        edge *= 0.62 + 0.25 * vnoise(vec2(along * 0.6, sign(side) * 11.0));
        trail = mix(trail, uGraphite * 0.8, edge);
        // The red route still showing faintly down the middle.
        float rw = (vnoise(vec2(along * 0.05, 2.0)) - 0.5) * 0.04;
        float route = 1.0 - smoothstep(px * 0.6, px * 0.6 + 0.03, abs(side * 2.0 + rw));
        trail = mix(trail, uPencil, route * 0.34 * (0.7 + 0.3 * grain));

        // Beyond the edge lines the dirt wash feathers into the hills.
        float feather = 1.0 - smoothstep(0.86, 0.92, across + (drag - 0.5) * 0.08);
        float t = smoothstep(0.15, 0.85, uInk);
        vec3 outc = mix(pencilCol, trail, t);
        float a = mix(1.0, max(feather, edge), t);
        gl_FragColor = vec4(applyFade(outc, vWorld), a);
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
      uHeights: { value: null },
      uGrid: { value: new THREE.Vector4(0, 0, 1, 1) },
      uSky: { value: col(PALETTE.sky) },
      uPaper: { value: col(PALETTE.paper) },
      uCreek: { value: col(PALETTE.creek) },
      uFogNear: { value: 260 },
      uFogFar: { value: 900 },
    },
    vertexShader: /* glsl */ `
      attribute float aAlong;
      uniform float uRise;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying float vAlong;
      varying float vLevel;
      void main() {
        vUv = uv;
        vAlong = aAlong;
        vLevel = position.y;
        vec3 p = vec3(position.x, position.y * uRise, position.z);
        vWorld = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform sampler2D uHeights;
      uniform vec4 uGrid;
      uniform vec3 uPaper;
      uniform vec3 uCreek;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying float vAlong;
      varying float vLevel;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      void main() {
        float across = abs(vUv.x - 0.5) * 2.0;
        // How deep the water is over the ground here, so the wash thins out
        // at the shore instead of cutting a hard line into the bank.
        float ground = texture2D(uHeights, (vWorld.xz - uGrid.xy) * uGrid.zw).r;
        float depth = vLevel - ground;
        float n = fbm(vWorld.xz * 0.22 + vec2(uTime * 0.05, 0.0));
        float shore = smoothstep(0.0, 0.45, depth + (n - 0.5) * 0.35);
        // Soft, uneven ends and sides, so a short reach of water reads as a
        // dropped-in wash rather than a laid tile.
        float side = 1.0 - smoothstep(0.4 + 0.3 * n, 1.0, across);
        float ends = smoothstep(0.0, 0.32, vUv.y + (n - 0.5) * 0.2) * smoothstep(0.0, 0.32, 1.0 - vUv.y + (n - 0.5) * 0.2);
        float a = shore * side * ends;
        // A blue wash, deeper in the channel, pooled darker where it dried.
        vec3 pale = mix(uPaper, uCreek, 0.55);
        vec3 deep = uCreek * 0.86;
        vec3 blue = mix(pale, deep, clamp(smoothstep(0.1, 1.1, depth) * 0.8 + (n - 0.5) * 0.5, 0.0, 1.0));
        float pool = smoothstep(0.15, 0.4, a) * (1.0 - smoothstep(0.45, 0.8, a));
        blue *= 1.0 - pool * 0.16;
        // Paper left white in thin streaks along the flow.
        float flow = vnoise(vec2(across * 3.0 + n * 1.5, vAlong * 0.22 - uTime * 0.7));
        float streak = smoothstep(0.74, 0.77, flow) * (1.0 - smoothstep(0.77, 0.81, flow));
        blue = mix(blue, uPaper, streak * 0.75 * smoothstep(0.3, 0.8, a));
        gl_FragColor = vec4(applyFade(blue, vWorld), a * 0.88 * uOpacity);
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
  // Ink only the sharper breaks, so the rock reads as drawn, not wireframed.
  return addInkEdges(geo, 30);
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

/** A dab of dust: a pale wash with a light, broken pencil edge. */
function puffTexture() {
  const { random } = makeNoise(31);
  const tex = canvasTexture(256, 256, (ctx, w, h) => {
    const pts = [];
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const r = w * 0.34 * (1 + 0.14 * Math.sin(a * 3.1) + 0.06 * Math.sin(a * 7.3));
      pts.push([w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r * 0.78]);
    }
    const g = ctx.createRadialGradient(w / 2, h / 2, 8, w / 2, h / 2, w * 0.4);
    g.addColorStop(0, 'rgba(240, 228, 204, 0.85)');
    g.addColorStop(1, 'rgba(226, 207, 168, 0.55)');
    ctx.fillStyle = g;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fill();
    ctx.lineCap = 'round';
    pencil(ctx, pts, random, { width: 3, alpha: 0.4, passes: 1, jitter: 2, lift: 1.2, rgb: '42, 38, 34' });
  });
  tex.premultiplyAlpha = true;
  return tex;
}

/** A scribbled graphite line across the trail, for the start. */
function startLineTexture() {
  const { random } = makeNoise(77);
  return canvasTexture(512, 128, (ctx, w, h) => {
    ctx.lineCap = 'round';
    for (const y of [h * 0.38, h * 0.62]) {
      const pts = [];
      for (let i = 0; i <= 24; i++) pts.push([12 + ((w - 24) * i) / 24, y + Math.sin(i * 0.9) * 2]);
      pencil(ctx, pts, random, { width: 7, alpha: 0.85, passes: 2, jitter: 2.5, lift: 0, rgb: '42, 38, 34' });
    }
  });
}

/** A red pencil cross, for the finish. */
function crossTexture() {
  const { random } = makeNoise(91);
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.lineCap = 'round';
    const line = (x0, y0, x1, y1) => {
      const pts = [];
      for (let i = 0; i <= 12; i++) pts.push([x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12]);
      pencil(ctx, pts, random, { width: 16, alpha: 0.9, passes: 3, jitter: 4, lift: 0, rgb: '194, 69, 47' });
    };
    line(w * 0.14, h * 0.12, w * 0.86, h * 0.88);
    line(w * 0.86, h * 0.1, w * 0.16, h * 0.9);
  });
}

/** A hatched pencil shadow for under the rider. */
function shadowTexture() {
  const { random } = makeNoise(5);
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w * 0.46, h * 0.4, 0, 0, Math.PI * 2);
    ctx.clip();
    const g = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w * 0.46);
    g.addColorStop(0, 'rgba(42,38,34,0.22)');
    g.addColorStop(1, 'rgba(42,38,34,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';
    for (let i = -8; i < 20; i++) {
      const x = i * 7 + (random() - 0.5) * 2;
      const d = Math.abs(x + 30 - w / 2) / (w / 2);
      ctx.strokeStyle = `rgba(42,38,34,${0.36 * (1 - d * 0.7)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + h * 0.7, 0);
      ctx.stroke();
    }
    ctx.restore();
  });
}

/**
 * A gate drawn on a card: two rough stakes and a cloth banner tied between
 * them. The card stands across the trail; y = 0 is trail height and the
 * stakes run on down so uneven ground just swallows their feet.
 */
function gateTexture(text, finish, { width, top, below }) {
  const { random } = makeNoise(finish ? 515 : 313);
  const W = 1024;
  const k = W / width;
  const H = Math.round((top + below) * k);
  const Y = (m) => (top - m) * k;
  const X = (m) => (m + width / 2) * k;
  const tex = canvasTexture(W, H, (ctx) => {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const span = width / 2 - 0.6;
    const postTop = 3.45;
    const bannerTop = 3.3;
    const bannerBottom = 2.3;
    // Stakes.
    for (const side of [-1, 1]) {
      const cx = side * span;
      const lean = side * 0.03;
      const half = 0.11;
      const x0 = X(cx - half);
      const x1 = X(cx + half);
      const yt = Y(postTop);
      const yb = Y(-below);
      ctx.fillStyle = finish ? '#f6efe0' : 'rgba(181, 141, 98, 0.85)';
      ctx.beginPath();
      ctx.moveTo(x0 + lean * k, yt + 6);
      ctx.lineTo(x1 + lean * k, yt);
      ctx.lineTo(x1, yb);
      ctx.lineTo(x0, yb);
      ctx.closePath();
      ctx.fill();
      if (finish) {
        // Coloured in with a red pencil, a few loose diagonal strokes at a time.
        ctx.save();
        ctx.clip();
        for (let y = yt - 20; y < yb; y += 7) {
          ctx.strokeStyle = `rgba(194, 69, 47, ${0.55 + random() * 0.35})`;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(x0 - 6, y + 14 + (random() - 0.5) * 4);
          ctx.lineTo(x1 + 6, y - 2 + (random() - 0.5) * 4);
          ctx.stroke();
        }
        ctx.restore();
      }
      // Hatching down the shaded side.
      for (let y = yt + 10; y < yb; y += 9) {
        ctx.strokeStyle = `rgba(42, 38, 34, ${0.35 + random() * 0.2})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x1 - (x1 - x0) * 0.42, y + 6);
        ctx.lineTo(x1 - 2, y - 4);
        ctx.stroke();
      }
      const edgePts = (x, lean2) => {
        const pts = [];
        for (let i = 0; i <= 18; i++) {
          const t = i / 18;
          pts.push([x + lean2 * (1 - t), yt + (yb - yt) * t]);
        }
        return pts;
      };
      pencil(ctx, edgePts(x0, lean * k), random, { width: 4, alpha: 0.9, passes: 2, jitter: 2, lift: 0, rgb: '42, 38, 34' });
      pencil(ctx, edgePts(x1, lean * k), random, { width: 4, alpha: 0.9, passes: 2, jitter: 2, lift: 0, rgb: '42, 38, 34' });
      pencil(ctx, [[x0 + lean * k, yt + 6], [x1 + lean * k, yt]], random, { width: 4, alpha: 0.9, passes: 1, jitter: 1, lift: 0, rgb: '42, 38, 34' });
    }
    // Banner: a strip of cloth with a sag, tied at each corner.
    const bl = X(-span + 0.16);
    const br = X(span - 0.16);
    const sag = 0.1 * k;
    const topPts = [];
    const botPts = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const x = bl + (br - bl) * t;
      const s = Math.sin(t * Math.PI);
      topPts.push([x, Y(bannerTop) + s * sag * 0.6]);
      botPts.push([x, Y(bannerBottom) + s * sag + Math.sin(t * 31) * 1.5]);
    }
    ctx.fillStyle = '#f8f2e4';
    ctx.beginPath();
    topPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    for (let i = botPts.length - 1; i >= 0; i--) ctx.lineTo(botPts[i][0], botPts[i][1]);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.clip();
    // A light wash on the cloth and hatching in its folds.
    ctx.fillStyle = finish ? 'rgba(194, 69, 47, 0.12)' : 'rgba(201, 162, 75, 0.16)';
    ctx.fillRect(bl, Y(bannerTop) - 10, br - bl, (bannerTop - bannerBottom) * k + 30);
    for (const fx of [0.12, 0.88]) {
      for (let i = 0; i < 6; i++) {
        const x = bl + (br - bl) * fx + (i - 3) * 6;
        ctx.strokeStyle = 'rgba(42, 38, 34, 0.25)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, Y(bannerTop) + 8);
        ctx.lineTo(x + 10, Y(bannerBottom) - 4);
        ctx.stroke();
      }
    }
    if (finish) {
      // A chequered hem.
      const sq = 0.13 * k;
      for (let i = 0; bl + i * sq < br; i++) {
        if (i % 2) continue;
        ctx.fillStyle = 'rgba(42, 38, 34, 0.75)';
        ctx.fillRect(bl + i * sq, Y(bannerTop) + 2, sq, sq * 0.8);
      }
    }
    ctx.restore();
    pencil(ctx, topPts, random, { width: 4, alpha: 0.9, passes: 2, jitter: 1.6, lift: 0, rgb: '42, 38, 34' });
    pencil(ctx, botPts, random, { width: 4, alpha: 0.9, passes: 2, jitter: 1.6, lift: 0.2, rgb: '42, 38, 34' });
    pencil(ctx, [topPts[0], botPts[0]], random, { width: 4, alpha: 0.9, passes: 2, jitter: 1.2, lift: 0, rgb: '42, 38, 34' });
    pencil(ctx, [topPts[24], botPts[24]], random, { width: 4, alpha: 0.9, passes: 2, jitter: 1.2, lift: 0, rgb: '42, 38, 34' });
    // Ties round the stakes.
    for (const [x, y] of [topPts[0], botPts[0], topPts[24], botPts[24]]) {
      const dir = x < W / 2 ? -1 : 1;
      for (let i = 0; i < 2; i++) {
        pencil(ctx, [[x, y - 4 + i * 7], [x + dir * 0.2 * k, y - 8 + i * 7]], random, { width: 3, alpha: 0.8, passes: 1, jitter: 1, lift: 0, rgb: '42, 38, 34' });
      }
    }
    // The word, by hand.
    const size = Math.round((bannerTop - bannerBottom) * k * 0.78);
    ctx.font = `${size}px "Reenie Beanie", "Kalam", cursive`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = finish ? PALETTE.pencil : PALETTE.ink;
    ctx.fillText(text, W / 2, Y((bannerTop + bannerBottom) / 2) + sag * 0.6);
  });
  return { texture: tex, height: H / k };
}

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  PIXEL_RATIO.value = pixelRatio;

  const scene = new THREE.Scene();
  scene.background = col(PALETTE.sky);
  const sky = createSky({ horizon: PALETTE.sky });
  scene.add(sky.group);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.3, 1200);
  const look = new THREE.Vector3();
  scene.add(new THREE.HemisphereLight(0xfff6e6, 0x8d7f68, 2.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 1.5);
  sun.position.set(-0.5, 1, 0.35);
  scene.add(sun);

  const root = new THREE.Group();
  scene.add(root);

  const desk = createDesk(PALETTE);
  scene.add(desk.group);

  const rider = createRider();
  scene.add(rider.group);

  const ink = createInk(renderer, { ink: PALETTE.ink, paper: PALETTE.paper });

  // Dust: a small pool of scribbled puffs thrown up by landings and brakes.
  const puffMat = new THREE.SpriteMaterial({ map: puffTexture(), transparent: true, depthWrite: false, opacity: 0, premultipliedAlpha: true });
  const puffs = [];
  for (let i = 0; i < 26; i++) {
    const sprite = new THREE.Sprite(puffMat.clone());
    sprite.renderOrder = 6;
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
      p.size = 0.35 + Math.random() * 0.45;
      p.vx = Math.cos(a) * spread * (0.4 + Math.random());
      p.vz = Math.sin(a) * spread * (0.4 + Math.random());
      p.vy = 1.2 + Math.random() * 1.8;
      p.sprite.position.set(x, y + 0.2, z);
      p.sprite.visible = true;
    }
  }

  const shadowTex = shadowTexture();
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(2.1, 2.1),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.renderOrder = 4;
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
    if (built.water.userData.heights) built.water.userData.heights.dispose();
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
    const tear = tearFor(w);
    mat.uniforms.uBounds.value.set(w.bounds.minX, w.bounds.maxX, w.bounds.minZ, w.bounds.maxZ);
    mat.uniforms.uTear.value.set(tear.inset, tear.amp);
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
    const mat = trailMaterial();
    mat.uniforms.uLength.value = T.length;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  function buildWater(w) {
    const group = new THREE.Group();
    const mat = waterMaterial();
    // The ground heights as a small texture, for the water's shoreline.
    const { nx, nz, cell, minX, minZ } = w.bounds;
    const half16 = new Uint16Array((nx + 1) * (nz + 1));
    for (let i = 0; i < half16.length; i++) half16[i] = THREE.DataUtils.toHalfFloat(w.heights[i]);
    const heights = new THREE.DataTexture(half16, nx + 1, nz + 1, THREE.RedFormat, THREE.HalfFloatType);
    heights.minFilter = THREE.LinearFilter;
    heights.magFilter = THREE.LinearFilter;
    heights.needsUpdate = true;
    mat.uniforms.uHeights.value = heights;
    // Texel centres sit on the grid nodes.
    mat.uniforms.uGrid.value.set(minX - cell / 2, minZ - cell / 2, 1 / ((nx + 1) * cell), 1 / ((nz + 1) * cell));
    group.userData.heights = heights;
    for (const c of w.creeks) {
      const pts = c.points;
      const pos = [];
      const uv = [];
      const along = [];
      const index = [];
      let run = 0;
      for (let i = 0; i < pts.length; i++) {
        if (i > 0) run += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        let tx = b.x - a.x;
        let tz = b.z - a.z;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len;
        tz /= len;
        const half = c.halfWidth * 1.3;
        pos.push(pts[i].x - tz * half, c.level, pts[i].z + tx * half);
        pos.push(pts[i].x + tz * half, c.level, pts[i].z - tx * half);
        uv.push(0, i / (pts.length - 1), 1, i / (pts.length - 1));
        along.push(run, run);
        if (i < pts.length - 1) {
          const o = i * 2;
          index.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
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
    // Rocks: a grey wash, a cool glaze and hatching on the shadow side, and
    // ink on their sharper edges.
    const rockMat = sketchMaterial({
      color: PALETTE.rock,
      shade: PALETTE.shadow,
      paper: PALETTE.paper,
      ink: PALETTE.ink,
      sky: PALETTE.sky,
      hatch: 7,
      edgeWidth: 1.5,
      fogNear: 260,
      fogFar: 900,
    });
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
    const wood = sketchMaterial({
      color: PALETTE.wood,
      shade: PALETTE.shadow,
      paper: PALETTE.paper,
      ink: PALETTE.ink,
      sky: PALETTE.sky,
      hatch: 9,
      edgeWidth: 1.3,
      fogNear: 260,
      fogFar: 900,
    });
    const box = (x, y, z) => addInkEdges(new THREE.BoxGeometry(x, y, z), 20);
    const ink = new THREE.MeshBasicMaterial({ color: PALETTE.ink });

    // Marks drawn on the ground: a quad laid over the trail from s0 to s1,
    // built round its own centre so it pops up in place.
    const decalMat = (map) =>
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -6,
        polygonOffsetUnits: -6,
      });
    const decal = (s0, s1, half, mat, order = s1) => {
      const c = at((s0 + s1) / 2);
      const cy = w.groundAt(c.x, c.z);
      const pos = [];
      const uv = [];
      for (let k = 0; k < 2; k++) {
        const p = at(k === 0 ? s0 : s1);
        for (const side of [-1, 1]) {
          const x = p.x - p.tz * side * half;
          const z = p.z + p.tx * side * half;
          pos.push(x - c.x, w.groundAt(x, z) + 0.08 - cy, z - c.z);
          uv.push(side > 0 ? 1 : 0, k);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex([0, 2, 1, 1, 2, 3]);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(c.x, cy, c.z);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      group.add(mesh);
      popItems.push({ object: mesh, delay: 0, order, baseY: cy });
      return mesh;
    };
    // A red pencil arrow on the ground, pointing at what is coming.
    const arrowMat = decalMat(arrowTexture());
    const arrow = (s) => decal(s - 2.6, s, 1.1, arrowMat);

    for (const b of w.bridges) {
      const mid = at((b.s0 + b.s1) / 2);
      const len = b.s1 - b.s0 + 1.5;
      const bridge = new THREE.Group();
      bridge.position.set(mid.x, b.deck - 0.12, mid.z);
      bridge.rotation.y = Math.atan2(mid.tx, mid.tz);
      const deck = new THREE.Mesh(box(b.halfWidth * 2, 0.24, len), wood);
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
      const kc = at(j.s - run / 2);
      kicker.position.set(kc.x, kc.y, kc.z);
      const plankGeo = box(w.halfWidth * 2 - 0.2, 0.09, run / 6 - 0.12);
      for (let k = 0; k < 6; k++) {
        const s = j.s - run + ((k + 0.5) * run) / 6;
        const p = at(s);
        const slope = Math.atan2(at(s + 0.7).y - at(s - 0.7).y, 1.4);
        const plank = new THREE.Mesh(plankGeo, wood);
        plank.position.set(p.x - kc.x, p.y + 0.06 - kc.y, p.z - kc.z);
        plank.rotation.set(-slope, Math.atan2(p.tx, p.tz), 0, 'YXZ');
        kicker.add(plank);
      }
      group.add(kicker);
      popItems.push({ object: kicker, delay: 0.2, order: j.s, baseY: kc.y });
      arrow(j.s - run - 5);
    }
    for (const d of w.features.drops) arrow(d.s - 7);
    for (const c of w.creeks) if (!c.bridged) arrow(c.s - 9);

    // Gates are drawn on a card standing across the trail, like the trees.
    const gate = (s, text, finish) => {
      const p = at(s);
      const span = w.halfWidth + 0.5;
      const width = span * 2 + 1.2;
      const top = 3.6;
      const below = 2.6;
      const { texture } = gateTexture(text, finish, { width, top, below });
      const geo = new THREE.PlaneGeometry(width, top + below);
      geo.translate(0, (top - below) / 2, 0);
      const card = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5, side: THREE.DoubleSide }),
      );
      // Face the rider coming up the trail.
      card.rotation.y = Math.atan2(p.tx, p.tz) + Math.PI;
      card.userData.facing = card.rotation.y;
      const g = new THREE.Group();
      g.position.set(p.x, p.y, p.z);
      g.add(card);
      group.add(g);
      popItems.push({ object: g, delay: 0, order: s, baseY: p.y });
      return { ...p, s, banner: card };
    };
    const startS = Math.min(11, T.length * 0.05);
    gate(startS, 'START', false);
    decal(startS - 0.5, startS + 0.5, w.halfWidth * 0.95, decalMat(startLineTexture()), startS);
    const fin = gate(T.length - 0.5, 'FINISH', true);
    finishBanner = fin.banner;
    // A red pencil cross on the ground at the finish.
    decal(T.length - 3.6, T.length - 0.2, 1.7, decalMat(crossTexture()), T.length);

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
    desk.build(w);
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
    desk.setRise(state.rise);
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
      sky.tick(time);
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
        p.sprite.scale.setScalar(p.size * (0.6 + t * 1.2));
        p.sprite.material.opacity = Math.pow(1 - t, 1.5) * 0.7;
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
