// Course model shared by the browser and the API server.
//
// A course is a traced route plus landmarks anchored to that route. Route
// points are normalised image coordinates (x right, y down, 0..1) so a course
// always lines up with the photo it came from. Distances that need to be
// meaningful (length, curvature, turn radius) are measured in "image heights":
// x is multiplied by the image aspect ratio so a circle stays a circle.

export const COURSE_VERSION = 1;

export const LANDMARK_TYPES = [
  'creek',
  'bridge',
  'jump',
  'hairpin',
  'drop',
  'rock',
  'tree',
  'ridge',
  'viewpoint',
];

// Words a person might write on a sketch, mapped onto what the game can build.
const TYPE_SYNONYMS = {
  creek: 'creek',
  stream: 'creek',
  river: 'creek',
  water: 'creek',
  creekcrossing: 'creek',
  ford: 'creek',
  bridge: 'bridge',
  crossing: 'bridge',
  jump: 'jump',
  kicker: 'jump',
  ramp: 'jump',
  gap: 'jump',
  tabletop: 'jump',
  hairpin: 'hairpin',
  switchback: 'hairpin',
  turn: 'hairpin',
  corner: 'hairpin',
  berm: 'hairpin',
  bend: 'hairpin',
  drop: 'drop',
  stepdown: 'drop',
  ledge: 'drop',
  rock: 'rock',
  rocks: 'rock',
  boulder: 'rock',
  rockgarden: 'rock',
  tree: 'tree',
  trees: 'tree',
  pine: 'tree',
  forest: 'tree',
  woods: 'tree',
  ridge: 'ridge',
  hill: 'ridge',
  summit: 'ridge',
  peak: 'ridge',
  climb: 'ridge',
  viewpoint: 'viewpoint',
  view: 'viewpoint',
  lookout: 'viewpoint',
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function normaliseLandmarkType(type) {
  if (typeof type !== 'string') return null;
  const key = type.toLowerCase().replace(/[^a-z]/g, '');
  return TYPE_SYNONYMS[key] || (LANDMARK_TYPES.includes(key) ? key : null);
}

// ---------------------------------------------------------------------------
// Path geometry
// ---------------------------------------------------------------------------

function dedupe(points, eps = 1e-4) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > eps) out.push(p);
  }
  return out;
}

function centripetalCatmull(p0, p1, p2, p3, t) {
  // Barry-Goldman formulation, alpha = 0.5: no cusps or overshoot on
  // unevenly spaced points, which traced sketches always are.
  const d01 = Math.pow(Math.hypot(p1.x - p0.x, p1.y - p0.y), 0.5) || 1e-4;
  const d12 = Math.pow(Math.hypot(p2.x - p1.x, p2.y - p1.y), 0.5) || 1e-4;
  const d23 = Math.pow(Math.hypot(p3.x - p2.x, p3.y - p2.y), 0.5) || 1e-4;
  const t0 = 0;
  const t1 = t0 + d01;
  const t2 = t1 + d12;
  const t3 = t2 + d23;
  const tt = lerp(t1, t2, t);
  const mix = (a, b, ta, tb) => {
    const w = (tt - ta) / (tb - ta || 1e-6);
    return { x: lerp(a.x, b.x, w), y: lerp(a.y, b.y, w) };
  };
  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

export function splineThrough(points, perSegment = 20) {
  if (points.length < 3) return points.slice();
  const out = [];
  const n = points.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];
    for (let k = 0; k < perSegment; k++) {
      out.push(centripetalCatmull(p0, p1, p2, p3, k / perSegment));
    }
  }
  out.push(points[n - 1]);
  return out;
}

/**
 * Build the rideable path from a course. Returns samples at uniform arc
 * length in metric space (image heights) plus lookups used by the game.
 */
export function buildPath(course, opts = {}) {
  const aspect = isNum(course?.aspect) && course.aspect > 0.2 ? course.aspect : 1.45;
  const route = Array.isArray(course?.route) ? course.route : [];
  const metric = dedupe(
    route.filter((p) => p && isNum(p.x) && isNum(p.y)).map((p) => ({ x: p.x * aspect, y: p.y })),
  );
  if (metric.length < 2) {
    return { aspect, length: 0, n: 0, x: [], y: [], s: [], empty: true };
  }

  const dense = splineThrough(metric, 24);
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y));
  }
  const length = cum[cum.length - 1];
  const n = clamp(Math.round(length / (opts.spacing || 0.004)), 32, 600);
  const xs = new Float64Array(n + 1);
  const ys = new Float64Array(n + 1);
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const target = (length * i) / n;
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const span = cum[j + 1] - cum[j] || 1e-9;
    const w = clamp((target - cum[j]) / span, 0, 1);
    xs[i] = lerp(dense[j].x, dense[j + 1].x, w);
    ys[i] = lerp(dense[j].y, dense[j + 1].y, w);
  }
  const s = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) {
    s[i] = s[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  }
  const step = s[n] / n || 1e-6;

  // Heading and curvature from a smoothed central difference.
  const heading = new Float64Array(n + 1);
  const curvature = new Float64Array(n + 1);
  const win = Math.max(2, Math.round(n / 90));
  for (let i = 0; i <= n; i++) {
    const a = Math.max(0, i - win);
    const b = Math.min(n, i + win);
    heading[i] = Math.atan2(ys[b] - ys[a], xs[b] - xs[a]);
  }
  for (let i = 0; i <= n; i++) {
    const a = Math.max(0, i - win);
    const b = Math.min(n, i + win);
    let dh = heading[b] - heading[a];
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    const ds = Math.hypot(xs[b] - xs[a], ys[b] - ys[a]) || 1e-6;
    curvature[i] = dh / ds; // positive = turning right (clockwise on the page)
  }

  const path = {
    aspect,
    length: s[n],
    n,
    step,
    x: xs,
    y: ys,
    s,
    heading,
    curvature,
    empty: false,
  };

  /** Sample at arc length `dist`. `out` is reused when supplied. */
  path.at = (dist, out = {}) => {
    const d = clamp(dist, 0, path.length);
    const f = d / step;
    const i = Math.min(n - 1, Math.floor(f));
    const w = f - i;
    out.x = lerp(xs[i], xs[i + 1], w);
    out.y = lerp(ys[i], ys[i + 1], w);
    out.h = heading[i];
    out.k = lerp(curvature[i], curvature[i + 1], w);
    out.tx = Math.cos(out.h);
    out.ty = Math.sin(out.h);
    return out;
  };

  /**
   * Nearest point on the path. `d` is the signed lateral offset in image
   * heights, positive to the rider's right.
   */
  path.project = (px, py, from = 0, to = path.length) => {
    let best = Infinity;
    let bestS = 0;
    let bestD = 0;
    for (let i = 0; i < n; i++) {
      if (s[i + 1] < from || s[i] > to) continue;
      const ax = xs[i];
      const ay = ys[i];
      const bx = xs[i + 1];
      const by = ys[i + 1];
      const vx = bx - ax;
      const vy = by - ay;
      const len2 = vx * vx + vy * vy || 1e-12;
      const w = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
      const cx = ax + vx * w;
      const cy = ay + vy * w;
      const dx = px - cx;
      const dy = py - cy;
      const dist2 = dx * dx + dy * dy;
      if (dist2 < best) {
        best = dist2;
        bestS = lerp(s[i], s[i + 1], w);
        // Right of travel is (-ty, tx) in this space.
        const len = Math.sqrt(len2);
        bestD = (-vy * dx + vx * dy) / len;
      }
    }
    return { s: bestS, d: bestD, dist: Math.sqrt(best) };
  };

  return path;
}

export function pathToRoute(path, count) {
  const n = count || clamp(Math.round(path.length / 0.012), 24, 110);
  const route = [];
  const tmp = {};
  for (let i = 0; i <= n; i++) {
    path.at((path.length * i) / n, tmp);
    route.push({
      x: Math.round((tmp.x / path.aspect) * 10000) / 10000,
      y: Math.round(tmp.y * 10000) / 10000,
    });
  }
  return route;
}

function segmentsCross(a, b, c, d) {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const q = { x: d.x - c.x, y: d.y - c.y };
  const denom = r.x * q.y - r.y * q.x;
  if (Math.abs(denom) < 1e-12) return false;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / denom;
  const t = ((c.x - a.x) * q.y - (c.y - a.y) * q.x) / denom;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}

/** Index pairs (i, j) where the path crosses itself, ignoring neighbours. */
export function findSelfCrossings(path, skip = 4) {
  const hits = [];
  if (path.empty) return hits;
  const stride = Math.max(1, Math.round(path.n / 160));
  const pts = [];
  for (let i = 0; i <= path.n; i += stride) pts.push({ x: path.x[i], y: path.y[i], i });
  for (let a = 0; a < pts.length - 1; a++) {
    for (let b = a + 1 + Math.ceil(skip / stride); b < pts.length - 1; b++) {
      if (segmentsCross(pts[a], pts[a + 1], pts[b], pts[b + 1])) {
        hits.push([pts[a].i, pts[b].i]);
        if (hits.length >= 6) return hits;
      }
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Normalising raw model output into a course
// ---------------------------------------------------------------------------

function fixCoordinateScale(points) {
  // Some responses come back in 0..1000 pixel space. Rescale when every
  // value is outside 0..1 but inside a plausible 0..1000 range.
  let max = 0;
  for (const p of points) {
    if (!isNum(p.x) || !isNum(p.y)) continue;
    max = Math.max(max, p.x, p.y);
  }
  if (max <= 1.5) return { points, rescaled: false };
  if (max <= 1000) {
    return {
      points: points.map((p) => ({ ...p, x: p.x / 1000, y: p.y / 1000 })),
      rescaled: true,
    };
  }
  return { points, rescaled: false, tooLarge: true };
}

function clampToPage(p, margin = 0.004) {
  return { x: clamp(p.x, margin, 1 - margin), y: clamp(p.y, margin, 1 - margin) };
}

/**
 * Turn loosely typed input (model output, a stored sample, an edited course)
 * into a clean course. Problems are reported in `warnings` and structural
 * failures leave `course` null.
 */
export function normaliseCourse(raw, opts = {}) {
  const warnings = [];
  const aspect = isNum(opts.aspect) && opts.aspect > 0.2 ? opts.aspect : isNum(raw?.aspect) ? raw.aspect : 1.45;
  const source = opts.source || raw?.source || 'interpreted';

  let route = Array.isArray(raw?.route)
    ? raw.route
        .filter((p) => p && isNum(p.x) && isNum(p.y))
        .map((p) => ({ x: p.x, y: p.y }))
    : [];
  if (route.length < 2) {
    return { course: null, warnings, errors: [{ code: 'no_route', message: 'No route could be traced from the sketch.' }] };
  }

  const scaled = fixCoordinateScale(route);
  if (scaled.rescaled) warnings.push('Route coordinates were returned in pixel space and rescaled.');
  if (scaled.tooLarge) {
    return {
      course: null,
      warnings,
      errors: [{ code: 'off_page', message: 'The traced route falls outside the photo.' }],
    };
  }
  route = scaled.points;

  const offPage = route.filter((p) => p.x < -0.06 || p.x > 1.06 || p.y < -0.06 || p.y > 1.06);
  if (offPage.length > route.length * 0.25) {
    return {
      course: null,
      warnings,
      errors: [{ code: 'off_page', message: 'The traced route falls outside the photo.' }],
    };
  }
  route = dedupe(route.map((p) => clampToPage(p)));
  if (route.length < 2) {
    return { course: null, warnings, errors: [{ code: 'no_route', message: 'No route could be traced from the sketch.' }] };
  }

  // Start and finish marks. If the marks sit at the far end of the traced
  // line the trace simply ran backwards; flip it.
  const markDist = (mark, p) => (mark && isNum(mark.x) && isNum(mark.y) ? Math.hypot(mark.x - p.x, mark.y - p.y) : null);
  const startMark = raw?.start;
  const finishMark = raw?.finish;
  const dStartHead = markDist(startMark, route[0]);
  const dStartTail = markDist(startMark, route[route.length - 1]);
  if (dStartHead != null && dStartTail != null && dStartTail < dStartHead - 0.05) {
    route = route.slice().reverse();
    warnings.push('The route was traced from finish to start and has been reversed.');
  }
  const first = route[0];
  const last = route[route.length - 1];
  const startOff = markDist(startMark, first);
  const finishOff = markDist(finishMark, last);
  if (startOff != null && startOff > 0.14) warnings.push('The start mark is not at the beginning of the traced line.');
  if (finishOff != null && finishOff > 0.14) warnings.push('The finish mark is not at the end of the traced line.');

  const base = {
    version: COURSE_VERSION,
    id: typeof raw?.id === 'string' ? raw.id : `course-${Math.random().toString(36).slice(2, 8)}`,
    source,
    title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 60) : 'Untitled trail',
    aspect: Math.round(aspect * 1000) / 1000,
    route,
    landmarks: [],
  };
  if (typeof raw?.notes === 'string' && raw.notes.trim()) base.notes = raw.notes.trim().slice(0, 400);

  const path = buildPath(base);

  // Landmarks. `t` is the anchor along the route; `lx`/`ly` remember where
  // the handwritten label sat so the overlay can show it in place.
  const rawLandmarks = Array.isArray(raw?.landmarks) ? raw.landmarks : [];
  if (rawLandmarks.length > 14) warnings.push('Only the first 14 landmarks were kept.');
  let counter = 0;
  for (const lm of rawLandmarks.slice(0, 14)) {
    if (!lm || typeof lm !== 'object') continue;
    const type = normaliseLandmarkType(lm.type);
    if (!type) {
      warnings.push(`Skipped an unrecognised landmark (${String(lm.type).slice(0, 24)}).`);
      continue;
    }
    const hasXY = isNum(lm.x) && isNum(lm.y);
    let t = null;
    let labelPos = null;
    if (hasXY) {
      const fixed = fixCoordinateScale([{ x: lm.x, y: lm.y }]);
      const p = clampToPage(fixed.points[0]);
      const proj = path.project(p.x * aspect, p.y);
      if (proj.dist > 0.16 && !isNum(lm.t)) {
        warnings.push(`The ${type} mark is too far from the route to place it.`);
        continue;
      }
      if (proj.dist <= 0.16) {
        labelPos = p;
        t = proj.s / path.length;
      }
    }
    if (isNum(lm.t)) t = lm.t;
    if (t == null) {
      warnings.push(`The ${type} mark had no position and was skipped.`);
      continue;
    }
    t = clamp(t, 0.03, 0.97);
    const wordAt = isNum(lm.lx) && isNum(lm.ly) ? clampToPage(fixCoordinateScale([{ x: lm.lx, y: lm.ly }]).points[0]) : null;
    if (wordAt && (t < 0.05 || t > 0.95)) {
      // A mark that lands on the start or the finish while its word is
      // written well away from it has been anchored to the wrong end of the
      // trail. Move it to the stretch of trail its word is nearest to.
      const end = path.at(t * path.length);
      if (Math.hypot(wordAt.x * aspect - end.x, wordAt.y - end.y) > 0.1) {
        const inner = path.project(wordAt.x * aspect, wordAt.y, 0.1 * path.length, 0.9 * path.length);
        if (inner.dist < 0.16) {
          t = inner.s / path.length;
          warnings.push(`Moved the ${type} mark to the stretch of trail its label points at.`);
        }
      }
    }
    if (isNum(lm.lx) && isNum(lm.ly)) {
      // The word itself may sit away from the mark it points at.
      const fixed = fixCoordinateScale([{ x: lm.lx, y: lm.ly }]);
      const lp = clampToPage(fixed.points[0]);
      const anchorNow = path.at(t * path.length);
      if (Math.hypot(lp.x * aspect - anchorNow.x, lp.y - anchorNow.y) < 0.25) labelPos = lp;
    }
    const anchor = path.at(t * path.length);
    if (!labelPos) {
      // Park the label beside the trail, on the outside of the turn if any.
      const side = anchor.k >= 0 ? -1 : 1;
      labelPos = {
        x: anchor.x / aspect + (-anchor.ty * side * 0.05) / aspect,
        y: anchor.y + anchor.tx * side * 0.05,
      };
    }
    counter += 1;
    const label = typeof lm.label === 'string' && lm.label.trim() ? lm.label.trim().slice(0, 24) : type;
    if (/^(start|finish|fin|end|begin)$/i.test(label)) {
      // The word that marks the end of the route is not a feature on it.
      warnings.push(`Skipped "${label}", which marks the route rather than a feature on it.`);
      continue;
    }
    base.landmarks.push({
      id: typeof lm.id === 'string' && lm.id ? lm.id : `L${counter}`,
      type,
      label,
      t: Math.round(t * 10000) / 10000,
      lx: Math.round(labelPos.x * 10000) / 10000,
      ly: Math.round(labelPos.y * 10000) / 10000,
    });
  }
  base.landmarks.sort((a, b) => a.t - b.t);

  return { course: base, warnings, errors: [] };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const MIN_ROUTE_LENGTH = 0.5; // image heights
const MAX_ROUTE_LENGTH = 9;

/**
 * Check a normalised course is rideable. Errors block rendering; warnings
 * are shown but the course still plays.
 */
export function validateCourse(course) {
  const errors = [];
  const warnings = [];
  if (!course || !Array.isArray(course.route) || course.route.length < 2) {
    return { ok: false, errors: [{ code: 'no_route', message: 'There is no route to ride.' }], warnings };
  }
  const path = buildPath(course);
  if (path.length < MIN_ROUTE_LENGTH) {
    errors.push({
      code: 'route_too_short',
      message: 'The route is too short to ride. Draw one longer line from start to finish.',
    });
  }
  if (path.length > MAX_ROUTE_LENGTH) {
    errors.push({ code: 'route_too_long', message: 'The route wanders too much to ride in one run.' });
  }
  const crossings = findSelfCrossings(path);
  if (crossings.length) {
    errors.push({
      code: 'self_crossing',
      message: 'The route crosses itself, so the ride order is ambiguous. Redraw it as one line that never crosses.',
    });
  }

  const seen = new Set();
  let prevT = -1;
  for (const lm of course.landmarks || []) {
    if (!LANDMARK_TYPES.includes(lm.type)) {
      errors.push({ code: 'bad_landmark', message: `Unknown landmark type "${lm.type}".` });
    }
    if (!isNum(lm.t) || lm.t <= 0 || lm.t >= 1) {
      errors.push({ code: 'bad_landmark', message: `The ${lm.type} is not anchored to the route.` });
    }
    if (seen.has(lm.id)) errors.push({ code: 'bad_landmark', message: `Duplicate landmark id "${lm.id}".` });
    seen.add(lm.id);
    if (prevT >= 0 && lm.t - prevT < 0.012) {
      // A bridge on a creek is meant to share the spot.
      const pair = [course.landmarks.find((l) => l.t === prevT)?.type, lm.type].sort().join('+');
      if (pair !== 'bridge+creek') warnings.push(`Two landmarks (${pair.replace('+', ' and ')}) sit almost on top of each other.`);
    }
    prevT = lm.t;
  }

  for (const lm of course.landmarks || []) {
    if (lm.type === 'jump' && lm.t > 0.93) {
      errors.push({
        code: 'no_run_out',
        message: 'The jump lands too close to the finish. Move it earlier on the route.',
      });
    }
  }
  if (!(course.landmarks || []).length) {
    warnings.push('No landmarks were recognised, so the trail is plain.');
  }

  return { ok: errors.length === 0, errors, warnings, path };
}

// ---------------------------------------------------------------------------
// Text edits: a small set of operations applied to the current course
// ---------------------------------------------------------------------------

export const EDIT_OPERATIONS = [
  'move_landmark',
  'relax_turn',
  'tighten_turn',
  'replace_segment',
  'add_landmark',
  'remove_landmark',
  'relabel_landmark',
];

function landmarkById(course, id) {
  return (course.landmarks || []).find((l) => l.id === id) || null;
}

function resolveTurnAnchor(course, path, op) {
  if (typeof op.id === 'string' && op.id) {
    const lm = landmarkById(course, op.id);
    if (lm) return { t: lm.t, label: lm.label, id: lm.id };
  }
  if (isNum(op.t)) return { t: clamp(op.t, 0.02, 0.98), label: 'that turn', id: null };
  const hairpins = (course.landmarks || []).filter((l) => l.type === 'hairpin');
  if (hairpins.length) {
    const lm = hairpins[hairpins.length - 1];
    return { t: lm.t, label: lm.label, id: lm.id };
  }
  // Fall back to the sharpest turn on the route.
  let best = 0;
  let bestK = 0;
  for (let i = 0; i <= path.n; i++) {
    if (Math.abs(path.curvature[i]) > bestK) {
      bestK = Math.abs(path.curvature[i]);
      best = i;
    }
  }
  return { t: best / path.n, label: 'the sharpest turn', id: null };
}

function turnApex(path, t) {
  const centre = Math.round(clamp(t, 0, 1) * path.n);
  const span = Math.max(3, Math.round(path.n * 0.09));
  let best = centre;
  let bestK = 0;
  for (let i = Math.max(0, centre - span); i <= Math.min(path.n, centre + span); i++) {
    if (Math.abs(path.curvature[i]) > bestK) {
      bestK = Math.abs(path.curvature[i]);
      best = i;
    }
  }
  return { index: best, curvature: path.curvature[best] };
}

function hermitePoints(p0, t0, p1, t1, n) {
  const chord = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1e-6;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    out.push({
      x: h00 * p0.x + h10 * t0.x * chord + h01 * p1.x + h11 * t1.x * chord,
      y: h00 * p0.y + h10 * t0.y * chord + h01 * p1.y + h11 * t1.y * chord,
    });
  }
  return out;
}

/**
 * Rebuild one turn with a different radius. The turn is replaced by a clean
 * arc that is tangent to the incoming and outgoing legs; the legs only move
 * inside a window around the turn, so the rest of the trail is untouched.
 * `amount` > 0 widens the turn, < 0 tightens it.
 */
function reshapeTurn(path, t, amount) {
  const apex = turnApex(path, t);
  const peak = Math.abs(apex.curvature);
  if (peak < 1.5) {
    return { ok: false, message: 'There is no real turn there to reshape.' };
  }
  const sign = apex.curvature >= 0 ? 1 : -1;
  const floor = peak * 0.22;
  let a0 = apex.index;
  let a1 = apex.index;
  while (a0 > 0 && Math.abs(path.curvature[a0]) > floor) a0--;
  while (a1 < path.n && Math.abs(path.curvature[a1]) > floor) a1++;

  const rOld = 1 / peak;
  const A = { x: path.x[a0], y: path.y[a0] };
  const B = { x: path.x[a1], y: path.y[a1] };
  const hA = path.heading[a0];
  const hB = path.heading[a1];
  const u = { x: Math.cos(hA), y: Math.sin(hA) };
  const v = { x: Math.cos(hB), y: Math.sin(hB) };
  let theta = hB - hA;
  while (theta > Math.PI) theta -= Math.PI * 2;
  while (theta < -Math.PI) theta += Math.PI * 2;
  const absTheta = Math.abs(theta);
  const rTarget = rOld * (1 + amount);
  const padMin = Math.max(6, Math.round(path.n * 0.05));
  const padMax = Math.max(padMin + 1, Math.round(path.n * 0.22));
  const det = u.x * v.y - u.y * v.x;

  let dirIn;
  let dirOut;
  let Ap;
  let Bp;
  let O;
  let rNew;
  let sweep;
  let pad;

  if (absTheta < 2.5 && Math.abs(det) > 0.2) {
    // Open bend: cut the corner earlier with a larger arc.
    const wx = B.x - A.x;
    const wy = B.y - A.y;
    const s = (wx * v.y - wy * v.x) / det;
    if (!(s > 1e-4)) return { ok: false, message: 'That turn is too shallow to reshape.' };
    const C = { x: A.x + u.x * s, y: A.y + u.y * s };
    const tanHalf = Math.tan(absTheta / 2);
    const want = Math.max(0, rTarget - rOld) * tanHalf;
    pad = clamp(Math.ceil(Math.max(path.step * padMin, 1.8 * want) / path.step), padMin, padMax);
    rNew = Math.max(Math.min(rTarget, (s + 0.6 * pad * path.step) / tanHalf), rOld * 0.4);
    const dNew = rNew * tanHalf;
    Ap = { x: C.x - u.x * dNew, y: C.y - u.y * dNew };
    Bp = { x: C.x + v.x * dNew, y: C.y + v.y * dNew };
    const nIn = { x: -u.y * sign, y: u.x * sign };
    O = { x: Ap.x + nIn.x * rNew, y: Ap.y + nIn.y * rNew };
    dirIn = u;
    dirOut = v;
    sweep = sign * absTheta;
  } else {
    // Switchback: the legs run almost parallel, so the only way to give the
    // turn more room is to spread the legs apart and rebuild the U.
    let dx = u.x - v.x;
    let dy = u.y - v.y;
    const dl = Math.hypot(dx, dy) || 1e-6;
    dx /= dl;
    dy /= dl;
    const M = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
    let nx = -dy;
    let ny = dx;
    let offA = (A.x - M.x) * nx + (A.y - M.y) * ny;
    if (offA < 0) {
      nx = -nx;
      ny = -ny;
      offA = -offA;
    }
    const half = Math.max(offA, 1e-4);
    const delta = rTarget - half;
    pad = clamp(Math.ceil(Math.max(path.step * padMin, 5 * Math.abs(delta)) / path.step), padMin, padMax);
    const capped = clamp(delta, -0.45 * half, (pad * path.step) / 5);
    rNew = half + capped;
    const P = { x: path.x[apex.index], y: path.y[apex.index] };
    const along = (P.x - M.x) * dx + (P.y - M.y) * dy;
    O = { x: M.x + dx * along, y: M.y + dy * along };
    Ap = { x: O.x + nx * rNew, y: O.y + ny * rNew };
    Bp = { x: O.x - nx * rNew, y: O.y - ny * rNew };
    dirIn = { x: dx, y: dy };
    dirOut = { x: -dx, y: -dy };
    sweep = (nx * dy - ny * dx >= 0 ? 1 : -1) * Math.PI;
  }

  const i0 = Math.max(0, a0 - pad);
  const i1 = Math.min(path.n, a1 + pad);
  if (i1 - i0 < 6) return { ok: false, message: 'That turn is too small to reshape.' };
  const W0 = { x: path.x[i0], y: path.y[i0] };
  const W1 = { x: path.x[i1], y: path.y[i1] };
  const t0 = { x: Math.cos(path.heading[i0]), y: Math.sin(path.heading[i0]) };
  const t1 = { x: Math.cos(path.heading[i1]), y: Math.sin(path.heading[i1]) };

  const nLead = Math.max(4, Math.round(Math.max(path.step, Math.hypot(Ap.x - W0.x, Ap.y - W0.y)) / path.step));
  const nTail = Math.max(4, Math.round(Math.max(path.step, Math.hypot(W1.x - Bp.x, W1.y - Bp.y)) / path.step));
  const lead = hermitePoints(W0, t0, Ap, dirIn, nLead);
  const arcN = Math.max(6, Math.round((Math.abs(sweep) * rNew) / path.step));
  const aStart = Math.atan2(Ap.y - O.y, Ap.x - O.x);
  const arc = [];
  for (let i = 0; i <= arcN; i++) {
    const ang = aStart + (sweep * i) / arcN;
    arc.push({ x: O.x + Math.cos(ang) * rNew, y: O.y + Math.sin(ang) * rNew });
  }
  const tail = hermitePoints(Bp, dirOut, W1, t1, nTail);
  const mid = arc[Math.floor(arc.length / 2)];

  const xs = [];
  const ys = [];
  for (let i = 0; i <= i0; i++) {
    xs.push(path.x[i]);
    ys.push(path.y[i]);
  }
  for (const p of lead) {
    xs.push(p.x);
    ys.push(p.y);
  }
  for (const p of arc.slice(1)) {
    xs.push(p.x);
    ys.push(p.y);
  }
  for (const p of tail.slice(1)) {
    xs.push(p.x);
    ys.push(p.y);
  }
  for (let i = i1 + 1; i <= path.n; i++) {
    xs.push(path.x[i]);
    ys.push(path.y[i]);
  }
  return { ok: true, xs, ys, i0, i1, rOld, rNew, apexPoint: mid };
}

/** True when the rebuilt stretch leaves the page or crowds the rest of the trail. */
function reshapeIsClear(path, shaped, aspect) {
  const lastInside = shaped.xs.length - (path.n - shaped.i1);
  for (let i = shaped.i0; i <= lastInside; i++) {
    const x = shaped.xs[i] / aspect;
    const y = shaped.ys[i];
    if (x < 0.01 || x > 0.99 || y < 0.01 || y > 0.99) return 'page';
  }
  const stride = Math.max(1, Math.round(path.n / 120));
  // Ignore the trail right beside the window: the rebuilt stretch has to
  // join it, so being close there is expected.
  const gap = 0.04;
  const s0 = path.s[shaped.i0] - gap;
  const s1 = path.s[shaped.i1] + gap;
  for (let i = 0; i < shaped.xs.length; i += stride) {
    const inside = i >= shaped.i0 && i <= lastInside;
    if (!inside) continue;
    for (let j = 0; j <= path.n; j += stride) {
      if (path.s[j] > s0 && path.s[j] < s1) continue;
      if (Math.hypot(shaped.xs[i] - path.x[j], shaped.ys[i] - path.y[j]) < 0.015) return 'trail';
    }
  }
  return null;
}

function pathFromSamples(aspect, xs, ys) {
  const route = [];
  for (let i = 0; i < xs.length; i++) {
    route.push({ x: xs[i] / aspect, y: ys[i] });
  }
  return buildPath({ aspect, route });
}

function reanchorLandmarks(course, path, keep = null) {
  for (const lm of course.landmarks) {
    if (keep && keep.has(lm.id)) continue;
    const anchor = path.at(lm.t * path.length);
    const side = anchor.k >= 0 ? -1 : 1;
    lm.lx = Math.round((anchor.x / path.aspect + (-anchor.ty * side * 0.05) / path.aspect) * 10000) / 10000;
    lm.ly = Math.round((anchor.y + anchor.tx * side * 0.05) * 10000) / 10000;
  }
}

function minLandmarkGap(course, t, ignoreId) {
  let gap = Infinity;
  for (const lm of course.landmarks) {
    if (lm.id === ignoreId) continue;
    gap = Math.min(gap, Math.abs(lm.t - t));
  }
  return gap;
}

/**
 * Apply model-proposed operations to a course. Every operation is checked;
 * if any fails the original course is returned untouched with an explanation.
 */
export function applyOperations(course, operations) {
  if (!Array.isArray(operations) || !operations.length) {
    return { ok: false, course, changes: [], error: 'No change was described.' };
  }
  const next = JSON.parse(JSON.stringify(course));
  let path = buildPath(next);
  const changes = [];
  // Landmarks are tracked by where they sit on the page, so a rebuilt stretch
  // of trail carries its landmarks along with it.
  const anchors = new Map(next.landmarks.map((lm) => [lm.id, path.at(lm.t * path.length)]));
  const round4 = (v) => Math.round(v * 10000) / 10000;

  const settle = ({ apexId = null, apexPoint = null } = {}) => {
    let apexT = null;
    if (apexPoint) apexT = path.project(apexPoint.x, apexPoint.y).s / path.length;
    for (const lm of next.landmarks) {
      if (apexId && lm.id === apexId && apexT != null) {
        lm.t = round4(clamp(apexT, 0.03, 0.97));
        continue;
      }
      const p = anchors.get(lm.id);
      if (!p) continue;
      lm.t = round4(clamp(path.project(p.x, p.y).s / path.length, 0.03, 0.97));
    }
    for (const lm of next.landmarks) {
      const p = path.at(lm.t * path.length);
      anchors.set(lm.id, { x: p.x, y: p.y });
    }
    return apexT;
  };

  for (const op of operations) {
    if (!op || typeof op !== 'object' || !EDIT_OPERATIONS.includes(op.op)) {
      return { ok: false, course, changes, error: `I can't apply a "${String(op?.op)}" change.` };
    }
    if (op.op === 'move_landmark') {
      const lm = landmarkById(next, op.id);
      if (!lm) return { ok: false, course, changes, error: `There is no landmark called "${String(op.id)}" on this trail.` };
      if (!isNum(op.t)) return { ok: false, course, changes, error: `I couldn't work out where to move the ${lm.label}.` };
      const t = clamp(op.t, 0.03, 0.97);
      if (Math.abs(t - lm.t) < 0.01) {
        return { ok: false, course, changes, error: `The ${lm.label} is already there.` };
      }
      if (minLandmarkGap(next, t, lm.id) < 0.015) {
        return { ok: false, course, changes, error: `There is no room for the ${lm.label} there; another landmark is in the way.` };
      }
      if (lm.type === 'jump' && t > 0.93) {
        return { ok: false, course, changes, error: 'There is not enough trail after that point to land the jump.' };
      }
      const from = lm.t;
      lm.t = round4(t);
      const p = path.at(lm.t * path.length);
      anchors.set(lm.id, { x: p.x, y: p.y });
      changes.push({ kind: 'landmark_moved', id: lm.id, type: lm.type, label: lm.label, fromT: from, toT: lm.t });
    } else if (op.op === 'relax_turn' || op.op === 'tighten_turn') {
      const amount = isNum(op.amount) ? clamp(Math.abs(op.amount), 0.1, 1) : 0.45;
      const signed = op.op === 'relax_turn' ? amount : -amount * 0.6;
      const anchor = resolveTurnAnchor(next, path, op);
      const shaped = reshapeTurn(path, anchor.t, signed);
      if (!shaped.ok) return { ok: false, course, changes, error: shaped.message };
      const clash = reshapeIsClear(path, shaped, path.aspect);
      if (clash === 'page') {
        return { ok: false, course, changes, error: `Reshaping ${anchor.label} would push it off the page.` };
      }
      if (clash === 'trail') {
        return { ok: false, course, changes, error: `Reshaping ${anchor.label} would run it into another part of the trail.` };
      }
      const rebuilt = buildPath({
        aspect: path.aspect,
        route: shaped.xs.map((x, i) => ({ x: x / path.aspect, y: shaped.ys[i] })),
      });
      if (findSelfCrossings(rebuilt).length) {
        return { ok: false, course, changes, error: `Reshaping ${anchor.label} would cross another part of the trail.` };
      }
      const beforeR = shaped.rOld;
      path = rebuilt;
      next.route = pathToRoute(path);
      path = buildPath(next);
      const apexT = settle({ apexId: anchor.id, apexPoint: shaped.apexPoint });
      const afterR = 1 / Math.max(1e-6, Math.abs(turnApex(path, apexT).curvature));
      if (op.op === 'relax_turn' && afterR < beforeR * 1.08) {
        return { ok: false, course, changes, error: `I couldn't give ${anchor.label} more room without moving the rest of the trail.` };
      }
      if (op.op === 'tighten_turn' && afterR > beforeR * 0.95) {
        return { ok: false, course, changes, error: `I couldn't make ${anchor.label} any tighter.` };
      }
      changes.push({
        kind: op.op === 'relax_turn' ? 'turn_relaxed' : 'turn_tightened',
        id: anchor.id,
        label: anchor.label,
        t: round4(apexT),
        fromT: round4(shaped.i0 / path.n),
        toT: round4(shaped.i1 / path.n),
        radiusBefore: Math.round(beforeR * 1000) / 1000,
        radiusAfter: Math.round(afterR * 1000) / 1000,
      });
    } else if (op.op === 'replace_segment') {
      if (!isNum(op.fromT) || !isNum(op.toT) || !Array.isArray(op.points) || op.points.length < 2) {
        return { ok: false, course, changes, error: 'The redrawn section was incomplete.' };
      }
      const fromT = clamp(Math.min(op.fromT, op.toT), 0, 1);
      const toT = clamp(Math.max(op.fromT, op.toT), 0, 1);
      if (toT - fromT < 0.03) return { ok: false, course, changes, error: 'The section to redraw is too short.' };
      const scaled = fixCoordinateScale(op.points.filter((p) => p && isNum(p.x) && isNum(p.y)));
      const pts = scaled.points.map((p) => ({ x: p.x * path.aspect, y: p.y }));
      if (pts.length < 2) return { ok: false, course, changes, error: 'The redrawn section was incomplete.' };
      const a = path.at(fromT * path.length);
      const b = path.at(toT * path.length);
      if (Math.hypot(pts[0].x - a.x, pts[0].y - a.y) > 0.08 || Math.hypot(pts[pts.length - 1].x - b.x, pts[pts.length - 1].y - b.y) > 0.08) {
        return { ok: false, course, changes, error: 'The redrawn section does not join the rest of the trail.' };
      }
      const i0 = Math.round(fromT * path.n);
      const i1 = Math.round(toT * path.n);
      const xs = path.x.slice(0, i0 + 1);
      const ys = path.y.slice(0, i0 + 1);
      for (let i = 1; i < pts.length - 1; i++) {
        xs.push(pts[i].x);
        ys.push(pts[i].y);
      }
      for (let i = i1; i <= path.n; i++) {
        xs.push(path.x[i]);
        ys.push(path.y[i]);
      }
      const after = pathFromSamples(path.aspect, xs, ys);
      if (findSelfCrossings(after).length) {
        return { ok: false, course, changes, error: 'The redrawn section crosses the rest of the trail.' };
      }
      path = after;
      next.route = pathToRoute(path);
      path = buildPath(next);
      settle();
      changes.push({ kind: 'segment_replaced', fromT: round4(fromT), toT: round4(toT) });
    } else if (op.op === 'add_landmark') {
      const type = normaliseLandmarkType(op.type);
      if (!type) return { ok: false, course, changes, error: `I can't build a "${String(op.type)}" on this trail.` };
      if (!isNum(op.t)) return { ok: false, course, changes, error: `I couldn't work out where to put the ${type}.` };
      const t = clamp(op.t, 0.03, 0.97);
      if (minLandmarkGap(next, t, null) < 0.015) {
        return { ok: false, course, changes, error: 'There is no room for another landmark there.' };
      }
      if (next.landmarks.length >= 14) return { ok: false, course, changes, error: 'This trail already has as many landmarks as it can carry.' };
      const id = `L${next.landmarks.length + 1 + Math.floor(Math.random() * 90)}`;
      const anchor = path.at(t * path.length);
      next.landmarks.push({
        id,
        type,
        label: typeof op.label === 'string' && op.label.trim() ? op.label.trim().slice(0, 24) : type,
        t: round4(t),
        lx: 0.5,
        ly: 0.5,
      });
      anchors.set(id, { x: anchor.x, y: anchor.y });
      changes.push({ kind: 'landmark_added', id, type, label: type, toT: round4(t) });
    } else if (op.op === 'remove_landmark') {
      const lm = landmarkById(next, op.id);
      if (!lm) return { ok: false, course, changes, error: `There is no landmark called "${String(op.id)}" to remove.` };
      next.landmarks = next.landmarks.filter((l) => l.id !== lm.id);
      anchors.delete(lm.id);
      changes.push({ kind: 'landmark_removed', id: lm.id, type: lm.type, label: lm.label, fromT: lm.t });
    } else if (op.op === 'relabel_landmark') {
      const lm = landmarkById(next, op.id);
      if (!lm) return { ok: false, course, changes, error: `There is no landmark called "${String(op.id)}" to rename.` };
      const label = typeof op.label === 'string' ? op.label.trim().slice(0, 24) : '';
      if (!label) return { ok: false, course, changes, error: 'The new label was empty.' };
      const from = lm.label;
      lm.label = label;
      changes.push({ kind: 'landmark_relabelled', id: lm.id, type: lm.type, from, to: label });
    }
  }

  next.landmarks.sort((a, b) => a.t - b.t);
  reanchorLandmarks(next, path);
  next.source = 'edited';
  next.id = `${course.id}-edit${Math.random().toString(36).slice(2, 6)}`;
  const check = validateCourse(next);
  if (!check.ok) {
    return { ok: false, course, changes: [], error: check.errors[0].message };
  }
  return { ok: true, course: next, changes, warnings: check.warnings };
}

/** What changed between two courses, in a form the map can draw. */
export function diffCourses(before, after) {
  const out = {
    moved: [],
    added: [],
    removed: [],
    relabelled: [],
    ranges: [],
    routeChanged: false,
  };
  const a = buildPath(before);
  const b = buildPath(after);
  const beforeLm = new Map((before.landmarks || []).map((l) => [l.id, l]));
  const afterLm = new Map((after.landmarks || []).map((l) => [l.id, l]));
  for (const [id, lm] of afterLm) {
    const prev = beforeLm.get(id);
    if (!prev) {
      out.added.push(lm);
      continue;
    }
    if (prev.label !== lm.label) out.relabelled.push({ id, from: prev.label, to: lm.label });
    // Compare where the landmark sits on the page, not its t, so a change in
    // trail length elsewhere does not read as a move.
    const pa = a.at(prev.t * a.length);
    const pb = b.at(lm.t * b.length);
    if (Math.hypot(pa.x - pb.x, pa.y - pb.y) > 0.012) {
      out.moved.push({ id, type: lm.type, label: lm.label, fromT: prev.t, toT: lm.t });
    }
  }
  for (const [id, lm] of beforeLm) if (!afterLm.has(id)) out.removed.push(lm);

  if (!a.empty && !b.empty) {
    const samples = 160;
    const pb = {};
    let start = null;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      b.at(t * b.length, pb);
      const moved = a.project(pb.x, pb.y).dist > 0.006;
      if (moved && start == null) start = t;
      if (!moved && start != null) {
        out.ranges.push({ fromT: start, toT: t });
        start = null;
      }
    }
    if (start != null) out.ranges.push({ fromT: start, toT: 1 });
    out.routeChanged = out.ranges.length > 0;
  }
  return out;
}

/** Compact description of a course for the edit prompt. */
export function describeCourse(course, maxPoints = 40) {
  const path = buildPath(course);
  const route = [];
  const tmp = {};
  for (let i = 0; i <= maxPoints; i++) {
    const t = i / maxPoints;
    path.at(t * path.length, tmp);
    route.push(`${t.toFixed(3)}: (${(tmp.x / path.aspect).toFixed(3)}, ${tmp.y.toFixed(3)})`);
  };
  const landmarks = (course.landmarks || [])
    .map((l) => `  ${l.id}  type=${l.type}  label="${l.label}"  t=${l.t.toFixed(3)}`)
    .join('\n');
  return [
    `title: ${course.title}`,
    `route length: ${path.length.toFixed(2)} image heights`,
    'route (t along the trail: x, y in normalised photo coordinates, y down):',
    route.join('\n'),
    'landmarks:',
    landmarks || '  (none)',
  ].join('\n');
}
