// Generates the sketchbook photos that ship with the demo, plus the labelled
// course for each one. Run with: npm run sketches
//
// The route is the source of truth: the picture is drawn from the same path
// samples that go into the course JSON, so the sketch and the ride agree.
//
//   public/sample/sketch.png + course.json   the bundled sample
//   test/fixtures/sketch-*.png + .json       unseen sketches for verification

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildPath, normaliseCourse, validateCourse, applyOperations, diffCourses } from '../shared/course.js';
import { makeNoise } from '../src/util/noise.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

// Routes are in image heights (x runs 0..aspect, y runs 0..1, y down).
const SKETCHES = [
  {
    name: 'sample',
    dir: 'public/sample',
    file: 'sketch',
    jsonFile: 'course',
    width: 1600,
    height: 1100,
    seed: 20261204,
    source: 'sample',
    title: { text: 'Creek Run', x: 0.07, y: 0.075 },
    notes: 'Sweeps along the bottom, two switchbacks, a creek on the middle leg, then the top run to the finish.',
    route: [
      [0.14, 0.84], [0.36, 0.83], [0.6, 0.8], [0.84, 0.78], [1.0, 0.7], [1.04, 0.58], [0.94, 0.48],
      [0.74, 0.47], [0.54, 0.49], [0.38, 0.44], [0.3, 0.34], [0.38, 0.25], [0.58, 0.23], [0.82, 0.25],
      [1.06, 0.21], [1.26, 0.22],
    ],
    landmarks: [
      { type: 'rock', label: 'rocks', t: 0.09, dx: 0.0, dy: -0.1 },
      { type: 'jump', label: 'jump', t: 0.22, dx: 0.02, dy: -0.11 },
      { type: 'hairpin', label: 'hairpin', t: 0.345, dx: 0.1, dy: 0.02 },
      { type: 'creek', label: 'creek', t: 0.5, dx: 0.09, dy: -0.12 },
      { type: 'bridge', label: 'bridge', t: 0.512, dx: 0.1, dy: 0.1 },
      { type: 'hairpin', label: 'hairpin', t: 0.635, dx: -0.13, dy: -0.02 },
      { type: 'drop', label: 'drop', t: 0.76, dx: 0.0, dy: -0.1 },
      { type: 'tree', label: 'trees', t: 0.89, dx: 0.02, dy: 0.11 },
    ],
    creek: { t: 0.5, reach: 0.2 },
    finish: true,
  },
  {
    name: 'sketch-b',
    dir: 'test/fixtures',
    file: 'sketch-b',
    width: 1600,
    height: 1100,
    seed: 77123,
    source: 'fixture',
    title: { text: 'Ridge Loop', x: 0.66, y: 0.95 },
    notes: 'A long diagonal off the ridge, an S-bend, a drop and a switchback before the finish.',
    route: [
      [0.1, 0.12], [0.28, 0.2], [0.46, 0.3], [0.6, 0.42], [0.78, 0.46], [0.96, 0.4], [1.12, 0.48],
      [1.24, 0.58], [1.22, 0.7], [1.08, 0.74], [0.9, 0.7], [0.74, 0.78], [0.6, 0.88], [0.36, 0.9],
    ],
    landmarks: [
      { type: 'ridge', label: 'ridge', t: 0.07, dx: 0.11, dy: -0.04 },
      { type: 'rock', label: 'rock garden', t: 0.2, dx: 0.17, dy: -0.07 },
      { type: 'drop', label: 'drop', t: 0.4, dx: -0.02, dy: 0.12 },
      { type: 'tree', label: 'trees', t: 0.52, dx: 0.03, dy: -0.12 },
      { type: 'hairpin', label: 'switchback', t: 0.66, dx: 0.06, dy: -0.13 },
      { type: 'viewpoint', label: 'lookout', t: 0.9, dx: 0.0, dy: -0.11 },
    ],
    finish: true,
  },
  {
    name: 'sketch-c',
    dir: 'test/fixtures',
    file: 'sketch-c',
    width: 1100,
    height: 1600,
    seed: 4481,
    source: 'fixture',
    title: { text: 'Up the Creek', x: 0.3, y: 0.95 },
    notes: 'Portrait page: creek and bridge first, then a jump and a switchback to the top.',
    route: [
      [0.1, 0.92], [0.12, 0.76], [0.2, 0.62], [0.34, 0.54], [0.48, 0.5], [0.56, 0.4], [0.5, 0.3],
      [0.36, 0.26], [0.22, 0.22], [0.12, 0.14], [0.22, 0.07], [0.4, 0.08], [0.56, 0.12],
    ],
    landmarks: [
      { type: 'creek', label: 'creek', t: 0.29, dx: 0.11, dy: -0.05 },
      { type: 'bridge', label: 'bridge', t: 0.3, dx: 0.1, dy: 0.07 },
      { type: 'jump', label: 'jump', t: 0.5, dx: 0.1, dy: 0.06 },
      { type: 'hairpin', label: 'hairpin', t: 0.74, dx: -0.02, dy: -0.1 },
    ],
    creek: { t: 0.29, reach: 0.17 },
    finish: true,
  },
  {
    name: 'sketch-d',
    dir: 'test/fixtures',
    file: 'sketch-d',
    width: 1600,
    height: 1100,
    seed: 9090,
    source: 'fixture',
    title: null,
    route: [[0.1, 0.3], [0.34, 0.36], [0.62, 0.3], [0.92, 0.34]],
    extraRoutes: [[[0.14, 0.72], [0.44, 0.66], [0.7, 0.74], [0.9, 0.7]]],
    landmarks: [],
    finish: false,
    ambiguous: {
      problems: ['There are two separate trails; draw one continuous line from start to finish.', 'There is no finish mark.'],
    },
  },
];

const WASHES = [
  { color: '#8fae6a', rim: '#5f7f46' },
  { color: '#d8bb6a', rim: '#a8842f' },
  { color: '#cf9a72', rim: '#9c6238' },
  { color: '#a9c4a0', rim: '#6f8f68' },
  { color: '#e0cf9a', rim: '#b39a52' },
];

function buildScene(spec) {
  const { width: w, height: h } = spec;
  const aspect = w / h;
  const { random, noise } = makeNoise(spec.seed);
  const route = spec.route.map(([x, y]) => ({ x: x / aspect, y }));
  const path = buildPath({ aspect, route });
  if (path.empty) throw new Error(`${spec.name}: empty route`);
  const px = (x, y) => [x * h, y * h];
  const toPx = (p) => px(p.x, p.y);

  const samples = 260;
  const routePx = [];
  const tmp = {};
  for (let i = 0; i <= samples; i++) {
    path.at((path.length * i) / samples, tmp);
    routePx.push(toPx(tmp));
  }
  const routeJson = [];
  for (let i = 0; i <= 32; i++) {
    path.at((path.length * i) / 32, tmp);
    routeJson.push({ x: Math.round((tmp.x / aspect) * 10000) / 10000, y: Math.round(tmp.y * 10000) / 10000 });
  }

  const distToRoute = (x, y) => path.project(x, y).dist;
  const extraPaths = (spec.extraRoutes || []).map((r) => buildPath({ aspect, route: r.map(([x, y]) => ({ x: x / aspect, y })) }));
  const distToAnyRoute = (x, y) => Math.min(distToRoute(x, y), ...extraPaths.map((p) => p.project(x, y).dist));

  const landmarks = (spec.landmarks || []).map((lm) => {
    const at = path.at(lm.t * path.length);
    const side = at.k >= 0 ? -1 : 1;
    const gx = at.x + -at.ty * side * 0.036;
    const gy = at.y + at.tx * side * 0.036;
    return {
      id: '',
      type: lm.type,
      label: lm.label,
      t: lm.t,
      anchor: { x: at.x, y: at.y },
      glyph: { type: lm.type, x: gx * h, y: gy * h, angle: Math.atan2(at.ty, at.tx), size: Math.max(18, h * 0.024) },
      labelPx: [(at.x + lm.dx) * h, (at.y + lm.dy) * h],
    };
  });

  let creek = null;
  let creekWidth = 0;
  if (spec.creek) {
    const at = path.at(spec.creek.t * path.length);
    const nx = -at.ty;
    const nz = at.tx;
    creek = [];
    const steps = 26;
    for (let i = 0; i <= steps; i++) {
      const u = (i / steps - 0.5) * 2 * spec.creek.reach;
      const wob = (noise(u * 9 + 3, 1.5) - 0.5) * 0.09 * Math.min(1, Math.abs(u) / 0.06);
      const x = at.x + nx * u + at.tx * wob;
      const y = at.y + nz * u + at.ty * wob;
      if (Math.abs(u) > 0.05 && distToRoute(x, y) < 0.035) {
        throw new Error(`${spec.name}: the creek would cross the trail twice`);
      }
      creek.push(px(x, y));
    }
    creekWidth = h * 0.03;
  }

  const startAt = path.at(0);
  const endAt = path.at(path.length);
  const mark = (at, dx, dy, size) => ({
    x: at.x * h,
    y: at.y * h,
    tx: (at.x + dx) * h,
    ty: (at.y + dy) * h,
    rotate: (random() - 0.5) * 0.12,
    size,
  });
  const start = mark(startAt, -0.02, 0.085, h * 0.042);
  if (startAt.y > 0.85 && Math.abs(startAt.tx) < 0.5) {
    // The trail leaves the start heading up the page, so write beside it.
    start.tx = (startAt.x + 0.11) * h;
    start.ty = (startAt.y + 0.012) * h;
  }
  const finish = spec.finish ? mark(endAt, 0.0, -0.085, h * 0.042) : null;
  if (finish && endAt.y < 0.2) {
    finish.tx = (endAt.x + 0.02) * h;
    finish.ty = (endAt.y + 0.085) * h;
  }

  // Decoration, kept clear of the trail and the words.
  const taken = [
    { x: start.tx / h, y: start.ty / h, r: 0.09 },
    ...(finish ? [{ x: finish.tx / h, y: finish.ty / h, r: 0.09 }] : []),
  ];
  const clear = (x, y, r) => {
    if (distToAnyRoute(x, y) < r) return false;
    if (creek) {
      for (const [cx, cy] of creek) if (Math.hypot(cx / h - x, cy / h - y) < r + 0.03) return false;
    }
    for (const p of taken) if (Math.hypot(p.x - x, p.y - y) < p.r + r) return false;
    for (const lm of landmarks) if (Math.hypot(lm.labelPx[0] / h - x, lm.labelPx[1] / h - y) < r + 0.05) return false;
    if (spec.title && Math.hypot(spec.title.x + 0.1 - x, spec.title.y - y) < r + 0.08) return false;
    return true;
  };

  const washes = [];
  for (let i = 0; i < 400 && washes.length < 8; i++) {
    const x = random() * aspect;
    const y = random();
    const rx = 0.07 + random() * 0.1;
    const ry = 0.05 + random() * 0.07;
    if (!clear(x, y, Math.max(rx, ry) * 0.85)) continue;
    const tone = WASHES[Math.floor(random() * WASHES.length)];
    washes.push({
      x: x * h,
      y: y * h,
      rx: rx * h,
      ry: ry * h,
      rot: random() * Math.PI,
      color: tone.color,
      rim: tone.rim,
      alpha: 0.34 + random() * 0.2,
      seed: random() * 100,
    });
    taken.push({ x, y, r: Math.max(rx, ry) * 0.8 });
  }

  const contours = [];
  for (let i = 0; i < 400 && contours.length < 11; i++) {
    let x = random() * aspect;
    let y = random();
    let a = random() * Math.PI * 2;
    const pts = [];
    const len = 14 + Math.floor(random() * 16);
    let ok = true;
    for (let k = 0; k < len; k++) {
      if (!clear(x, y, 0.03)) {
        ok = false;
        break;
      }
      pts.push(px(x, y));
      a += (noise(k * 0.4 + i, 2.5) - 0.5) * 0.7;
      x += Math.cos(a) * 0.028;
      y += Math.sin(a) * 0.028;
      if (x < 0.02 || x > aspect - 0.02 || y < 0.02 || y > 0.98) break;
    }
    if (ok && pts.length > 8) contours.push(pts);
  }

  const hatching = [];
  for (let i = 0; i < 400 && hatching.length < 6; i++) {
    const x = random() * aspect;
    const y = random();
    if (!clear(x, y, 0.07)) continue;
    const a = random() * Math.PI;
    const patch = [];
    for (let k = -3; k <= 3; k++) {
      const ox = x + Math.cos(a + Math.PI / 2) * k * 0.012;
      const oy = y + Math.sin(a + Math.PI / 2) * k * 0.012;
      patch.push([
        px(ox - Math.cos(a) * 0.022, oy - Math.sin(a) * 0.022),
        px(ox + Math.cos(a) * 0.022, oy + Math.sin(a) * 0.022),
      ]);
    }
    hatching.push(patch);
    taken.push({ x, y, r: 0.05 });
  }

  const scribbles = [];
  for (let i = 0; i < 600 && scribbles.length < 16; i++) {
    const x = random() * aspect;
    const y = random();
    if (!clear(x, y, 0.045)) continue;
    const kind = random() > 0.35 ? 'tree' : 'rock';
    scribbles.push({ kind, x: x * h, y: y * h, size: h * (kind === 'tree' ? 0.045 + random() * 0.02 : 0.03 + random() * 0.012) });
    taken.push({ x, y, r: 0.04 });
  }

  const extraPx = (spec.extraRoutes || []).map((r) => {
    const p = buildPath({ aspect, route: r.map(([x, y]) => ({ x: x / aspect, y })) });
    const pts = [];
    for (let i = 0; i <= 120; i++) {
      p.at((p.length * i) / 120, tmp);
      pts.push(toPx(tmp));
    }
    return pts;
  });

  const scene = {
    width: w,
    height: h,
    seed: spec.seed,
    route: routePx,
    extraRoutes: extraPx,
    washes,
    contours,
    hatching,
    scribbles,
    creek,
    creekWidth,
    glyphs: landmarks.map((l) => l.glyph),
    labels: landmarks.map((l) => ({
      text: l.label,
      x: l.labelPx[0],
      y: l.labelPx[1],
      anchor: [l.anchor.x * h, l.anchor.y * h],
      rotate: (random() - 0.5) * 0.16,
      size: h * 0.05,
    })),
    start,
    finish,
    title: spec.title ? { text: spec.title.text, x: spec.title.x * h, y: spec.title.y * h, size: h * 0.062 } : null,
  };

  const course = {
    version: 1,
    id: `${spec.name}-${spec.seed}`,
    source: spec.source,
    title: spec.title ? spec.title.text : 'Untitled trail',
    aspect: Math.round(aspect * 10000) / 10000,
    route: routeJson,
    landmarks: landmarks.map((l, i) => ({
      id: `L${i + 1}`,
      type: l.type,
      label: l.label,
      t: Math.round(l.t * 10000) / 10000,
      lx: Math.round((l.labelPx[0] / w) * 10000) / 10000,
      ly: Math.round((l.labelPx[1] / h) * 10000) / 10000,
    })),
    notes: spec.notes || '',
  };
  return { scene, course, path };
}

function checkRideable(spec, course) {
  const { course: normalised, errors } = normaliseCourse(course, { aspect: course.aspect, source: course.source });
  if (!normalised) throw new Error(`${spec.name}: ${errors[0]?.message}`);
  const check = validateCourse(normalised);
  if (!check.ok) throw new Error(`${spec.name}: ${check.errors[0].message}`);
  return normalised;
}

async function launch() {
  try {
    return await chromium.launch();
  } catch {
    try {
      return await chromium.launch({ channel: 'chrome' });
    } catch {
      const cache = path.join(process.env.HOME || '', 'Library/Caches/ms-playwright');
      const entries = await fs.readdir(cache).catch(() => []);
      const dir = entries.filter((e) => /^chromium-\d+$/.test(e)).sort().pop();
      if (!dir) throw new Error('No Chromium found. Run: npx playwright install chromium');
      return chromium.launch({
        executablePath: path.join(cache, dir, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
      });
    }
  }
}

async function main() {
  const font = async (file) => `data:font/woff2;base64,${(await fs.readFile(path.join(root, 'public/fonts', file))).toString('base64')}`;
  const html = `<!doctype html><meta charset="utf-8"><style>
    @font-face { font-family: 'Reenie Beanie'; src: url(${await font('ReenieBeanie-Regular.woff2')}) format('woff2'); }
    @font-face { font-family: 'Kalam'; src: url(${await font('Kalam-Regular.woff2')}) format('woff2'); }
    html, body { margin: 0; background: #f3ead8; }
    canvas { display: block; }
  </style><canvas id="c"></canvas>`;
  const draw = await fs.readFile(path.join(here, 'sketch/draw.js'), 'utf8');

  const browser = await launch();
  try {
    for (const spec of SKETCHES) {
      const { scene, course, path: routePath } = buildScene(spec);
      const page = await browser.newPage({ viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: 1 });
      await page.setContent(html);
      await page.addScriptTag({ type: 'module', content: `${draw}\nwindow.drawSketch = drawSketch;` });
      await page.waitForFunction(() => typeof window.drawSketch === 'function');
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate((s) => window.drawSketch(document.getElementById('c'), s), scene);
      const dir = path.join(root, spec.dir);
      await fs.mkdir(dir, { recursive: true });
      await page.locator('#c').screenshot({ path: path.join(dir, `${spec.file}.png`) });
      await page.close();

      if (spec.ambiguous) {
        const json = { name: spec.name, rideable: false, aspect: course.aspect, problems: spec.ambiguous.problems };
        await fs.writeFile(path.join(dir, `${spec.jsonFile || spec.file}.json`), `${JSON.stringify(json, null, 2)}\n`);
        console.log(`${spec.name}: ambiguous fixture written (expected to be rejected)`);
        continue;
      }

      const normalised = checkRideable(spec, course);
      await fs.writeFile(path.join(dir, `${spec.jsonFile || spec.file}.json`), `${JSON.stringify(course, null, 2)}\n`);
      const order = normalised.landmarks.map((l) => `${l.label}@${l.t.toFixed(2)}`).join(' ');
      console.log(`${spec.name}: ${spec.width}x${spec.height}, route ${routePath.length.toFixed(2)} image heights, landmarks: ${order}`);

      if (spec.name === 'sample') {
        // The demo's scripted edit must apply cleanly to the bundled sample.
        const jump = normalised.landmarks.find((l) => l.type === 'jump');
        const creek = normalised.landmarks.find((l) => l.type === 'creek');
        const hairpins = normalised.landmarks.filter((l) => l.type === 'hairpin');
        const last = hairpins[hairpins.length - 1];
        const result = applyOperations(normalised, [
          { op: 'move_landmark', id: jump.id, t: creek.t + 0.06 },
          { op: 'relax_turn', id: last.id, amount: 0.45 },
        ]);
        if (!result.ok) throw new Error(`sample: scripted edit failed: ${result.error}`);
        const diff = diffCourses(normalised, result.course);
        // The jump slides along the trail and the hairpin's mark follows the
        // wider turn; nothing else may move.
        const movedIds = diff.moved.map((m) => m.id).sort().join(',');
        if (movedIds !== [jump.id, last.id].sort().join(',') || diff.ranges.length !== 1) {
          throw new Error(`sample: scripted edit moved ${movedIds} and changed ${diff.ranges.length} stretches`);
        }
        console.log(
          `sample: scripted edit ok (jump ${jump.t.toFixed(2)} -> ${(creek.t + 0.06).toFixed(2)}, ${last.label} radius ${result.changes[1].radiusBefore} -> ${result.changes[1].radiusAfter})`,
        );
      }
    }
  } finally {
    await browser.close();
  }
}

export { buildScene, SKETCHES };

if (process.argv[1] && process.argv[1].endsWith('make-sketches.mjs')) main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
