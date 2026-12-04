// Turns a course into a small world: a heightfield, the trail cut into it,
// water, bridges, jumps and the things a rider can hit. Pure maths, no
// rendering, so the same numbers drive the mesh, the physics and the props.

import { buildPath } from '../../shared/course.js';
import { makeNoise, hashString } from '../util/noise.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export const TARGET_RIDE_LENGTH = 320; // metres of trail for a ~30 second run
export const TRAIL_HALF_WIDTH = 1.7;
const CELL = 1.25;

function boxSmooth(values, radius, passes = 1) {
  const n = values.length;
  let src = Float64Array.from(values);
  for (let p = 0; p < passes; p++) {
    const out = new Float64Array(n);
    let sum = 0;
    let count = 0;
    for (let i = -radius; i <= radius; i++) {
      if (i >= 0 && i < n) {
        sum += src[i];
        count++;
      }
    }
    for (let i = 0; i < n; i++) {
      out[i] = sum / count;
      const add = i + radius + 1;
      const drop = i - radius;
      if (add < n) {
        sum += src[add];
        count++;
      }
      if (drop >= 0) {
        sum -= src[drop];
        count--;
      }
    }
    src = out;
  }
  return src;
}

function limitSlope(values, ds, maxSlope) {
  const out = Float64Array.from(values);
  const n = out.length;
  const lim = maxSlope * ds;
  for (let i = 1; i < n; i++) out[i] = clamp(out[i], out[i - 1] - lim, out[i - 1] + lim);
  for (let i = n - 2; i >= 0; i--) out[i] = clamp(out[i], out[i + 1] - lim, out[i + 1] + lim);
  return out;
}

/**
 * @param course normalised course
 * @returns world description used by the scene and the ride
 */
export function buildWorld(course, opts = {}) {
  const path = buildPath(course);
  if (path.empty) throw new Error('The course has no route.');
  const aspect = path.aspect;
  const S = clamp((opts.targetLength || TARGET_RIDE_LENGTH) / path.length, 110, 300); // metres per image height
  const seed = opts.seed ?? hashString(`${course.id || 'course'}:${course.title || ''}`);
  const { noise, fbm, random } = makeNoise(seed);
  const halfWidth = TRAIL_HALF_WIDTH;

  const pageW = aspect * S;
  const pageD = S;
  const margin = 0.32 * S;
  const minX = -pageW / 2 - margin;
  const maxX = pageW / 2 + margin;
  const minZ = -pageD / 2 - margin;
  const maxZ = pageD / 2 + margin;

  // ---- trail samples, one per metre -------------------------------------
  const lengthM = path.length * S;
  const ds = 1;
  const m = Math.max(12, Math.round(lengthM / ds));
  const T = {
    n: m + 1,
    ds: lengthM / m,
    length: lengthM,
    s: new Float64Array(m + 1),
    x: new Float64Array(m + 1),
    z: new Float64Array(m + 1),
    tx: new Float64Array(m + 1),
    tz: new Float64Array(m + 1),
    k: new Float64Array(m + 1),
    base: new Float64Array(m + 1),
    h: new Float64Array(m + 1),
    bank: new Float64Array(m + 1),
  };
  const tmp = {};
  for (let i = 0; i <= m; i++) {
    path.at((path.length * i) / m, tmp);
    T.s[i] = (lengthM * i) / m;
    T.x[i] = (tmp.x - aspect / 2) * S;
    T.z[i] = (tmp.y - 0.5) * S;
    T.tx[i] = tmp.tx;
    T.tz[i] = tmp.ty;
    T.k[i] = tmp.k / S; // 1/metres
  }

  // ---- landmarks --------------------------------------------------------
  const features = { jumps: [], drops: [], creeks: [], bridges: [], rocks: [], trees: [], hairpins: [], bumps: [], rollers: [] };
  for (const lm of course.landmarks || []) {
    const s = clamp(lm.t, 0, 1) * lengthM;
    const i = clamp(Math.round(s / T.ds), 0, m);
    const at = { s, i, x: T.x[i], z: T.z[i], tx: T.tx[i], tz: T.tz[i], id: lm.id, label: lm.label, type: lm.type, kind: 'kicker' };
    if (lm.type === 'jump') features.jumps.push(at);
    else if (lm.type === 'drop') features.drops.push(at);
    else if (lm.type === 'creek') features.creeks.push(at);
    else if (lm.type === 'bridge') features.bridges.push(at);
    else if (lm.type === 'rock') features.rocks.push(at);
    else if (lm.type === 'tree') features.trees.push(at);
    else if (lm.type === 'hairpin') features.hairpins.push(at);
    else if (lm.type === 'ridge' || lm.type === 'viewpoint') features.bumps.push(at);
  }

  // ---- air on the straights ---------------------------------------------
  // A drawn trail rarely has enough jumps in it, so the builder adds its own
  // on the straight stretches: a tabletop every so often and a run of rollers
  // in between. They keep clear of anything the sketch asked for.
  const taken = features.jumps.concat(features.drops, features.creeks, features.bridges, features.hairpins, features.rocks)
    .map((f) => f.s);
  const clearAt = (s, pad) => taken.every((t) => Math.abs(t - s) > pad);
  const straightAt = (s) => {
    const i = clamp(Math.round(s / T.ds), 0, m);
    for (let k = -8; k <= 8; k++) {
      const j = clamp(i + k, 0, m);
      if (Math.abs(T.k[j]) > 0.022) return false;
    }
    return true;
  };
  let nextTable = 46 + random() * 20;
  let nextRollers = 22 + random() * 10;
  for (let s = 26; s < lengthM - 34; s += 2) {
    if (s >= nextTable && straightAt(s) && clearAt(s, 17)) {
      const i = clamp(Math.round(s / T.ds), 0, m);
      features.jumps.push({ s, i, x: T.x[i], z: T.z[i], tx: T.tx[i], tz: T.tz[i], id: `T${features.jumps.length + 1}`, label: 'tabletop', type: 'jump', kind: 'tabletop' });
      taken.push(s);
      nextTable = s + 70 + random() * 25;
      nextRollers = s + 30;
      s += 20;
    } else if (s >= nextRollers && straightAt(s) && clearAt(s, 13)) {
      const i = clamp(Math.round(s / T.ds), 0, m);
      features.rollers.push({ s, i, x: T.x[i], z: T.z[i], tx: T.tx[i], tz: T.tz[i], kind: 'rollers' });
      taken.push(s, s + 15);
      nextRollers = s + 34 + random() * 14;
      s += 18;
    }
  }

  // ---- hills ------------------------------------------------------------
  const bumps = features.bumps.map((b) => ({ x: b.x, z: b.z, h: b.type === 'ridge' ? 9 : 6, r: 26 }));
  const pageMask = (x, z) => {
    const over = Math.max(Math.abs(x) - pageW / 2, Math.abs(z) - pageD / 2, 0);
    return 1 - smoothstep(0.08 * S, margin, over);
  };
  const baseAt = (x, z) => {
    let h = 33 * (fbm(x / 78 + 3.1, z / 78 - 1.7, 4) - 0.44);
    h += 4.5 * (fbm(x / 21, z / 21, 2) - 0.5);
    for (const b of bumps) {
      const d2 = (x - b.x) ** 2 + (z - b.z) ** 2;
      h += b.h * Math.exp(-d2 / (2 * b.r * b.r));
    }
    return h * pageMask(x, z);
  };

  for (let i = 0; i <= m; i++) T.base[i] = baseAt(T.x[i], T.z[i]);
  let profile = boxSmooth(T.base, 12, 2);
  profile = limitSlope(profile, T.ds, 0.3);

  // ---- creeks -----------------------------------------------------------
  const distToTrailRaw = (x, z) => {
    let best = Infinity;
    for (let i = 0; i <= m; i += 2) {
      const d2 = (T.x[i] - x) ** 2 + (T.z[i] - z) ** 2;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };

  const creeks = features.creeks.map((c) => {
    const nx = -c.tz;
    const nz = c.tx;
    const reach = Math.min(0.62 * S, 110);
    const steps = 23;
    // A creek runs out from the crossing until it would meet another part of
    // the trail, so it never cuts the route twice.
    const distToOtherTrail = (x, z) => {
      let best = Infinity;
      for (let i = 0; i <= m; i += 2) {
        // The stretch it starts from does not count, or the creek would stop
        // the moment it left the crossing.
        if (Math.abs(T.s[i] - c.s) < 28) continue;
        const d2 = (T.x[i] - x) ** 2 + (T.z[i] - z) ** 2;
        if (d2 < best) best = d2;
      }
      return Math.sqrt(best);
    };
    const arm = (sign) => {
      const pts = [];
      for (let k = 1; k <= steps; k++) {
        const u = sign * (k / steps) * reach;
        // A gentle meander that is exactly zero at the crossing so the creek
        // meets the trail where the label says it does.
        const wobble = (noise(u / 26 + 11.3, c.i * 0.37) - 0.5) * 18 * smoothstep(0, 22, Math.abs(u));
        const x = c.x + nx * u + c.tx * wobble;
        const z = c.z + nz * u + c.tz * wobble;
        if (Math.abs(u) > 6 && distToOtherTrail(x, z) < 15) break;
        if (x < minX + 4 || x > maxX - 4 || z < minZ + 4 || z > maxZ - 4) break;
        pts.push({ x, z });
      }
      return pts;
    };
    const points = [...arm(-1).reverse(), { x: c.x, z: c.z }, ...arm(1)];
    const bed = profile[c.i] - 2.1;
    const bridged = features.bridges.some((b) => Math.abs(b.s - c.s) < 10);
    return { ...c, points, bed, level: bed + 0.45, halfWidth: 3.1, bridged };
  });

  // ---- trail profile with features --------------------------------------
  const h = Float64Array.from(profile);
  for (const c of creeks) {
    if (c.bridged) continue;
    for (let i = Math.max(0, c.i - 12); i <= Math.min(m, c.i + 12); i++) {
      const d = Math.abs(T.s[i] - c.s);
      h[i] = Math.min(h[i], lerp(c.bed, h[i], smoothstep(2.4, 9, d)));
    }
  }
  for (const b of features.bridges) {
    // A bridge with no creek still needs something to span.
    if (creeks.some((c) => Math.abs(c.s - b.s) < 10)) continue;
    for (let i = Math.max(0, b.i - 8); i <= Math.min(m, b.i + 8); i++) {
      const d = Math.abs(T.s[i] - b.s);
      h[i] = Math.min(h[i], lerp(profile[b.i] - 1.5, h[i], smoothstep(1.5, 7, d)));
    }
  }
  for (const j of features.jumps) {
    const lip = j.s;
    const top = j.kind === 'tabletop' ? 2.0 : 2.4;
    const run = j.kind === 'tabletop' ? 7.5 : 8.5;
    j.landS = lip + (j.kind === 'tabletop' ? 9 : 6.5);
    for (let i = Math.max(0, j.i - 12); i <= Math.min(m, j.i + 26); i++) {
      const s = T.s[i];
      if (s <= lip) {
        h[i] += top * Math.pow(clamp((s - (lip - run)) / run, 0, 1), 1.7);
      } else if (j.kind === 'tabletop') {
        // A flat top to land on, then a ramp down.
        h[i] += top * (1 - smoothstep(0, 1, (s - (lip + 4)) / 7));
      } else if (s <= lip + 5.5) {
        h[i] -= 1.7 * Math.sin((Math.PI * (s - lip)) / 5.5);
      } else {
        h[i] += 1.5 * (1 - smoothstep(0, 1, (s - (lip + 5.5)) / 13));
      }
    }
  }
  for (const r of features.rollers) {
    for (let i = Math.max(0, r.i - 8); i <= Math.min(m, r.i + 26); i++) {
      const s = T.s[i];
      for (let k = 0; k < 3; k++) {
        const u = (s - (r.s + k * 7.5)) / 7.5;
        if (Math.abs(u) < 0.5) h[i] += 0.85 * Math.pow(Math.cos(u * Math.PI), 2);
      }
    }
  }
  for (const d of features.drops) {
    for (let i = Math.max(0, d.i - 18); i <= Math.min(m, d.i + 6); i++) {
      const s = T.s[i];
      h[i] += 1.9 * smoothstep(d.s - 15, d.s - 1.2, s) * (1 - smoothstep(d.s - 1.2, d.s + 2.6, s));
    }
  }
  T.h = h;

  const bankRaw = new Float64Array(m + 1);
  for (let i = 0; i <= m; i++) bankRaw[i] = -clamp(T.k[i] * 7.5, -0.42, 0.42);
  T.bank = boxSmooth(bankRaw, 4, 1);

  // ---- spatial lookup for the trail -------------------------------------
  const bucket = 8;
  const bx = Math.ceil((maxX - minX) / bucket) + 1;
  const bz = Math.ceil((maxZ - minZ) / bucket) + 1;
  const buckets = new Array(bx * bz);
  for (let i = 0; i <= m; i++) {
    const ix = clamp(Math.floor((T.x[i] - minX) / bucket), 0, bx - 1);
    const iz = clamp(Math.floor((T.z[i] - minZ) / bucket), 0, bz - 1);
    const key = iz * bx + ix;
    (buckets[key] || (buckets[key] = [])).push(i);
  }
  /** Nearest trail sample: index, distance and signed lateral offset. */
  const nearestTrail = (x, z, out = {}) => {
    const ix = Math.floor((x - minX) / bucket);
    const iz = Math.floor((z - minZ) / bucket);
    let best = Infinity;
    let bi = -1;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const cx = ix + dx;
        const cz = iz + dz;
        if (cx < 0 || cz < 0 || cx >= bx || cz >= bz) continue;
        const list = buckets[cz * bx + cx];
        if (!list) continue;
        for (const i of list) {
          const d2 = (T.x[i] - x) ** 2 + (T.z[i] - z) ** 2;
          if (d2 < best) {
            best = d2;
            bi = i;
          }
        }
      }
    }
    if (bi < 0) {
      out.i = -1;
      out.dist = Infinity;
      out.d = 0;
      return out;
    }
    out.i = bi;
    out.dist = Math.sqrt(best);
    // Positive to the rider's right, the same way the ride measures it.
    out.d = -(x - T.x[bi]) * T.tz[bi] + (z - T.z[bi]) * T.tx[bi];
    return out;
  };

  const trailHeightAt = (i, d) => T.h[i] + T.bank[i] * clamp(d, -halfWidth - 1.5, halfWidth + 1.5);

  const distToCreekOne = (c, x, z) => {
    let best = Infinity;
    for (let k = 0; k < c.points.length - 1; k++) {
      const a = c.points[k];
      const b = c.points[k + 1];
      const vx = b.x - a.x;
      const vz = b.z - a.z;
      const len2 = vx * vx + vz * vz || 1e-9;
      const w = clamp(((x - a.x) * vx + (z - a.z) * vz) / len2, 0, 1);
      const d2 = (x - a.x - vx * w) ** 2 + (z - a.z - vz * w) ** 2;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };
  const distToCreek = (x, z) => {
    let best = Infinity;
    for (const c of creeks) best = Math.min(best, distToCreekOne(c, x, z));
    return best;
  };

  // ---- heightfield ------------------------------------------------------
  const nx = Math.ceil((maxX - minX) / CELL);
  const nz = Math.ceil((maxZ - minZ) / CELL);
  const H = new Float32Array((nx + 1) * (nz + 1));
  const near = {};
  for (let iz = 0; iz <= nz; iz++) {
    const z = minZ + iz * CELL;
    for (let ix = 0; ix <= nx; ix++) {
      const x = minX + ix * CELL;
      let hh = baseAt(x, z);
      nearestTrail(x, z, near);
      if (near.i >= 0 && near.dist < halfWidth + 20) {
        const w = 1 - smoothstep(halfWidth + 1.2, halfWidth + 20, near.dist);
        hh = lerp(hh, trailHeightAt(near.i, near.d), w);
      }
      if (creeks.length) {
        let dc = Infinity;
        let bed = 0;
        for (const c of creeks) {
          const d = distToCreekOne(c, x, z);
          if (d < dc) {
            dc = d;
            bed = c.bed;
          }
        }
        if (dc < 11) hh = Math.min(hh, lerp(bed, hh, smoothstep(2.4, 9.5, dc)));
      }
      H[iz * (nx + 1) + ix] = hh;
    }
  }

  const heightAt = (x, z) => {
    const fx = clamp((x - minX) / CELL, 0, nx - 1e-6);
    const fz = clamp((z - minZ) / CELL, 0, nz - 1e-6);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const u = fx - ix;
    const v = fz - iz;
    const a = H[iz * (nx + 1) + ix];
    const b = H[iz * (nx + 1) + ix + 1];
    const c = H[(iz + 1) * (nx + 1) + ix];
    const d = H[(iz + 1) * (nx + 1) + ix + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };

  // ---- bridges ----------------------------------------------------------
  const bridges = features.bridges.map((b) => {
    const i0 = Math.max(0, b.i - 8);
    const i1 = Math.min(m, b.i + 8);
    const deck = (T.h[i0] + T.h[i1]) / 2 + 0.12;
    return { ...b, s0: T.s[i0], s1: T.s[i1], deck, halfWidth: 2.0 };
  });

  /** Height the bike stands on: the terrain, or a bridge deck when over one. */
  const groundAt = (x, z, d = null) => {
    let g = heightAt(x, z);
    if (bridges.length) {
      const n = nearestTrail(x, z, {});
      if (n.i >= 0) {
        const lateral = d == null ? n.d : d;
        for (const b of bridges) {
          if (n.i >= b.i - 8 && n.i <= b.i + 8 && Math.abs(lateral) < b.halfWidth) g = Math.max(g, b.deck);
        }
      }
    }
    return g;
  };

  // ---- things to ride into ----------------------------------------------
  const props = { trees: [], rocks: [] };
  const colliders = [];
  const addProp = (kind, x, z, scale, collide) => {
    const n = nearestTrail(x, z, {});
    const radius = kind === 'tree' ? 0.55 * scale : 0.75 * scale;
    // Trees stand off the dirt altogether, so the trail can always be read
    // and ridden. Rocks may sit on it, but only where they leave a lane wide
    // enough to steer through.
    if (n.i >= 0) {
      const need = kind === 'tree' ? halfWidth + 0.3 : radius + 0.7;
      if (Math.abs(n.d) < need) return null;
    }
    const item = { kind, x, z, scale, rot: random() * Math.PI * 2, s: n.i >= 0 ? T.s[n.i] : -1, d: n.d, dist: n.dist };
    props[kind === 'tree' ? 'trees' : 'rocks'].push(item);
    if (collide && n.i >= 0 && n.dist < halfWidth + 6) {
      colliders.push({ s: item.s, d: item.d, x, z, r: radius, kind });
    }
    return item;
  };

  for (const t of features.trees) {
    for (let k = 0; k < 16; k++) {
      const s = t.s + (random() - 0.5) * 34;
      const i = clamp(Math.round(s / T.ds), 0, m);
      const side = k % 2 === 0 ? 1 : -1;
      const off = k % 5 === 2 ? halfWidth + 0.5 + random() * 0.6 : halfWidth + 1.1 + random() * 4.2;
      addProp('tree', T.x[i] - T.tz[i] * side * off, T.z[i] + T.tx[i] * side * off, 0.8 + random() * 0.7, true);
    }
  }
  for (const r of features.rocks) {
    for (let k = 0; k < 12; k++) {
      const s = r.s + (random() - 0.5) * 22;
      const i = clamp(Math.round(s / T.ds), 0, m);
      const side = k % 2 === 0 ? 1 : -1;
      // Some sit on the trail itself, so there is a line to pick.
      const off = k % 4 === 1 ? 0.5 + random() * 1.0 : k % 3 === 0 ? halfWidth + 0.15 + random() * 0.5 : halfWidth + 0.7 + random() * 2.6;
      addProp('rock', T.x[i] - T.tz[i] * side * off, T.z[i] + T.tx[i] * side * off, 0.55 + random() * 0.4, true);
    }
  }

  // Ambient trees and rocks, kept clear of the trail and the water.
  const tries = 900;
  let trees = 0;
  let rocks = 0;
  for (let k = 0; k < tries && (trees < 70 || rocks < 26); k++) {
    const x = (random() - 0.5) * (pageW + margin * 0.9);
    const z = (random() - 0.5) * (pageD + margin * 0.9);
    const n = nearestTrail(x, z, {});
    if (n.i < 0 || n.dist < halfWidth + 3.2) continue;
    if (creeks.length && distToCreek(x, z) < 5.5) continue;
    // Clumps read better than an even sprinkle.
    if (fbm(x / 40 + 9, z / 40 + 4, 2) < 0.47) continue;
    if (trees < 70 && k % 3 !== 0) {
      addProp('tree', x, z, 0.75 + random() * 0.8, true);
      trees++;
    } else if (rocks < 26) {
      addProp('rock', x, z, 0.6 + random() * 0.9, true);
      rocks++;
    }
  }

  return {
    course,
    path,
    S,
    aspect,
    seed,
    page: { w: pageW, d: pageD },
    bounds: { minX, maxX, minZ, maxZ, nx, nz, cell: CELL },
    halfWidth,
    trail: T,
    heights: H,
    heightAt,
    groundAt,
    nearestTrail,
    trailHeightAt,
    features,
    creeks,
    bridges,
    props,
    colliders,
    waterLevelAt(x, z) {
      if (!creeks.length) return -Infinity;
      let best = Infinity;
      let level = -Infinity;
      for (const c of creeks) {
        for (let k = 0; k < c.points.length - 1; k++) {
          const a = c.points[k];
          const b = c.points[k + 1];
          const vx = b.x - a.x;
          const vz = b.z - a.z;
          const len2 = vx * vx + vz * vz || 1e-9;
          const w = clamp(((x - a.x) * vx + (z - a.z) * vz) / len2, 0, 1);
          const d2 = (x - a.x - vx * w) ** 2 + (z - a.z - vz * w) ** 2;
          if (d2 < best) {
            best = d2;
            level = c.level;
          }
        }
      }
      return Math.sqrt(best) < 3.4 ? level : -Infinity;
    },
  };
}
