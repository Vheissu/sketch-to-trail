// Bike physics. The bike moves through the world, not along a rail: you
// steer it, gravity and pedalling set the pace, and the drawn trail is only
// there to be followed. A corner taken faster than the tyres can hold runs
// wide, a jump has to be popped and landed straight, and anything solid ends
// the run and sends you back to the last landmark.

import { clamp, damp, angleDelta } from '../util/math.js';

const GRAVITY = 13;
const GRIP = 10.5; // m/s² the tyres hold on flat dirt
const BANK_GRIP = 12; // extra grip per radian of berm
const MAX_SPEED = 21;
const SPIN_RATE = 4.6; // rad/s the bike can be spun in the air
const POP_FLAT = 2.5; // m/s from a pop on flat ground
const POP_LIP = 3.8; // m/s from a pop timed on a lip
const ALIGN = 0.85; // how hard the bike settles down the trail when left alone

const wrap = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

export function createRide(world) {
  const T = world.trail;
  const L = T.length;
  const halfWidth = world.halfWidth;
  const colliders = world.colliders.slice().sort((a, b) => a.s - b.s);
  const jumps = world.features.jumps.slice().sort((a, b) => a.s - b.s);
  const landmarks = (world.course.landmarks || [])
    .map((lm) => ({ ...lm, s: lm.t * L }))
    .sort((a, b) => a.s - b.s);

  const tmp = {};
  const tmp2 = {};
  const proj = {};

  /** Interpolated trail sample at arc length s (metres). */
  function sample(s, out = {}) {
    const f = clamp(s / T.ds, 0, T.n - 1);
    const i = Math.min(T.n - 2, Math.floor(f));
    const w = f - i;
    let tx = T.tx[i] + (T.tx[i + 1] - T.tx[i]) * w;
    let tz = T.tz[i] + (T.tz[i + 1] - T.tz[i]) * w;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    out.x = T.x[i] + (T.x[i + 1] - T.x[i]) * w;
    out.z = T.z[i] + (T.z[i + 1] - T.z[i]) * w;
    out.tx = tx;
    out.tz = tz;
    out.h = T.h[i] + (T.h[i + 1] - T.h[i]) * w;
    out.k = T.k[i] + (T.k[i + 1] - T.k[i]) * w;
    out.bank = T.bank[i] + (T.bank[i + 1] - T.bank[i]) * w;
    return out;
  }

  const state = {
    s: 0,
    d: 0,
    v: 0,
    yaw: 0,
    x: 0,
    z: 0,
    y: 0,
    vy: 0,
    ground: 0,
    air: false,
    airTime: 0,
    airSpin: 0,
    maxSpin: 0,
    nose: 0,
    noHand: 0,
    dip: 0,
    launchS: -1,
    fromLip: false,
    popped: false,
    crouchHeld: false,
    rough: 0,
    splash: 0,
    lean: 0,
    pitch: 0,
    pedal: 0,
    wheel: 0,
    crouch: 0,
    time: 0,
    ready: 0,
    passed: 0,
    checkpoint: 4,
    crashed: null,
    crashTime: 0,
    offTime: 0,
    finished: false,
    finishTime: 0,
    inWater: false,
    score: 0,
    combo: 1,
    pending: 0,
    stats: null,
  };

  function freshStats() {
    return { airTime: 0, tricks: 0, jumps: 0, clean: 0, crashes: 0, maxSpeed: 0, best: 0, lines: [] };
  }

  /** Where the bike is on the trail: arc length and signed offset to the right. */
  function project() {
    const n = world.nearestTrail(state.x, state.z, proj);
    if (n.i < 0) return false;
    const i = n.i;
    const along = (state.x - T.x[i]) * T.tx[i] + (state.z - T.z[i]) * T.tz[i];
    state.s = clamp(T.s[i] + along, 0, L);
    state.d = n.d;
    return true;
  }

  function place() {
    state.ground = world.groundAt(state.x, state.z);
  }

  function put(s, d, v) {
    const p = sample(s, tmp2);
    state.s = s;
    state.d = d;
    state.x = p.x - p.tz * d;
    state.z = p.z + p.tx * d;
    state.yaw = Math.atan2(p.tx, p.tz);
    state.v = v;
    state.y = world.groundAt(state.x, state.z);
    state.ground = state.y;
    state.vy = 0;
  }

  function clearAir() {
    state.air = false;
    state.airTime = 0;
    state.airSpin = 0;
    state.maxSpin = 0;
    state.nose = 0;
    state.noHand = 0;
    state.dip = 0;
    state.launchS = -1;
    state.fromLip = false;
    state.popped = false;
    state.pending = 0;
  }

  function reset() {
    Object.assign(state, {
      rough: 0,
      splash: 0,
      lean: 0,
      pitch: 0,
      pedal: 0,
      wheel: 0,
      crouch: 0,
      crouchHeld: false,
      time: 0,
      ready: 0,
      passed: 0,
      checkpoint: 4,
      crashed: null,
      crashTime: 0,
      offTime: 0,
      finished: false,
      finishTime: 0,
      inWater: false,
      score: 0,
      combo: 1,
      stats: freshStats(),
    });
    clearAir();
    put(4, 0, 0);
  }
  reset();

  function crash(reason) {
    if (state.crashed || state.finished) return false;
    state.crashed = reason;
    state.crashTime = 0;
    state.v = Math.min(state.v, 3);
    state.pending = 0;
    state.combo = 1;
    state.stats.crashes += 1;
    state.stats.lines.push({ type: 'crash', s: state.s, d: state.d, reason });
    return true;
  }

  /** Back on the bike at the last landmark, rolling. */
  function respawn() {
    // Back up a little from the landmark, so there is room to brake for
    // whatever comes next.
    const s = clamp(state.checkpoint - 10, 4, L - 8);
    clearAir();
    state.crashed = null;
    state.crashTime = 0;
    state.offTime = 0;
    state.rough = 0;
    state.lean = 0;
    state.pitch = 0;
    state.crouch = 0;
    put(s, clearLane(s), 4);
    return state;
  }

  /** A lateral offset near s that is clear of anything solid. */
  function clearLane(s) {
    for (const d of [0, 0.9, -0.9, 1.3, -1.3]) {
      const blocked = colliders.some((c) => Math.abs(c.s - s) < 7 && Math.abs(c.d - d) < c.r + 0.85);
      if (!blocked) return d;
    }
    return 0;
  }

  function takeOff(vy) {
    state.air = true;
    state.airTime = 0;
    state.airSpin = 0;
    state.maxSpin = 0;
    state.noHand = 0;
    state.dip = 0;
    state.vy = vy;
  }

  /**
   * Advance the ride. Returns the events of this step so the UI can react.
   */
  function step(dt, input = {}) {
    const events = [];
    const steer = clamp(input.steer || 0, -1, 1);
    const pop = Boolean(input.pop);

    if (state.crashed) {
      state.crashTime += dt;
      state.v = Math.max(0, state.v - 9 * dt);
      state.x += Math.sin(state.yaw) * state.v * dt;
      state.z += Math.cos(state.yaw) * state.v * dt;
      state.yaw += dt * 2.2;
      project();
      place();
      state.y = Math.max(state.ground, state.y - 9 * dt);
      return events;
    }
    if (state.ready > 0) {
      // Holding on the start line.
      state.ready = Math.max(0, state.ready - dt);
      return events;
    }
    if (state.finished) {
      state.finishTime += dt;
      state.v = Math.max(0, state.v - 6 * dt);
      const p = sample(state.s, tmp);
      state.yaw += angleDelta(state.yaw, Math.atan2(p.tx, p.tz)) * damp(5, dt);
      state.x += Math.sin(state.yaw) * state.v * dt;
      state.z += Math.cos(state.yaw) * state.v * dt;
      project();
      place();
      state.y = state.ground;
      state.lean += (0 - state.lean) * damp(5, dt);
      state.pitch += (0 - state.pitch) * damp(5, dt);
      return events;
    }

    state.time += dt;
    const here = sample(state.s, tmp);
    const trailYaw = Math.atan2(here.tx, here.tz);

    // ---- steering ------------------------------------------------------
    if (!state.air) {
      const grip = GRIP + Math.abs(here.bank) * BANK_GRIP;
      const rate = Math.min(2.9, grip / Math.max(state.v, 2.5));
      // Positive steer turns right, which lowers the heading angle in this
      // world (x to the right of the page, z down it).
      state.yaw -= steer * rate * dt;
      // Left alone, the bike settles along the trail rather than into a tree.
      state.yaw += clamp(angleDelta(state.yaw, trailYaw), -1, 1) * ALIGN * (1 - Math.abs(steer)) * dt;
    } else {
      const spin = -steer * SPIN_RATE * dt;
      state.yaw += spin;
      state.airSpin += spin;
      state.maxSpin = Math.max(state.maxSpin, Math.abs(state.airSpin));
      if (input.pedal) state.noHand += dt;
      if (input.brake) state.dip += dt;
      // The bike follows its arc; tipping the nose down steepens it.
      const arc = clamp(Math.atan2(state.vy, Math.max(state.v, 3)) * 0.6, -0.45, 0.35) + 0.06;
      state.nose += ((input.brake ? arc - 0.5 : arc) - state.nose) * damp(7, dt);
    }

    // ---- crouch and pop ------------------------------------------------
    if (pop) {
      state.crouch = Math.min(1, state.crouch + dt * 4.5);
      state.crouchHeld = true;
    } else if (state.crouchHeld) {
      state.crouchHeld = false;
      if (!state.air) {
        const lip = jumps.find((j) => j.s > state.s - 0.5 && j.s < state.s + 7);
        takeOff(Math.max(state.vy, 0) + (lip ? POP_LIP : POP_FLAT));
        state.popped = true;
        state.launchS = state.s;
        events.push({ type: 'launch', landmark: lip || null, popped: true });
      }
    }

    // ---- speed ---------------------------------------------------------
    const off = Math.abs(state.d) - halfWidth;
    state.rough = off > 0 ? Math.min(1, off / 2.2) : 0;
    const slope = (sample(state.s + 1.2, tmp2).h - sample(state.s - 1.2, tmp2).h) / 2.4;
    let a = 0;
    if (!state.air) {
      a -= 9.8 * slope;
      a -= 0.25 + 0.022 * state.v;
      if (input.brake) a -= 13;
      else {
        // The rider keeps pedalling unless told to brake; the pedal key is
        // for the extra push on the straights.
        if (state.v < 10.5) a += 2.8 * (1 - state.v / 10.5);
        if (input.pedal && state.v < 13) a += 1.6 * (1 - state.v / 13);
      }
      a -= 7 * state.rough;
      // Pumping: crouch through the back of a roller and it pays speed back.
      if (state.crouch > 0.5 && slope < -0.04) a += 3.2;
    } else {
      a -= 0.15;
    }
    state.v = clamp(state.v + a * dt, input.brake && !state.air ? 0.4 : 1.2, MAX_SPEED);
    state.stats.maxSpeed = Math.max(state.stats.maxSpeed, state.v);

    // ---- move ----------------------------------------------------------
    const prevS = state.s;
    state.x += Math.sin(state.yaw) * state.v * dt;
    state.z += Math.cos(state.yaw) * state.v * dt;
    if (!project()) {
      if (crash('Off the trail')) events.push({ type: 'crash', reason: state.crashed });
      return events;
    }
    place();

    // ---- lips ----------------------------------------------------------
    if (!state.air) {
      for (const j of jumps) {
        if (prevS < j.s && state.s >= j.s) {
          const rise = (sample(j.s, tmp2).h - sample(j.s - 1.2, tmp2).h) / 1.2;
          takeOff(Math.max(state.vy, 0) + Math.max(1.4, state.v * Math.max(rise, 0.12) * 1.15) + (pop ? 1.2 : 0));
          state.launchS = j.s;
          state.fromLip = true;
          state.stats.jumps += 1;
          events.push({ type: 'launch', landmark: j, popped: false });
          break;
        }
      }
    }

    // ---- ground and air ------------------------------------------------
    const ground = state.ground;
    if (!state.air) {
      const vyGround = (ground - state.y) / Math.max(dt, 1e-4);
      state.vy += (clamp(vyGround, -9, 8) - state.vy) * 0.45;
      // Look a few centimetres ahead: only a real lip throws the bike.
      const look = 0.06;
      const ax = state.x + Math.sin(state.yaw) * state.v * look;
      const az = state.z + Math.cos(state.yaw) * state.v * look;
      const ahead = world.groundAt(ax, az);
      const ballistic = state.y + state.vy * look - 0.5 * GRAVITY * look * look;
      if (state.v > 3.5 && ahead < ballistic - 0.1) {
        takeOff(Math.max(state.vy, 0));
        state.launchS = state.s;
        state.fromLip = false;
      } else {
        state.y = ground;
      }
    }
    if (state.air) {
      state.airTime += dt;
      state.vy -= GRAVITY * dt;
      state.y += state.vy * dt;
      state.pending = Math.round(state.airTime * 100);
      if (state.y <= ground) {
        const impact = -state.vy;
        const airTime = state.airTime;
        const landSlope = (sample(state.s + 1.2, tmp2).h - sample(state.s - 1.2, tmp2).h) / 2.4;
        const spin = wrap(state.airSpin);
        const cased = state.fromLip && state.s - state.launchS < 5.5 && airTime > 0.18;
        state.y = ground;
        state.vy = 0;
        state.air = false;
        state.crouch = Math.min(1, impact / 8);
        if (airTime >= 0.18) {
          if (Math.abs(spin) > 0.55) {
            if (crash('Landed sideways')) events.push({ type: 'crash', reason: state.crashed });
            return events;
          }
          if (impact > 13) {
            if (crash('Flat landing')) events.push({ type: 'crash', reason: state.crashed });
            return events;
          }
          const mismatch = Math.abs(state.nose - Math.atan(landSlope));
          if (mismatch > 1.25 && !cased) {
            if (crash(state.nose > Math.atan(landSlope) ? 'Nose too high' : 'Over the bars')) {
              events.push({ type: 'crash', reason: state.crashed });
            }
            return events;
          }
          // Points for the air, banked on a clean landing.
          const tricks = [];
          if (state.maxSpin > 5.2) tricks.push({ name: '360', points: 500 });
          else if (state.maxSpin > 0.7) tricks.push({ name: 'Whip', points: 150 });
          if (state.noHand > 0.3) tricks.push({ name: 'No-hander', points: 120 });
          if (state.dip > 0.2 && mismatch < 0.4) tricks.push({ name: 'Nose dip', points: 80 });
          if (airTime > 1.3) tricks.push({ name: 'Big air', points: 200 });
          const clean = !cased && impact < 9.5 && mismatch < 0.6 && Math.abs(spin) < 0.25;
          const grade = cased ? 'Cased' : clean ? 'Clean' : 'Sketchy';
          const base = Math.round(airTime * 100) + tricks.reduce((sum, t) => sum + t.points, 0);
          const points = Math.round(base * (grade === 'Clean' ? state.combo : grade === 'Sketchy' ? 0.5 : 0));
          state.score += points;
          state.stats.airTime += airTime;
          state.stats.tricks += tricks.length;
          if (grade === 'Clean') {
            state.stats.clean += 1;
            state.combo = Math.min(3, state.combo + 0.5);
          } else if (grade === 'Cased') {
            state.combo = 1;
            state.v *= 0.72;
          } else {
            state.combo = 1;
            state.v *= 0.9;
          }
          state.stats.lines.push({ type: 'air', s: state.s, d: state.d, airTime, grade });
          events.push({ type: 'land', grade, points, airTime, tricks, impact });
        }
        clearAir();
      }
    }

    // ---- water ---------------------------------------------------------
    const level = world.waterLevelAt(state.x, state.z);
    const inWater = !state.air && level > state.y - 0.05;
    if (inWater) {
      state.v *= 1 - 1.6 * dt;
      if (!state.inWater) events.push({ type: 'splash' });
      state.splash = Math.min(1, state.splash + dt * 5);
    } else {
      state.splash = Math.max(0, state.splash - dt * 2.5);
    }
    state.inWater = inWater;

    // ---- things to hit -------------------------------------------------
    if (!state.air) {
      for (const c of colliders) {
        if (c.s < state.s - 3) continue;
        if (c.s > state.s + 3) break;
        if (Math.hypot(state.x - c.x, state.z - c.z) < c.r + 0.32) {
          if (state.v > 3.2) {
            if (crash(c.kind === 'tree' ? 'Clipped a tree' : 'Hit a rock')) {
              events.push({ type: 'crash', reason: state.crashed });
            }
          } else {
            state.v *= 0.5;
            events.push({ type: 'bump' });
          }
          break;
        }
      }
    }
    // Off the dirt the bike bogs down. Stay out there for more than a moment
    // and the run is over, and so is any hope of circling back in the rough.
    state.offTime = Math.abs(state.d) > halfWidth ? state.offTime + dt : 0;
    if (!state.crashed && (Math.abs(state.d) > halfWidth + 2.2 || state.offTime > 1.5)) {
      if (crash('Off the trail')) events.push({ type: 'crash', reason: state.crashed });
    }
    if (state.crashed) return events;

    // ---- pose for the renderer -----------------------------------------
    const leanTarget = clamp((state.v * steer * 0.09) + (here.k * state.v * state.v) / 9.8 * 0.8, -0.6, 0.6);
    state.lean += ((state.air ? state.lean : leanTarget) - state.lean) * damp(7, dt);
    const pitchTarget = state.air ? state.nose : Math.atan(slope);
    state.pitch += (pitchTarget - state.pitch) * damp(state.air ? 8 : 10, dt);
    if (!state.air && !input.brake) state.pedal += state.v * dt * 1.5;
    state.wheel += (state.v * dt) / 0.36;
    if (!pop) state.crouch = Math.max(state.air ? 0.4 : 0, state.crouch - dt * 3.2);

    // ---- landmarks and the finish --------------------------------------
    while (state.passed < landmarks.length && landmarks[state.passed].s <= state.s) {
      const lm = landmarks[state.passed];
      state.passed += 1;
      state.checkpoint = Math.max(4, lm.s - 6);
      events.push({ type: 'landmark', landmark: lm });
    }
    if (state.s >= L - 0.6 && !state.finished) {
      state.finished = true;
      state.finishTime = 0;
      state.stats.best = state.score;
      events.push({ type: 'finish', time: state.time, score: state.score, stats: state.stats });
    }
    return events;
  }

  return { state, reset, respawn, step, sample, landmarks, jumps, length: L, halfWidth };
}
