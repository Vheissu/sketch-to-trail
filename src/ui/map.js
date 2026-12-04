// The 2D map: the sketch photo with the traced route, landmarks and any
// edits drawn over it in red pencil.

import { buildPath } from '../../shared/course.js';

const PENCIL = '#c2452f';
const INK = '#2a2622';
const GRAPHITE = '#6d675e';
const PAPER = '#f3ead8';
const HAND = '"Reenie Beanie", "Kalam", cursive';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function createMap(canvas) {
  const ctx = canvas.getContext('2d');
  let image = null;
  let course = null;
  let previous = null;
  let diff = null;
  let reveal = 1;
  let raf = 0;
  let scanning = false;
  let scanT = 0;
  let box = { x: 0, y: 0, w: 1, h: 1 };
  let pathCache = null;

  const P = (p) => ({ x: box.x + p.x * box.w, y: box.y + p.y * box.h });

  function layout() {
    if (!image) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 1;
    const cssH = canvas.clientHeight || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = 14;
    const s = Math.min((cssW - pad * 2) / image.width, (cssH - pad * 2) / image.height);
    box = { x: (cssW - image.width * s) / 2, y: (cssH - image.height * s) / 2, w: image.width * s, h: image.height * s };
  }

  function routePoints(c, count = 220) {
    const path = pathCache || buildPath(c);
    const pts = [];
    const tmp = {};
    for (let i = 0; i <= count; i++) {
      path.at((path.length * i) / count, tmp);
      pts.push({ x: tmp.x / path.aspect, y: tmp.y, t: i / count });
    }
    return pts;
  }

  function strokeRoute(pts, { color, width, alpha = 1, dash = null, wobble = 0.7, from = 0, to = 1 }) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    for (let pass = 0; pass < 2; pass++) {
      ctx.globalAlpha = alpha * (pass === 0 ? 0.9 : 0.45);
      ctx.lineWidth = pass === 0 ? width : width * 0.45;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p.t < from || p.t > to) continue;
        const q = P(p);
        const jx = Math.sin(i * 1.7 + pass * 2.1) * wobble;
        const jy = Math.cos(i * 2.3 + pass * 1.3) * wobble;
        if (!started) {
          ctx.moveTo(q.x + jx, q.y + jy);
          started = true;
        } else {
          ctx.lineTo(q.x + jx, q.y + jy);
        }
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function label(text, x, y, { size = 26, color = INK, align = 'center', alpha = 1 } = {}) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `${size}px ${HAND}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(243,234,216,0.88)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function arrowHead(from, to, color, size = 9) {
    const a = Math.atan2(to.y - from.y, to.x - from.x);
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - Math.cos(a - 0.45) * size, to.y - Math.sin(a - 0.45) * size);
    ctx.lineTo(to.x - Math.cos(a + 0.45) * size, to.y - Math.sin(a + 0.45) * size);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function draw() {
    const cssW = canvas.clientWidth || 1;
    const cssH = canvas.clientHeight || 1;
    ctx.clearRect(0, 0, cssW, cssH);
    if (!image) return;
    ctx.save();
    ctx.shadowColor = 'rgba(42,38,34,0.28)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = PAPER;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.restore();
    ctx.drawImage(image, box.x, box.y, box.w, box.h);
    if (scanning) {
      // A pencil working across the page, row by row.
      const rows = 7;
      const row = Math.floor(scanT * rows);
      const u = scanT * rows - row;
      const dir = row % 2 === 0 ? 1 : -1;
      const y = box.y + ((row + 0.5) / rows) * box.h;
      const x = box.x + (dir > 0 ? u : 1 - u) * box.w;
      ctx.save();
      ctx.strokeStyle = PENCIL;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 7]);
      ctx.beginPath();
      ctx.moveTo(box.x, y);
      ctx.lineTo(box.x + box.w, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - 6, y - 26);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();
    }
    if (!course) return;

    const pts = routePoints(course);
    const unit = Math.max(0.6, Math.min(1.5, box.w / 700));

    if (previous) {
      strokeRoute(routePoints(previous), { color: GRAPHITE, width: 2.2 * unit, alpha: 0.75, dash: [7, 6], wobble: 0.3 });
    }

    // Changed stretches get a wash behind them so the eye finds them.
    for (const r of diff?.ranges || []) {
      strokeRoute(pts, { color: PENCIL, width: 16 * unit, alpha: 0.16, wobble: 0, from: r.fromT, to: r.toT });
    }
    strokeRoute(pts, { color: PENCIL, width: 3.4 * unit, alpha: 1, from: 0, to: reveal });
    for (const r of diff?.ranges || []) {
      strokeRoute(pts, { color: PENCIL, width: 5.2 * unit, alpha: 1, from: r.fromT, to: r.toT });
    }

    // Direction chevrons along the route.
    for (const t of [0.16, 0.34, 0.52, 0.7, 0.88]) {
      if (t > reveal) continue;
      const i = Math.round(t * (pts.length - 1));
      const a = P(pts[i]);
      const b = P(pts[Math.min(pts.length - 1, i + 3)]);
      arrowHead(a, b, PENCIL, 8 * unit);
    }

    const first = pts[0];
    const last = pts[pts.length - 1];
    const a0 = P(first);
    const a1 = P(last);
    ctx.save();
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.4 * unit;
    ctx.beginPath();
    ctx.arc(a0.x, a0.y, 7 * unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(a0.x, a0.y, 2.6 * unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PENCIL;
    ctx.lineWidth = 3.4 * unit;
    ctx.lineCap = 'round';
    const r = 8 * unit;
    ctx.beginPath();
    ctx.moveTo(a1.x - r, a1.y - r);
    ctx.lineTo(a1.x + r, a1.y + r);
    ctx.moveTo(a1.x + r, a1.y - r);
    ctx.lineTo(a1.x - r, a1.y + r);
    ctx.stroke();
    ctx.restore();
    const behind = P(pts[0]);
    const ahead = P(pts[Math.min(pts.length - 1, 4)]);
    const back = { x: behind.x - (ahead.x - behind.x) * 3.2, y: behind.y - (ahead.y - behind.y) * 3.2 };
    const endA = P(pts[pts.length - 1]);
    const endB = P(pts[Math.max(0, pts.length - 5)]);
    const beyond = { x: endA.x + (endA.x - endB.x) * 3.2, y: endA.y + (endA.y - endB.y) * 3.2 };
    const keep = (p) => ({
      x: clamp(p.x, box.x + 34 * unit, box.x + box.w - 34 * unit),
      y: clamp(p.y, box.y + 16 * unit, box.y + box.h - 16 * unit),
    });
    label('start', keep(back).x, keep(back).y, { size: 24 * unit });
    label('finish', keep(beyond).x, keep(beyond).y, { size: 24 * unit, color: PENCIL });

    // Landmarks: a ring on the route, and a red pencil loop around the word
    // that was read, so the photo keeps its own handwriting.
    const path = pathCache;
    const labelSize = 26 * unit;
    ctx.font = `${labelSize}px ${HAND}`;
    course.landmarks.forEach((lm, index) => {
      if (lm.t > reveal + 0.02) return;
      const alpha = clamp((reveal - lm.t) / 0.06 + 0.35, 0, 1);
      const anchor = path.at(lm.t * path.length);
      const at = P({ x: anchor.x / path.aspect, y: anchor.y });
      const lx = clamp(lm.lx ?? at.x, 0.03, 0.97);
      const ly = clamp(lm.ly ?? at.y, 0.05, 0.95);
      const lp = P({ x: lx, y: ly });
      const halfW = ctx.measureText(lm.label).width / 2 + 9 * unit;
      const halfH = labelSize * 0.52;
      const tilt = -0.07 + ((index * 37) % 5) * 0.03;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = INK;
      ctx.fillStyle = PAPER;
      ctx.lineWidth = 2 * unit;
      ctx.beginPath();
      ctx.arc(at.x, at.y, 5.5 * unit, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Leader from the ring to the nearest point of the loop.
      const dx = lp.x - at.x;
      const dy = lp.y - at.y;
      const len = Math.hypot(dx, dy) || 1;
      ctx.strokeStyle = PENCIL;
      ctx.lineWidth = 1.6 * unit;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(at.x + (dx / len) * 6 * unit, at.y + (dy / len) * 6 * unit);
      ctx.lineTo(lp.x - (dx / len) * halfH, lp.y - (dy / len) * halfH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 2.4 * unit;
      ctx.beginPath();
      ctx.ellipse(lp.x, lp.y, halfW, halfH, tilt, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });

    // Moved landmarks: show where they were and where they went.
    if (previous && diff) {
      const beforePath = buildPath(previous);
      for (const m of diff.moved || []) {
        const from = beforePath.at(m.fromT * beforePath.length);
        const to = path.at(m.toT * path.length);
        const a = P({ x: from.x / beforePath.aspect, y: from.y });
        const b = P({ x: to.x / path.aspect, y: to.y });
        ctx.save();
        ctx.strokeStyle = GRAPHITE;
        ctx.lineWidth = 1.8 * unit;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(a.x, a.y, 9 * unit, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = PENCIL;
        ctx.lineWidth = 2.6 * unit;
        ctx.setLineDash([]);
        const mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.25;
        const my = (a.y + b.y) / 2 - (b.x - a.x) * 0.25;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(mx, my, b.x, b.y);
        ctx.stroke();
        ctx.restore();
        arrowHead({ x: mx, y: my }, b, PENCIL, 10 * unit);
        label('moved', mx + (b.y - a.y) * 0.16, my - (b.x - a.x) * 0.16 - 12 * unit, { size: 22 * unit, color: PENCIL });
      }
      for (const r of diff.ranges || []) {
        // Write beside the stretch, on the outside of the bend.
        const mid = path.at(((r.fromT + r.toT) / 2) * path.length);
        const at = P({ x: mid.x / path.aspect, y: mid.y });
        const side = mid.k >= 0 ? -1 : 1;
        label('more room', at.x - mid.ty * side * 44 * unit, at.y + mid.tx * side * 44 * unit, { size: 24 * unit, color: PENCIL });
      }
    }
  }

  function animate() {
    cancelAnimationFrame(raf);
    const start = performance.now();
    const duration = 1500;
    const tick = (now) => {
      const p = clamp((now - start) / duration, 0, 1);
      reveal = 1 - Math.pow(1 - p, 2.2);
      draw();
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  return {
    setImage(img) {
      image = img;
      layout();
      draw();
    },
    setCourse(next, { previousCourse = null, diffResult = null, animate: doAnimate = false } = {}) {
      course = next;
      previous = previousCourse;
      diff = diffResult;
      pathCache = course ? buildPath(course) : null;
      if (doAnimate) animate();
      else {
        reveal = 1;
        draw();
      }
    },
    clearCourse() {
      course = null;
      previous = null;
      diff = null;
      draw();
    },
    redraw() {
      layout();
      draw();
    },
    /** Where a normalised point lands on the canvas, for callouts. */
    project(p) {
      return P(p);
    },
    get box() {
      return box;
    },
    /** Sweep a red pencil over the photo while the sketch is being read. */
    scan(on) {
      cancelAnimationFrame(raf);
      if (!on) {
        scanning = false;
        draw();
        return;
      }
      scanning = true;
      const start = performance.now();
      const tick = (now) => {
        if (!scanning) return;
        scanT = ((now - start) / 2600) % 1;
        draw();
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    },
  };
}

/**
 * The route redrawn small for the finish page, with a cross where the rider
 * came off and an arc for every jump.
 */
export function drawRideSummary(canvas, course, lines = []) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!course) return;
  const path = buildPath(course);
  const tmp = {};
  // Fit the route itself, not the page it was drawn on, so a small sketch
  // still fills the strip.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i <= 120; i++) {
    path.at((path.length * i) / 120, tmp);
    minX = Math.min(minX, tmp.x);
    maxX = Math.max(maxX, tmp.x);
    minY = Math.min(minY, tmp.y);
    maxY = Math.max(maxY, tmp.y);
  }
  const pad = 26;
  const spanX = Math.max(0.05, maxX - minX);
  const spanY = Math.max(0.05, maxY - minY);
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const ox = (w - spanX * scale) / 2 - minX * scale;
  const oy = (h - spanY * scale) / 2 - minY * scale;
  const P = (x, y) => ({ x: ox + x * scale, y: oy + y * scale });
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i <= 120; i++) {
    path.at((path.length * i) / 120, tmp);
    const p = P(tmp.x, tmp.y);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  // Start and finish.
  const a = path.at(0, {});
  const b = path.at(path.length, {});
  const pa = P(a.x, a.y);
  const pb = P(b.x, b.y);
  ctx.fillStyle = PAPER;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(pa.x, pa.y, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = PENCIL;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(pb.x - 7, pb.y - 7);
  ctx.lineTo(pb.x + 7, pb.y + 7);
  ctx.moveTo(pb.x + 7, pb.y - 7);
  ctx.lineTo(pb.x - 7, pb.y + 7);
  ctx.stroke();
  for (const line of lines) {
    path.at(line.s, tmp);
    const p = P(tmp.x, tmp.y);
    if (line.type === 'crash') {
      ctx.strokeStyle = PENCIL;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(p.x - 8, p.y - 8);
      ctx.lineTo(p.x + 8, p.y + 8);
      ctx.moveTo(p.x + 8, p.y - 8);
      ctx.lineTo(p.x - 8, p.y + 8);
      ctx.stroke();
    } else if (line.airTime > 0.35) {
      // An arc beside the trail, as wide as the air was long.
      const r = Math.min(26, 6 + line.airTime * 12);
      const side = line.d >= 0 ? 1 : -1;
      const nx = -tmp.ty * side;
      const ny = tmp.tx * side;
      ctx.strokeStyle = line.grade === 'Clean' ? GRAPHITE : PENCIL;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(p.x + nx * r, p.y + ny * r, r, Math.atan2(-ny, -nx) - 1.2, Math.atan2(-ny, -nx) + 1.2);
      ctx.stroke();
    }
  }
}
