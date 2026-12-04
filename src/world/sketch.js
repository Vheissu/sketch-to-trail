// Shared drawing marks for the 3D page: value noise, the fade into the sky,
// pencil hatching that keeps a pencil's spacing at any distance, the torn
// edge of the page, and a material for solid things (rocks, planks, the
// pencil on the desk) that paints them with a wash, hatches the side away
// from the light and inks their hard edges.

import * as THREE from 'three';

export const NOISE_GLSL = /* glsl */ `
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

export const FOG_GLSL = /* glsl */ `
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uSky;
vec3 applyFade(vec3 col, vec3 world) {
  float d = length(world - cameraPosition);
  return mix(col, uSky, smoothstep(uFogNear, uFogFar, d) * 0.9);
}
`;

// Pencil hatching. The spacing is picked from the screen-space rate of the
// coordinate, in octaves: as a surface recedes, every other line lifts off,
// so the strokes stay about a pencil apart and a pixel or two wide instead
// of closing into a grey band. Past maxOct octaves the hatching drops out.
// Each line is broken into strokes with ends, so it reads as hand hatching.
export const HATCH_GLSL = /* glsl */ `
uniform float uPx;
float strokeMask(float pos, float along, float k, float seed) {
  float n = vnoise(vec2(along * 1.6 * k + pos * 0.37, pos * 1.31 + seed));
  return smoothstep(0.36, 0.46, n);
}
float hatchLines(float coord, float along, float spacingPx, float widthPx, float maxOct, float seed) {
  spacingPx *= uPx;
  widthPx *= uPx;
  float fw = max(fwidth(coord), 1e-5);
  float lod = log2(fw * spacingPx);
  float L = max(-3.0, floor(lod));
  float t = clamp(lod - L, 0.0, 1.0);
  float k0 = exp2(-L);
  float c0 = coord * k0;
  float w0 = fw * k0 * widthPx;
  float d0 = abs(fract(c0 + 0.5) - 0.5);
  float id0 = floor(c0 + 0.5);
  float l0 = 1.0 - smoothstep(w0 * 0.5, w0 * 0.5 + fw * k0 * uPx, d0);
  float c1 = c0 * 0.5;
  float w1 = w0 * 0.5;
  float d1 = abs(fract(c1 + 0.5) - 0.5);
  float l1 = 1.0 - smoothstep(w1 * 0.5, w1 * 0.5 + fw * k0 * 0.5 * uPx, d1);
  // Odd lines of this octave fade out as the next octave takes over.
  float odd = mod(id0, 2.0);
  float line = mix(l0, max(l1, l0 * (1.0 - t)), odd);
  // Break each line into strokes. The breaks are keyed to the line's place
  // in the world and blended across octaves, so they hold still as the
  // spacing changes with distance.
  float pos = id0 * exp2(L);
  float m = mix(strokeMask(pos, along, k0, seed), strokeMask(pos, along, k0 * 0.5, seed), t);
  line *= m;
  // Fade out the whole set with distance.
  line *= 1.0 - smoothstep(maxOct - 1.0, maxOct, lod);
  return line;
}
`;

// The torn edge of the page. The same sum of sines runs here and in the
// shaders, so the paper's discard edge and the meshes that hang from it
// agree. Each side k gets its own phase.
const TEAR = [
  [0.5, 0.031, 1.7],
  [0.3, 0.083, 4.1],
  [0.2, 0.19, 2.3],
  [0.12, 0.47, 5.9],
  [0.07, 1.13, 0.7],
];
/**
 * Device pixels per CSS pixel, shared by every material that draws lines,
 * so pencil widths and hatch spacing look the same on a retina screen.
 */
export const PIXEL_RATIO = { value: 1 };

const TEAR_SUM = TEAR.reduce((s, t) => s + t[0], 0);

export function tearAt(t, k, inset, amp) {
  let s = 0;
  for (const [a, f, p] of TEAR) s += a * Math.sin(t * f + k * p);
  return inset + (amp * s) / TEAR_SUM;
}

export const TEAR_GLSL = /* glsl */ `
uniform vec4 uBounds;
uniform vec2 uTear;
float tearAt(float t, float k) {
  float s = ${TEAR.map(([a, f, p]) => `${a.toFixed(3)} * sin(t * ${f.toFixed(3)} + k * ${p.toFixed(3)})`).join(' + ')};
  return uTear.x + uTear.y * s / ${TEAR_SUM.toFixed(3)};
}
// Distance inside the torn edge of the sheet (negative outside).
float tornInside(vec2 p) {
  float dl = p.x - uBounds.x - tearAt(p.y, 1.0);
  float dr = uBounds.y - p.x - tearAt(p.y, 2.0);
  float dn = p.y - uBounds.z - tearAt(p.x, 3.0);
  float ds = uBounds.w - p.y - tearAt(p.x, 4.0);
  return min(min(dl, dr), min(dn, ds));
}
`;

/** Tear sizes for a world: how far in from the mesh edge and how ragged. */
export function tearFor(w) {
  const amp = Math.max(1.4, w.page.d * 0.014);
  return { inset: amp * 1.25 + 0.8, amp };
}

/**
 * The torn outline as a closed loop of points just inside the paper, with
 * the ground height at each, for hanging the edge of the sheet from.
 */
export function tornOutline(w, step = 1.2) {
  const { minX, maxX, minZ, maxZ } = w.bounds;
  const { inset, amp } = tearFor(w);
  const T = (t, k) => tearAt(t, k, inset, amp);
  const inside = (x, z) =>
    Math.min(x - minX - T(z, 1), maxX - x - T(z, 2), z - minZ - T(x, 3), maxZ - z - T(x, 4));
  const pts = [];
  const push = (x, z) => {
    if (inside(x, z) < -0.05) return;
    pts.push({ x, z });
  };
  // Walk the four sides in order (counter-clockwise seen from above).
  for (let x = minX; x <= maxX; x += step) push(x, maxZ - T(x, 4));
  for (let z = maxZ; z >= minZ; z -= step) push(maxX - T(z, 2), z);
  for (let x = maxX; x >= minX; x -= step) push(x, minZ + T(x, 3));
  for (let z = minZ; z <= maxZ; z += step) push(minX + T(z, 1), z);
  return pts.map((p) => ({ ...p, y: w.heightAt(p.x, p.z) }));
}

/**
 * Mark the hard edges of a non-indexed geometry for inking: every triangle
 * gets barycentric coordinates and, for each of its edges, a flag saying
 * whether the faces either side meet at more than minAngle degrees.
 */
export function addInkEdges(source, minAngle = 25) {
  const geo = source.index ? source.toNonIndexed() : source;
  const pos = geo.attributes.position;
  const tri = pos.count / 3;
  const key = (i) => `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
  const normals = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < tri; t++) {
    a.fromBufferAttribute(pos, t * 3);
    b.fromBufferAttribute(pos, t * 3 + 1);
    c.fromBufferAttribute(pos, t * 3 + 2);
    normals.push(new THREE.Vector3().subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize());
  }
  const edges = new Map();
  const edgeKey = (i, j) => {
    const ki = key(i);
    const kj = key(j);
    return ki < kj ? `${ki}|${kj}` : `${kj}|${ki}`;
  };
  for (let t = 0; t < tri; t++) {
    for (let k = 0; k < 3; k++) {
      const e = edgeKey(t * 3 + ((k + 1) % 3), t * 3 + ((k + 2) % 3));
      if (!edges.has(e)) edges.set(e, []);
      edges.get(e).push(t);
    }
  }
  const cos = Math.cos((minAngle * Math.PI) / 180);
  const bary = new Float32Array(pos.count * 3);
  const flag = new Float32Array(pos.count * 3);
  for (let t = 0; t < tri; t++) {
    const f = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const faces = edges.get(edgeKey(t * 3 + ((k + 1) % 3), t * 3 + ((k + 2) % 3)));
      if (faces.length < 2) f[k] = 1;
      else {
        const other = faces[0] === t ? faces[1] : faces[0];
        f[k] = normals[t].dot(normals[other]) < cos ? 1 : 0;
      }
    }
    for (let v = 0; v < 3; v++) {
      const o = (t * 3 + v) * 3;
      bary[o + v] = 1;
      flag[o] = f[0];
      flag[o + 1] = f[1];
      flag[o + 2] = f[2];
    }
  }
  geo.setAttribute('aBary', new THREE.BufferAttribute(bary, 3));
  geo.setAttribute('aEdge', new THREE.BufferAttribute(flag, 3));
  return geo;
}

/**
 * A solid drawn the way the page draws things: an uneven wash of colour,
 * a cooler glaze and pencil hatching on the side away from the light, and
 * ink along the edges marked by addInkEdges. Works on instanced meshes.
 *
 * hatch: hatching strokes per metre at close range.
 */
export function sketchMaterial({
  color,
  shade = '#8f97a3',
  paper = '#f3ead8',
  ink = '#2a2622',
  sky = '#e8dec8',
  edges = true,
  hatch = 6,
  edgeWidth = 1.4,
  fogNear = 200,
  fogFar = 900,
  light = new THREE.Vector3(-0.5, 1, 0.35).normalize(),
} = {}) {
  return new THREE.ShaderMaterial({
    defines: edges ? { USE_EDGES: '' } : {},
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uShade: { value: new THREE.Color(shade) },
      uPaper: { value: new THREE.Color(paper) },
      uInk: { value: new THREE.Color(ink) },
      uSky: { value: new THREE.Color(sky) },
      uLight: { value: light.clone() },
      uHatch: { value: hatch },
      uEdgeWidth: { value: edgeWidth },
      uPx: PIXEL_RATIO,
      uFogNear: { value: fogNear },
      uFogFar: { value: fogFar },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vSeed;
      #ifdef USE_EDGES
      attribute vec3 aBary;
      attribute vec3 aEdge;
      varying vec3 vBary;
      varying vec3 vEdge;
      #endif
      void main() {
        vec4 p = vec4(position, 1.0);
        vec3 origin = vec3(0.0);
        #ifdef USE_INSTANCING
        p = instanceMatrix * p;
        origin = instanceMatrix[3].xyz;
        #endif
        vec4 w = modelMatrix * p;
        vWorld = w.xyz;
        vSeed = fract(sin(dot(origin.xz, vec2(12.9898, 78.233))) * 43758.5453);
        #ifdef USE_EDGES
        vBary = aBary;
        vEdge = aEdge;
        #endif
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uShade;
      uniform vec3 uPaper;
      uniform vec3 uInk;
      uniform vec3 uLight;
      uniform float uHatch;
      uniform float uEdgeWidth;
      varying vec3 vWorld;
      varying float vSeed;
      #ifdef USE_EDGES
      varying vec3 vBary;
      varying vec3 vEdge;
      #endif
      ${NOISE_GLSL}
      ${FOG_GLSL}
      ${HATCH_GLSL}
      void main() {
        // Facet normal from the screen-space change in position, so flat
        // faces stay flat whatever the instance scale.
        vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float ndl = dot(N, uLight);
        // Two tones with a wandering edge between them.
        vec2 q = vWorld.xz * 1.1 + vWorld.y * 0.8 + vSeed * 17.0;
        float wander = vnoise(q * 1.7) - 0.5;
        float lit = smoothstep(0.6, 0.72, ndl + wander * 0.2);

        // The wash: blotchy, thicker in some places, paper showing in others,
        // and warmer or cooler from one stroke to the next.
        float density = vnoise(q * 1.3) * 0.65 + vnoise(q * 3.7) * 0.35;
        vec3 tint = mix(uColor * vec3(1.06, 1.0, 0.9), uColor * vec3(0.92, 0.98, 1.08), vnoise(q * 0.6 + 5.0));
        vec3 wash = mix(uPaper, tint, clamp(0.25 + 0.85 * density, 0.0, 1.0));
        wash *= 1.0 - 0.08 * (1.0 - smoothstep(0.0, 0.06, abs(density - 0.55)));
        // Brighter where the light hits square on.
        wash = mix(wash, uPaper, smoothstep(0.75, 0.98, ndl) * 0.35);
        // The shadow side gets a second, cooler glaze.
        vec3 glazed = wash * mix(vec3(1.0), uShade, 0.75);
        vec3 col = mix(glazed, wash, lit);

        // Hatching on the shadow side, cross-hatched where it is darkest.
        float h1c = dot(vWorld, vec3(0.62, 0.78, -0.35)) * uHatch;
        float h2c = dot(vWorld, vec3(-0.55, 0.6, 0.58)) * uHatch;
        float along1 = dot(vWorld, vec3(0.35, -0.2, 0.9)) * uHatch;
        float along2 = dot(vWorld, vec3(0.6, 0.2, 0.5)) * uHatch;
        float h1 = hatchLines(h1c, along1, 6.0, 1.1, 4.0, vSeed * 9.0);
        float h2 = hatchLines(h2c, along2, 7.0, 1.0, 3.5, vSeed * 5.0 + 3.0);
        float need = 1.0 - lit;
        float deep = 1.0 - smoothstep(0.22, 0.4, ndl);
        col = mix(col, uInk, h1 * need * 0.6 + h2 * deep * 0.45);

        #ifdef USE_EDGES
        // Ink on the hard edges, a steady pencil width at any distance and
        // gone once the faces are too small to draw.
        vec3 bw = fwidth(vBary) * uPx;
        vec3 e = 1.0 - smoothstep(bw * uEdgeWidth * 0.5, bw * (uEdgeWidth * 0.5 + 1.0), vBary);
        float edge = max(max(e.x * vEdge.x, e.y * vEdge.y), e.z * vEdge.z);
        edge *= 1.0 - smoothstep(0.12, 0.3, max(max(bw.x, bw.y), bw.z) / uPx);
        edge *= 0.7 + 0.3 * vnoise(vWorld.xz * 3.0 + vWorld.y * 2.0);
        col = mix(col, uInk, edge * 0.85);
        #endif

        gl_FragColor = vec4(applyFade(col, vWorld), 1.0);
      }
    `,
  });
}

// ---- canvas marks ----------------------------------------------------

/** Wobbly pencil stroke through a list of points, drawn twice like a sketch. */
export function pencil(ctx, pts, random, { width = 2, alpha = 0.6, passes = 2, jitter = 1.4, lift = 0.12, rgb = '74, 68, 60' } = {}) {
  for (let pass = 0; pass < passes; pass++) {
    ctx.lineWidth = width * (pass === 0 ? 1 : 0.7);
    ctx.strokeStyle = `rgba(${rgb}, ${alpha * (pass === 0 ? 1 : 0.55)})`;
    ctx.beginPath();
    let down = false;
    for (let i = 0; i < pts.length; i++) {
      // Lift the pencil now and then, so the outline is not a closed loop.
      if (random() < lift * 0.08) {
        down = false;
        continue;
      }
      const x = pts[i][0] + (random() - 0.5) * jitter * (pass + 1);
      const y = pts[i][1] + (random() - 0.5) * jitter * (pass + 1);
      if (!down) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      down = true;
    }
    ctx.stroke();
  }
}

