// Bike physics along the trail. The bike is free to move across the trail
// and through the air, but it always travels along the drawn line, so a ride
// can never get lost: steering picks a line, braking and gravity set the pace.

import { clamp, damp } from '../util/math.js';

const GRAVITY = 15;

export function createRide(world) {
  const T = world.trail;
  const L = T.length;
  const halfWidth = world.halfWidth;
  const colliders = world.colliders.slice().sort((a, b) => a.s - b.s);
  const landmarks = (world.course.landmarks || [])
    .map((lm) => ({ ...lm, s: lm.t * L }))
    .sort((a, b) => a.s - b.s);
  // Aim for a run of about 30 seconds on a trail of any length.
  const cruise = clamp(L / 28, 6, 12.5);

  const tmp = {};
  const tmp2 = {};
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
    psi: 0,
    x: 0,
    z: 0,
    y: 0,
    vy: 0,
    ground: 0,
    air: false,
    airTime: 0,
    rough: 0,
    splash: 0,
    lean: 0,
    pitch: 0,
    pedal: 0,
    wheel: 0,
    crouch: 0,
    time: 0,
    passed: 0,
    crashed: null,
    crashTime: 0,
    finished: false,
    finishTime: 0,
    inWater: false,
  };

  function place() {
    const p = sample(state.s, tmp2);
    state.x = p.x - p.tz * state.d;
    state.z = p.z + p.tx * state.d;
    state.ground = world.groundAt(state.x, state.z, state.d);
  }

  function reset() {
    Object.assign(state, {
      s: 4,
      d: 0,
      v: 0,
      psi: 0,
      y: 0,
      vy: 0,
      air: false,
      airTime: 0,
      rough: 0,
      splash: 0,
      lean: 0,
      pitch: 0,
      pedal: 0,
      wheel: 0,
      crouch: 0,
      time: 0,
      passed: 0,
      crashed: null,
      crashTime: 0,
      finished: false,
      finishTime: 0,
      inWater: false,
    });
    place();
    state.y = state.ground;
  }
  reset();

  function crash(reason) {
    if (state.crashed || state.finished) return;
    state.crashed = reason;
    state.crashTime = 0;
    state.v = Math.min(state.v, 2.5);
  }

  /**
   * Advance the ride. Returns the events that happened this step so the UI
   * can react (landmark passed, splash, landing, crash, finish).
   */
  function step(dt, input = {}) {
    const events = [];
    const steer = clamp(input.steer || 0, -1, 1);

    if (state.crashed) {
      state.crashTime += dt;
      state.v = Math.max(0, state.v - 9 * dt);
      state.s = Math.min(L, state.s + state.v * dt);
      state.psi += dt * 2.5;
      place();
      state.y = Math.max(state.ground, state.y - 8 * dt);
      return events;
    }
    if (state.finished) {
      state.finishTime += dt;
      state.v = Math.max(0, state.v - 7.5 * dt);
      state.s = Math.min(L, state.s + state.v * dt);
      state.psi += (0 - state.psi) * damp(6, dt);
      place();
      state.y = state.ground;
      state.lean += (0 - state.lean) * damp(5, dt);
      state.pitch += (0 - state.pitch) * damp(5, dt);
      return events;
    }

    state.time += dt;

    // Steering. With no input the bike drifts back to the middle of the trail.
    const target = steer * 0.34 - (1 - Math.abs(steer)) * clamp(state.d * 0.14, -0.22, 0.22);
    state.psi += (target - state.psi) * damp(7.5, dt);

    const here = sample(state.s, tmp);
    const off = Math.abs(state.d) - halfWidth;
    state.rough = off > 0 ? Math.min(1, off / 2.5) : 0;

    // Speed: hold a pace that fits the corner, brake when asked, feel the hill.
    const corner = Math.sqrt(9 / Math.max(Math.abs(here.k), 1e-3));
    const vTarget = Math.min(cruise, Math.max(4.4, corner)) * (1 - 0.4 * state.rough);
    const slope = (sample(state.s + 1.5, tmp2).h - sample(state.s - 1.5, tmp2).h) / 3;
    let a;
    if (input.brake) a = -12;
    else if (state.v < vTarget) a = 3.4 * (1 - state.v / vTarget) + 0.5 + (input.pedal ? 1.6 : 0);
    else a = -2.4 * Math.min(1, (state.v - vTarget) / 2);
    a -= 9.8 * slope * 0.5;
    if (state.air) a = -0.4;
    state.v = clamp(state.v + a * dt, input.brake ? 0.6 : 1.8, 17);

    const prevS = state.s;
    state.s = Math.min(L, state.s + state.v * Math.cos(state.psi) * dt);
    state.d += state.v * Math.sin(state.psi) * dt;
    place();

    // Jumps: a guaranteed kick off the lip so the air time reads.
    for (const j of world.features.jumps) {
      if (prevS < j.s && state.s >= j.s && !state.air) {
        state.vy = Math.max(state.vy, 2.6 + 0.22 * state.v);
        state.air = true;
        events.push({ type: 'launch', landmark: j });
      }
    }

    // Vertical: stay glued to the ground unless it falls away faster than
    // gravity can follow. The test looks a few centimetres ahead along the
    // direction of travel, so small bumps and steps stay on the wheels and
    // only real lips launch the bike.
    const ground = state.ground;
    if (!state.air) {
      const vyNew = (ground - state.y) / Math.max(dt, 1e-4);
      state.vy += (clamp(vyNew, -8, 5) - state.vy) * 0.4;
      const look = 0.05;
      const cosP = Math.cos(state.psi);
      const sinP = Math.sin(state.psi);
      const ahead = world.groundAt(
        state.x + (here.tx * cosP - here.tz * sinP) * state.v * look,
        state.z + (here.tz * cosP + here.tx * sinP) * state.v * look,
        state.d,
      );
      const ballistic = state.y + state.vy * look - 0.5 * GRAVITY * look * look;
      if (state.v > 3 && ahead < ballistic - 0.08) {
        state.air = true;
        state.vy = Math.max(state.vy, 0);
      } else {
        state.y = ground;
      }
    }
    if (state.air) {
      state.airTime += dt;
      state.vy -= GRAVITY * dt;
      state.y += state.vy * dt;
      if (state.y <= ground) {
        const impact = -state.vy;
        state.y = ground;
        state.vy = 0;
        state.air = false;
        events.push({ type: 'land', impact, airTime: state.airTime });
        state.airTime = 0;
        if (impact > 13.5) crash('Flat landing');
        else if (state.airTime > 0.3) state.v *= 0.96;
        state.crouch = Math.min(1, impact / 9);
      }
    }

    // Water slows the bike unless a bridge carries it over.
    const level = world.waterLevelAt(state.x, state.z);
    const inWater = !state.air && level > state.y - 0.05;
    if (inWater) {
      state.v *= 1 - 1.5 * dt;
      if (!state.inWater) events.push({ type: 'splash' });
      state.splash = Math.min(1, state.splash + dt * 5);
    } else {
      state.splash = Math.max(0, state.splash - dt * 2.5);
    }
    state.inWater = inWater;

    // Trees and rocks.
    if (!state.air) {
      for (const c of colliders) {
        if (c.s < state.s - 3) continue;
        if (c.s > state.s + 3) break;
        if (Math.abs(state.d - c.d) < c.r + 0.34) {
          if (state.v > 3.4) {
            crash(c.kind === 'tree' ? 'Clipped a tree' : 'Hit a rock');
            events.push({ type: 'crash', reason: state.crashed });
          } else {
            state.v *= 0.55;
            state.d += Math.sign(state.d - c.d || 1) * 0.35;
            events.push({ type: 'bump' });
          }
          break;
        }
      }
    }

    if (Math.abs(state.d) > halfWidth + 4.4) {
      crash('Off the trail');
      events.push({ type: 'crash', reason: state.crashed });
    }

    // Pose for the renderer.
    const leanTarget = clamp((here.k * state.v * state.v) / 9.8 * 0.85 + state.psi * 0.55, -0.62, 0.62);
    state.lean += (leanTarget - state.lean) * damp(7, dt);
    const pitchTarget = state.air ? Math.atan2(state.vy, Math.max(2, state.v)) * 0.55 : Math.atan(slope);
    state.pitch += (pitchTarget - state.pitch) * damp(state.air ? 4 : 9, dt);
    if (!state.air && !input.brake) state.pedal += state.v * dt * 1.5;
    state.wheel += (state.v * dt) / 0.36;
    state.crouch = Math.max(state.air ? 0.45 : 0, state.crouch - dt * 3.2);

    while (state.passed < landmarks.length && landmarks[state.passed].s <= state.s) {
      events.push({ type: 'landmark', landmark: landmarks[state.passed] });
      state.passed += 1;
    }

    if (state.s >= L - 0.6 && !state.finished) {
      state.finished = true;
      state.finishTime = 0;
      events.push({ type: 'finish', time: state.time });
    }
    return events;
  }

  return { state, reset, step, sample, cruise, landmarks, length: L };
}
