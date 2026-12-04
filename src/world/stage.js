// The 3D side of the demo: a sketchbook page that can lie flat as a photo
// and rise into hatched, washed hills. Everything here is drawn in raw sRGB
// so the colours match the paper and pencil of the 2D screens.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeNoise } from '../util/noise.js';
import { createRider } from './rider.js';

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
      uFogNear: { value: 140 },
      uFogFar: { value: 420 },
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
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying vec2 vPage;
      varying float vH;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      void main() {
        vec2 uv = vPage;
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        float grain = vnoise(vWorld.xz * 5.0) * 0.6 + vnoise(vWorld.xz * 19.0) * 0.4;
        vec3 paper = uPaper * (0.955 + 0.075 * grain);
        vec3 photo = mix(paper, texture2D(uPhoto, vec2(uv.x, 1.0 - uv.y)).rgb, inside);

        // Uneven watercolour washes, banded by height with a wandering edge.
        float warp = fbm(vWorld.xz * 0.045 + 3.0);
        float band = vH + (warp - 0.5) * 11.0;
        float t1 = smoothstep(-5.0, 1.5, band);
        float t2 = smoothstep(3.0, 9.5, band);
        vec3 washLow = vec3(0.63, 0.73, 0.51);
        vec3 washMid = vec3(0.83, 0.77, 0.52);
        vec3 washHigh = vec3(0.80, 0.64, 0.52);
        vec3 wash = mix(mix(washLow, washMid, t1), washHigh, t2);
        float density = 0.5 + 0.5 * fbm(vWorld.xz * 0.085 + 11.0);
        vec3 painted = mix(paper, wash, 0.66 * density);
        // Pigment gathers at the edge of each wash.
        float rim = smoothstep(0.02, 0.1, t1) * (1.0 - smoothstep(0.1, 0.34, t1)) + smoothstep(0.02, 0.1, t2) * (1.0 - smoothstep(0.1, 0.34, t2));
        painted -= rim * 0.055;

        float slope = 1.0 - vNormalW.y;
        painted *= 1.0 - slope * 0.42;

        float dist = length(vWorld - cameraPosition);
        float near = 1.0 - smoothstep(45.0, 150.0, dist);

        // Loose graphite contours.
        float ch = vH / 3.6 + (warp - 0.5) * 0.9;
        float cw = clamp(fwidth(ch), 0.004, 0.05);
        float contour = 1.0 - smoothstep(0.018, 0.018 + cw, abs(fract(ch) - 0.5));
        painted = mix(painted, uInk, contour * 0.24 * near);

        // Hatching on the hillsides, cross-hatched where it is steep.
        float h1 = dot(vWorld.xz, vec2(0.7071, 0.7071)) * 1.15 + fbm(vWorld.xz * 0.22) * 2.2;
        float h2 = dot(vWorld.xz, vec2(-0.7071, 0.7071)) * 1.15 + fbm(vWorld.xz * 0.22 + 9.0) * 2.2;
        float w1 = clamp(fwidth(h1), 0.01, 0.1);
        float w2 = clamp(fwidth(h2), 0.01, 0.1);
        float hatchA = (1.0 - smoothstep(0.1, 0.1 + w1, abs(fract(h1) - 0.5))) * smoothstep(0.035, 0.16, slope);
        float hatchB = (1.0 - smoothstep(0.1, 0.1 + w2, abs(fract(h2) - 0.5))) * smoothstep(0.16, 0.34, slope);
        painted = mix(painted, uInk, max(hatchA, hatchB) * 0.3 * near);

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
      uFogNear: { value: 140 },
      uFogFar: { value: 420 },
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
        vec3 p = aCentre + aOffset * mix(0.16, 1.0, uInk);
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
        float fine = vnoise(vWorld.xz * 4.5);
        // The traced route: a red pencil line with a little tooth.
        vec3 pencil = mix(uPencil, vec3(0.93, 0.9, 0.84), 0.22) * (0.84 + 0.26 * grain);
        pencil = mix(pencil, vec3(0.93, 0.9, 0.84), step(0.86, fine) * 0.35);
        // The trail: packed dirt with an inked edge and a worn line down the middle.
        vec3 dirt = mix(uDirt, uDirt * 0.8, grain);
        float edge = smoothstep(0.76, 0.98, across + (fine - 0.5) * 0.045);
        vec3 trail = mix(dirt, uInkColor, edge * 0.9);
        trail = mix(trail, uInkColor, (1.0 - smoothstep(0.0, 0.16, across)) * 0.22);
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
      uFogNear: { value: 140 },
      uFogFar: { value: 420 },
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
      uFogFar: { value: 420 },
      uPage: { value: new THREE.Vector2(1, 1) },
      uMargin: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vWorld = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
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
        float grain = vnoise(vWorld.xz * 0.22) * 0.6 + vnoise(vWorld.xz * 0.9) * 0.4;
        vec3 c = uDesk * (0.965 + 0.06 * grain);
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

function labelTexture(text, { size = 96, font = 'Reenie Beanie', rotate = -0.03 } = {}) {
  const pad = 28;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const fontSpec = `${size}px "${font}", "Kalam", cursive`;
  ctx.font = fontSpec;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = size + pad * 1.5;
  canvas.width = w;
  canvas.height = h;
  ctx.font = fontSpec;
  ctx.textBaseline = 'middle';
  // A torn paper tag with a pencil outline.
  ctx.fillStyle = PALETTE.paper;
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, w - 8, h - 8, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = PALETTE.ink;
  ctx.save();
  ctx.translate(w / 2, h / 2 + size * 0.04);
  ctx.rotate(rotate);
  ctx.fillText(text, 0, 0);
  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return { texture: tex, aspect: w / h };
}

function bannerTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = PALETTE.paper;
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, 502, 118);
  ctx.fillStyle = PALETTE.ink;
  ctx.font = '700 78px "Kalam", cursive';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

function treeGeometry() {
  const parts = [];
  const paint = (geo, hex) => {
    const c = col(hex);
    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  };
  const trunk = new THREE.CylinderGeometry(0.16, 0.24, 1.5, 6);
  trunk.translate(0, 0.75, 0);
  parts.push(paint(trunk, '#7a6650'));
  const tiers = [
    [1.25, 1.9, 1.3],
    [0.98, 1.7, 2.4],
    [0.66, 1.5, 3.4],
  ];
  for (const [r, h, y] of tiers) {
    const cone = new THREE.ConeGeometry(r, h, 7);
    cone.translate(0, y + h / 2 - 0.5, 0);
    parts.push(paint(cone, y > 3 ? '#5f7f52' : '#4f6b45'));
  }
  const merged = mergeGeometries(parts.map((g) => g.toNonIndexed()));
  merged.computeVertexNormals();
  return merged;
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

function inkEdges(mesh, color = PALETTE.ink) {
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry, 30),
    new THREE.LineBasicMaterial({ color }),
  );
  mesh.add(edges);
  return edges;
}

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const scene = new THREE.Scene();
  scene.background = col(PALETTE.sky);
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
    const dummy = new THREE.Object3D();

    const treeGeo = treeGeometry();
    const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const treeHull = new THREE.MeshBasicMaterial({ color: PALETTE.ink, side: THREE.BackSide });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, Math.max(1, w.props.trees.length));
    const treesOutline = new THREE.InstancedMesh(treeGeo, treeHull, Math.max(1, w.props.trees.length));
    const rockGeo = rockGeometry(w.seed);
    const rockMat = new THREE.MeshLambertMaterial({ color: PALETTE.rock });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, Math.max(1, w.props.rocks.length));
    const rocksOutline = new THREE.InstancedMesh(rockGeo, treeHull, Math.max(1, w.props.rocks.length));
    for (const mesh of [trees, treesOutline, rocks, rocksOutline]) {
      mesh.frustumCulled = false;
      group.add(mesh);
    }

    const place = (list, mesh, outline, kind) => {
      list.forEach((p, i) => {
        const y = w.heightAt(p.x, p.z) - 0.05;
        const scale = kind === 'rock' ? [p.scale * 1.15, p.scale * 0.8, p.scale] : [p.scale, p.scale, p.scale];
        popItems.push({ mesh, outline, index: i, x: p.x, y, z: p.z, rot: p.rot, scale, delay: 0, order: p.s });
      });
    };
    place(w.props.trees, trees, treesOutline, 'tree');
    place(w.props.rocks, rocks, rocksOutline, 'rock');

    const T = w.trail;
    const at = (s) => {
      const i = Math.min(T.n - 1, Math.max(0, Math.round(s / T.ds)));
      return { i, x: T.x[i], z: T.z[i], tx: T.tx[i], tz: T.tz[i], y: T.h[i] };
    };
    const wood = new THREE.MeshLambertMaterial({ color: PALETTE.wood });
    const ink = new THREE.MeshBasicMaterial({ color: PALETTE.ink });
    const red = new THREE.MeshBasicMaterial({ color: PALETTE.pencil });

    const pole = (x, y, z, h, mat = ink, r = 0.07) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 6), mat);
      m.position.set(x, y + h / 2, z);
      return m;
    };

    for (const b of w.bridges) {
      const mid = at((b.s0 + b.s1) / 2);
      const len = b.s1 - b.s0 + 1.5;
      const bridge = new THREE.Group();
      bridge.position.set(mid.x, b.deck - 0.12, mid.z);
      bridge.rotation.y = Math.atan2(mid.tx, mid.tz);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(b.halfWidth * 2, 0.24, len), wood);
      inkEdges(deck);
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
      const p = at(j.s);
      for (const side of [-1, 1]) {
        const x = p.x - p.tz * side * (w.halfWidth + 0.35);
        const z = p.z + p.tx * side * (w.halfWidth + 0.35);
        const y = w.heightAt(x, z);
        const flag = new THREE.Group();
        flag.add(pole(x, y, z, 2.3));
        const cloth = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 2.25, 0),
          new THREE.Vector3(0, 1.75, 0),
          new THREE.Vector3(0.75, 2.0, 0),
        ]), new THREE.MeshBasicMaterial({ color: PALETTE.pencil, side: THREE.DoubleSide }));
        cloth.position.set(x, y, z);
        cloth.rotation.y = Math.atan2(p.tx, p.tz) - Math.PI / 2;
        flag.add(cloth);
        group.add(flag);
        popItems.push({ object: flag, delay: 0.3, order: j.s, baseY: 0 });
      }
    }

    const gate = (s, text, red2) => {
      const p = at(s);
      const g = new THREE.Group();
      const span = w.halfWidth + 0.5;
      for (const side of [-1, 1]) {
        const x = p.x - p.tz * side * span;
        const z = p.z + p.tx * side * span;
        g.add(pole(x, w.heightAt(x, z), z, 3.3, red2 ? red : ink, 0.09));
      }
      const banner = new THREE.Mesh(
        new THREE.PlaneGeometry(span * 2, 0.9),
        new THREE.MeshBasicMaterial({ map: bannerTexture(text), side: THREE.DoubleSide }),
      );
      banner.position.set(p.x, p.y + 2.75, p.z);
      banner.rotation.y = Math.atan2(p.tx, p.tz) + Math.PI;
      g.add(banner);
      group.add(g);
      popItems.push({ object: g, delay: 0, order: s, baseY: 0 });
      return p;
    };
    gate(0.5, 'START', false);
    const fin = gate(T.length - 0.5, 'FINISH', true);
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

    // Handwritten tags above each landmark, as if pinned to the page.
    const labels = [];
    for (const lm of w.course.landmarks || []) {
      const p = at(lm.t * T.length);
      const { texture, aspect } = labelTexture(lm.label);
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0 }),
      );
      const heightM = 2.3;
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
        dummy.scale.multiplyScalar(1.09);
        dummy.updateMatrix();
        item.outline.setMatrixAt(item.index, dummy.matrix);
      } else if (item.object) {
        item.object.scale.setScalar(Math.max(0.0001, e));
        item.object.position.y = item.baseY * rise;
      }
    }
    for (const mesh of [built.trees, built.treesOutline, built.rocks, built.rocksOutline]) {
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
      treesOutline: props.group.children[1],
      rocks: props.group.children[2],
      rocksOutline: props.group.children[3],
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
    },
    resize(width, height) {
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    render() {
      renderer.render(scene, camera);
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
