// Canvas drawing for the generated sketches. Runs in a headless browser page.
// The scene is fully resolved by scripts/make-sketches.mjs: everything here is
// in pixels, so the picture and the course JSON can never drift apart.

const INK = '#2a2622';
const GRAPHITE = 'rgba(96, 90, 82, 0.5)';
const PENCIL = '#c2452f';

function makeRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function makeNoise1(rng) {
  const table = Array.from({ length: 256 }, () => rng());
  return (x) => {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return table[i & 255] * (1 - u) + table[(i + 1) & 255] * u;
  };
}

function stroke(ctx, pts, { width, color, alpha = 1, jitter = 1, rng, noise, passes = 2, dash = null, pressure = 0 }) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (dash) ctx.setLineDash(dash);
  for (let p = 0; p < passes; p++) {
    const phase = rng() * 200;
    ctx.globalAlpha = alpha * (p === 0 ? 1 : 0.5);
    // Draw in short runs so the pen pressure can wander along the line.
    let i = 0;
    while (i < pts.length - 1) {
      const run = Math.min(pts.length - 1, i + 6 + Math.floor(rng() * 8));
      ctx.lineWidth = width * (p === 0 ? 1 - pressure * rng() : 0.55);
      ctx.beginPath();
      for (let k = i; k <= run; k++) {
        const [x, y] = pts[k];
        const jx = (noise(k * 0.09 + phase) - 0.5) * jitter * 2;
        const jy = (noise(k * 0.09 + phase + 71) - 0.5) * jitter * 2;
        if (k === i) ctx.moveTo(x + jx, y + jy);
        else ctx.lineTo(x + jx, y + jy);
      }
      ctx.stroke();
      i = run;
    }
  }
  ctx.restore();
}

function paper(ctx, w, h, rng) {
  ctx.fillStyle = '#f3ead8';
  ctx.fillRect(0, 0, w, h);
  // Large soft blotches so the sheet is not one flat tone.
  for (let i = 0; i < 26; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 120 + rng() * 380;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const warm = rng() > 0.5;
    g.addColorStop(0, warm ? 'rgba(226, 208, 176, 0.16)' : 'rgba(255, 250, 240, 0.2)');
    g.addColorStop(1, 'rgba(243, 234, 216, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  // Paper tooth.
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * 13;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n * 0.9;
  }
  ctx.putImageData(img, 0, 0);
  // Fibres.
  ctx.save();
  ctx.strokeStyle = 'rgba(120, 100, 70, 0.07)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 520; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const a = rng() * Math.PI;
    const len = 6 + rng() * 22;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
  }
  ctx.restore();
}

function washLayer(w, h, washes, rng, noise) {
  const layer = document.createElement('canvas');
  layer.width = w;
  layer.height = h;
  const ctx = layer.getContext('2d');
  for (const ws of washes) {
    const steps = 44;
    const build = (grow) => {
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wob = 1 + (noise(ws.seed + i * 0.35) - 0.5) * 0.42;
        const rx = ws.rx * wob * grow;
        const ry = ws.ry * wob * grow;
        const x = ws.x + Math.cos(a) * rx * Math.cos(ws.rot) - Math.sin(a) * ry * Math.sin(ws.rot);
        const y = ws.y + Math.cos(a) * rx * Math.sin(ws.rot) + Math.sin(a) * ry * Math.cos(ws.rot);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    ctx.save();
    ctx.filter = 'blur(9px)';
    ctx.globalAlpha = ws.alpha;
    ctx.fillStyle = ws.color;
    build(1);
    ctx.fill();
    // A second, smaller pass leaves the wash uneven.
    ctx.globalAlpha = ws.alpha * 0.55;
    ctx.translate(ws.rx * 0.12, ws.ry * 0.1);
    build(0.72);
    ctx.fill();
    ctx.restore();
    // Pigment gathers at the rim of a wash.
    ctx.save();
    ctx.filter = 'blur(2.5px)';
    ctx.globalAlpha = ws.alpha * 0.55;
    ctx.strokeStyle = ws.rim;
    ctx.lineWidth = 4;
    build(1);
    ctx.stroke();
    ctx.restore();
  }
  return layer;
}

function pine(ctx, x, y, size, rng, noise) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rng() - 0.5) * 0.2);
  ctx.strokeStyle = GRAPHITE;
  ctx.lineWidth = Math.max(1.4, size * 0.06);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, size * 0.9);
  ctx.lineTo(0, size * 0.1);
  const tiers = 4;
  for (let t = 0; t < tiers; t++) {
    const yy = size * (0.85 - t * 0.2);
    const half = size * (0.34 - t * 0.07);
    ctx.moveTo(-half, yy);
    ctx.lineTo(0, yy - size * 0.22);
    ctx.lineTo(half, yy);
  }
  ctx.stroke();
  ctx.restore();
  void noise;
}

function rock(ctx, x, y, size, rng) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rng() - 0.5) * 0.4);
  ctx.strokeStyle = GRAPHITE;
  ctx.lineWidth = Math.max(1.3, size * 0.07);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // An angular boulder with a ground line and a little shading on one side.
  const n = 6;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.3;
    const r = size * (0.36 + rng() * 0.2);
    pts.push([Math.cos(a) * r, Math.sin(a) * r * 0.7]);
  }
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-size * 0.5, size * 0.3);
  ctx.lineTo(size * 0.55, size * 0.3);
  for (let i = 0; i < 3; i++) {
    const ox = size * (0.02 + i * 0.1);
    ctx.moveTo(ox, size * 0.16);
    ctx.lineTo(ox + size * 0.1, -size * 0.04);
  }
  ctx.stroke();
  ctx.restore();
}

function glyph(ctx, g, rng, noise) {
  ctx.save();
  ctx.translate(g.x, g.y);
  ctx.rotate(g.angle);
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const s = g.size;
  if (g.type === 'jump') {
    // A kicker: a wedge with an arrow arcing off it.
    ctx.beginPath();
    ctx.moveTo(-s, s * 0.5);
    ctx.lineTo(s * 0.7, s * 0.5);
    ctx.lineTo(s * 0.7, -s * 0.25);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.7, -s * 0.25);
    ctx.quadraticCurveTo(s * 1.6, -s * 1.1, s * 2.4, -s * 0.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 2.4, -s * 0.1);
    ctx.lineTo(s * 2.05, -s * 0.4);
    ctx.moveTo(s * 2.4, -s * 0.1);
    ctx.lineTo(s * 2.1, s * 0.22);
    ctx.stroke();
  } else if (g.type === 'bridge') {
    // Two rails across the trail with planks between them.
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-s, side * s * 0.55);
      ctx.lineTo(s, side * s * 0.55);
      ctx.stroke();
    }
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * s * 0.4, -s * 0.55);
      ctx.lineTo(i * s * 0.4, s * 0.55);
      ctx.stroke();
    }
  } else if (g.type === 'drop') {
    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.45);
    ctx.lineTo(0, -s * 0.45);
    ctx.lineTo(0, s * 0.45);
    ctx.lineTo(s, s * 0.45);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.5, -s * 0.9);
    ctx.lineTo(s * 0.5, 0.1 * s);
    ctx.moveTo(s * 0.5, 0.1 * s);
    ctx.lineTo(s * 0.25, -s * 0.2);
    ctx.moveTo(s * 0.5, 0.1 * s);
    ctx.lineTo(s * 0.75, -s * 0.2);
    ctx.stroke();
  } else if (g.type === 'ridge' || g.type === 'viewpoint') {
    ctx.beginPath();
    ctx.moveTo(-s, s * 0.4);
    ctx.lineTo(-s * 0.2, -s * 0.5);
    ctx.lineTo(s * 0.2, 0);
    ctx.lineTo(s * 0.5, -s * 0.3);
    ctx.lineTo(s, s * 0.4);
    ctx.stroke();
  } else if (g.type === 'rock') {
    for (let i = 0; i < 3; i++) rock(ctx, (i - 1) * s * 0.75, (rng() - 0.5) * s * 0.5, s * 0.62, rng);
  } else if (g.type === 'tree') {
    for (let i = 0; i < 3; i++) pine(ctx, (i - 1) * s * 0.8, (rng() - 0.5) * s * 0.4, s * (0.9 + rng() * 0.4), rng, noise);
  }
  ctx.restore();
}

export function drawSketch(canvas, scene) {
  const { width: w, height: h } = scene;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const rng = makeRng(scene.seed);
  const noise = makeNoise1(rng);

  paper(ctx, w, h, rng);

  // Watercolour washes, multiplied into the paper.
  const layer = washLayer(w, h, scene.washes, rng, noise);
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(layer, 0, 0);
  ctx.restore();

  // The creek: a blue wash with a couple of pencil ripples.
  if (scene.creek) {
    const pts = scene.creek;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.filter = 'blur(5px)';
    ctx.strokeStyle = 'rgba(79, 134, 168, 0.62)';
    ctx.lineWidth = scene.creekWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.filter = 'blur(2px)';
    ctx.strokeStyle = 'rgba(52, 98, 132, 0.4)';
    ctx.lineWidth = scene.creekWidth * 0.35;
    ctx.stroke();
    ctx.restore();
    stroke(ctx, pts.map(([x, y], i) => [x + Math.sin(i * 0.9) * 6, y + Math.cos(i * 0.7) * 6]), {
      width: 1.6,
      color: 'rgba(52, 98, 132, 0.55)',
      jitter: 1.2,
      rng,
      noise,
      passes: 1,
    });
  }

  // Loose graphite: contours, hatching, scribbled trees and rocks.
  for (const line of scene.contours) {
    stroke(ctx, line, { width: 1.7, color: GRAPHITE, alpha: 0.55, jitter: 1.6, rng, noise, passes: 2 });
  }
  for (const patch of scene.hatching) {
    for (const line of patch) {
      stroke(ctx, line, { width: 1.3, color: GRAPHITE, alpha: 0.45, jitter: 0.8, rng, noise, passes: 1 });
    }
  }
  for (const s of scene.scribbles) {
    if (s.kind === 'tree') pine(ctx, s.x, s.y, s.size, rng, noise);
    else rock(ctx, s.x, s.y, s.size, rng);
  }

  // Any extra routes (used by the deliberately ambiguous sketch).
  for (const extra of scene.extraRoutes || []) {
    stroke(ctx, extra, { width: 7, color: INK, alpha: 0.94, jitter: 1.1, rng, noise, passes: 2, pressure: 0.22 });
  }

  // The trail: the darkest, heaviest mark on the page.
  stroke(ctx, scene.route, { width: 7.2, color: INK, alpha: 0.95, jitter: 1.1, rng, noise, passes: 2, pressure: 0.22 });

  // Feature glyphs and their handwritten labels.
  for (const g of scene.glyphs) glyph(ctx, g, rng, noise);
  for (const label of scene.labels) {
    ctx.save();
    ctx.strokeStyle = GRAPHITE;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(label.x, label.y);
    ctx.lineTo(label.anchor[0], label.anchor[1]);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.translate(label.x, label.y);
    ctx.rotate(label.rotate);
    ctx.font = `${label.size}px "Reenie Beanie", "Kalam", cursive`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(42, 38, 34, 0.92)';
    ctx.fillText(label.text, 0, 0);
    ctx.restore();
  }

  // Start and finish marks.
  const mark = (m, text, color) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(m.x, m.y, 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.translate(m.tx, m.ty);
    ctx.rotate(m.rotate);
    ctx.font = `${m.size}px "Reenie Beanie", "Kalam", cursive`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  mark(scene.start, 'START', INK);
  if (scene.finish) mark(scene.finish, 'FINISH', PENCIL);

  if (scene.title) {
    ctx.save();
    ctx.translate(scene.title.x, scene.title.y);
    ctx.rotate(-0.03);
    ctx.font = `${scene.title.size}px "Reenie Beanie", "Kalam", cursive`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(42, 38, 34, 0.9)';
    ctx.fillText(scene.title.text, 0, 0);
    ctx.strokeStyle = 'rgba(42, 38, 34, 0.7)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, scene.title.size * 0.5);
    ctx.quadraticCurveTo(scene.title.size * 2.2, scene.title.size * 0.62, scene.title.size * 4.4, scene.title.size * 0.46);
    ctx.stroke();
    ctx.restore();
  }

  // Photographic finish: uneven light, a gutter shadow, a vignette and grain.
  const light = ctx.createLinearGradient(0, 0, w, h);
  light.addColorStop(0, 'rgba(255, 252, 244, 0.16)');
  light.addColorStop(1, 'rgba(92, 74, 48, 0.14)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, w, h);
  const gutter = ctx.createLinearGradient(0, 0, 70, 0);
  gutter.addColorStop(0, 'rgba(60, 48, 32, 0.3)');
  gutter.addColorStop(1, 'rgba(60, 48, 32, 0)');
  ctx.fillStyle = gutter;
  ctx.fillRect(0, 0, 70, h);
  const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.78);
  vignette.addColorStop(0, 'rgba(60, 48, 32, 0)');
  vignette.addColorStop(1, 'rgba(60, 48, 32, 0.26)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * 9;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}
