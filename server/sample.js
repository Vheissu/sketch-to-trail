// The bundled sample: one hand-drawn trail that ships with the app so the
// whole flow (sketch in, course out, ride it) works with no API key and no
// uploaded photo.
//
// The route below is the source of truth for both the course and the sketch
// image, so the picture always matches the ride.

import { normaliseCourse, validateCourse, buildPath } from '../shared/course.js';

export const SAMPLE_ID = 'sample-switchback-creek';
export const SAMPLE_ASPECT = 1.45;
export const SAMPLE_SIZE = { width: 1450, height: 1000 };

// Normalised page coordinates, y down, in ride order.
const ROUTE = [
  [0.10, 0.12], [0.20, 0.16], [0.32, 0.20], [0.45, 0.23], [0.58, 0.25], [0.70, 0.27], [0.80, 0.29],
  [0.86, 0.34], [0.82, 0.40], [0.72, 0.42], [0.60, 0.43], [0.48, 0.44], [0.36, 0.45], [0.26, 0.47],
  [0.19, 0.52], [0.24, 0.58], [0.34, 0.60], [0.46, 0.61], [0.58, 0.62], [0.70, 0.64], [0.80, 0.68],
  [0.86, 0.76], [0.88, 0.86],
].map(([x, y]) => ({ x, y }));

// x/y is the spot on the trail the feature refers to; lx/ly is where the word
// is written on the page.
const LANDMARKS = [
  { type: 'rock', label: 'rock garden', x: 0.20, y: 0.16, lx: 0.14, ly: 0.08 },
  { type: 'viewpoint', label: 'lookout', x: 0.45, y: 0.23, lx: 0.43, ly: 0.14 },
  { type: 'hairpin', label: 'hairpin', x: 0.86, y: 0.34, lx: 0.93, ly: 0.30 },
  { type: 'creek', label: 'creek', x: 0.48, y: 0.44, lx: 0.49, ly: 0.36 },
  { type: 'hairpin', label: 'switchback', x: 0.19, y: 0.52, lx: 0.08, ly: 0.47 },
  { type: 'bridge', label: 'bridge', x: 0.34, y: 0.60, lx: 0.31, ly: 0.69 },
  { type: 'jump', label: 'tabletop', x: 0.70, y: 0.64, lx: 0.72, ly: 0.55 },
  { type: 'tree', label: 'pines', x: 0.86, y: 0.76, lx: 0.94, ly: 0.72 },
];

const RAW = {
  id: SAMPLE_ID,
  title: 'Switchback Creek',
  notes: 'Two switchbacks, a creek crossing on the middle leg and a tabletop before the finish.',
  aspect: SAMPLE_ASPECT,
  route: ROUTE,
  start: { x: 0.10, y: 0.12 },
  finish: { x: 0.88, y: 0.86 },
  landmarks: LANDMARKS,
};

const clone = (value) => JSON.parse(JSON.stringify(value));

/** A fresh copy of the sample course, normalised and checked. */
export function sampleCourse() {
  const { course, warnings, errors } = normaliseCourse(clone(RAW), {
    aspect: SAMPLE_ASPECT,
    source: 'sample',
  });
  if (!course) throw new Error(`The bundled sample is broken: ${errors[0]?.message || 'no route'}`);
  const check = validateCourse(course);
  if (!check.ok) throw new Error(`The bundled sample is not rideable: ${check.errors[0].message}`);
  return { course, warnings: [...warnings, ...check.warnings] };
}

/** The payload for GET /api/sample and POST /api/interpret { sample: true }. */
export function samplePayload() {
  const { course, warnings } = sampleCourse();
  return {
    course,
    warnings,
    source: 'sample',
    sketch: {
      mimeType: 'image/svg+xml',
      width: SAMPLE_SIZE.width,
      height: SAMPLE_SIZE.height,
      aspect: SAMPLE_ASPECT,
      dataUrl: sampleSketchDataUrl(),
    },
  };
}

// ---------------------------------------------------------------------------
// The sketch image
// ---------------------------------------------------------------------------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const px = (x) => (x * SAMPLE_SIZE.width).toFixed(1);
const py = (y) => (y * SAMPLE_SIZE.height).toFixed(1);

/** A wobbly pencil line through the rideable path, as SVG path data. */
function routePathD() {
  const { course } = sampleCourse();
  const path = buildPath(course);
  const wobble = rng(20261204);
  const parts = [];
  const stride = Math.max(1, Math.round(path.n / 220));
  let phase = wobble() * 6.28;
  for (let i = 0; i <= path.n; i += stride) {
    // Smooth drift rather than per-point noise, so it reads as one shaky hand.
    phase += 0.35;
    const drift = Math.sin(phase) * 0.0022 + Math.sin(phase * 2.7) * 0.0011;
    const x = path.x[i] / path.aspect;
    const y = path.y[i];
    const nx = -Math.sin(path.heading[i]);
    const ny = Math.cos(path.heading[i]);
    parts.push(`${i === 0 ? 'M' : 'L'}${px(x + nx * drift)} ${py(y + ny * drift)}`);
  }
  const last = path.n;
  parts.push(`L${px(path.x[last] / path.aspect)} ${py(path.y[last])}`);
  return parts.join(' ');
}

function labelText(text, x, y, rotate, size = 30) {
  return `<text x="${px(x)}" y="${py(y)}" font-size="${size}" transform="rotate(${rotate} ${px(x)} ${py(y)})" class="hand">${text}</text>`;
}

function glyph(type, x, y) {
  const cx = x * SAMPLE_SIZE.width;
  const cy = y * SAMPLE_SIZE.height;
  const s = (n) => n.toFixed(1);
  switch (type) {
    case 'creek':
      return `<path d="M${s(cx - 30)} ${s(cy - 16)} q10 -8 20 0 t20 0 M${s(cx - 30)} ${s(cy + 16)} q10 -8 20 0 t20 0" class="mark"/>`;
    case 'bridge':
      return `<path d="M${s(cx - 32)} ${s(cy - 12)} h64 M${s(cx - 32)} ${s(cy + 12)} h64 M${s(cx - 20)} ${s(cy - 12)} v24 M${s(cx + 20)} ${s(cy - 12)} v24" class="mark"/>`;
    case 'jump':
      return `<path d="M${s(cx - 30)} ${s(cy + 10)} l26 -22 l26 22" class="mark"/>`;
    case 'rock':
      return `<path d="M${s(cx - 22)} ${s(cy + 8)} l8 -14 l12 6 l8 -10 l12 18 z" class="mark"/>`;
    case 'tree':
      return `<path d="M${s(cx)} ${s(cy - 22)} l12 20 h-24 z M${s(cx)} ${s(cy - 2)} v12" class="mark"/>`;
    case 'viewpoint':
      return `<path d="M${s(cx - 24)} ${s(cy + 8)} l14 -20 l10 12 l8 -8 l16 16 z" class="mark"/>`;
    case 'drop':
      return `<path d="M${s(cx)} ${s(cy - 18)} v28 m-10 -10 l10 10 l10 -10" class="mark"/>`;
    default:
      return '';
  }
}

/** The sample sketch as an SVG string: paper, pencil trail, marks and words. */
export function sampleSketchSvg() {
  const { course } = sampleCourse();
  const d = routePathD();
  const marks = course.landmarks
    .map((lm, i) => {
      const word = LANDMARKS[i];
      const lx = Number.isFinite(word?.lx) ? word.lx : lm.lx;
      const ly = Number.isFinite(word?.ly) ? word.ly : lm.ly;
      const dx = (lm.t * 0 + 1) * 0; // placeholder to keep the shape obvious
      return [
        `<path d="M${px(lx)} ${py(ly)} L${px(lm.lx)} ${py(lm.ly)}" class="leader"/>`,
        glyph(lm.type, lm.lx, lm.ly),
        labelText(lm.label, lx, ly, ((i * 37) % 11) - 5),
        dx ? '' : '',
      ].join('');
    })
    .join('\n  ');

  const start = course.route[0];
  const finish = course.route[course.route.length - 1];

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SAMPLE_SIZE.width} ${SAMPLE_SIZE.height}" width="${SAMPLE_SIZE.width}" height="${SAMPLE_SIZE.height}" role="img" aria-label="A pencil sketch of a mountain bike trail with two switchbacks">
  <defs>
    <filter id="wobble" x="-2%" y="-2%" width="104%" height="104%">
      <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="7" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="3"/>
    </filter>
    <radialGradient id="vignette" cx="50%" cy="45%" r="75%">
      <stop offset="55%" stop-color="#fffdf7"/>
      <stop offset="100%" stop-color="#efe8d8"/>
    </radialGradient>
  </defs>
  <style>
    .hand { font-family: 'Bradley Hand', 'Segoe Print', 'Comic Sans MS', cursive; fill: #3a3a44; }
    .trail { fill: none; stroke: #26262c; stroke-linecap: round; stroke-linejoin: round; }
    .mark { fill: none; stroke: #4a4a56; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
    .leader { fill: none; stroke: #6b6b78; stroke-width: 2; stroke-dasharray: 5 6; stroke-linecap: round; }
  </style>
  <rect width="100%" height="100%" fill="url(#vignette)"/>
  <g filter="url(#wobble)">
    <path d="${d}" class="trail" stroke-width="7" opacity="0.28"/>
    <path d="${d}" class="trail" stroke-width="4.5" opacity="0.92"/>
    <circle cx="${px(start.x)}" cy="${py(start.y)}" r="16" class="mark" stroke-width="4"/>
    <path d="M${px(finish.x - 0.03)} ${py(finish.y - 0.012)} l40 22 M${px(finish.x - 0.012)} ${py(finish.y - 0.03)} l22 40" class="mark" stroke-width="4"/>
    ${marks}
    ${labelText('START', start.x + 0.005, start.y - 0.035, -4, 34)}
    ${labelText('FINISH', finish.x - 0.085, finish.y + 0.055, 3, 34)}
  </g>
</svg>
`;
}

export function sampleSketchDataUrl() {
  return `data:image/svg+xml;base64,${Buffer.from(sampleSketchSvg(), 'utf8').toString('base64')}`;
}
