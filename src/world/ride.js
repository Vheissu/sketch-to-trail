// Bike physics. The bike moves through the world, not along a rail: you
// steer it, gravity and pedalling set the pace, and the drawn trail is only
// there to be followed. A corner taken faster than the tyres can hold runs
// wide, a jump has to be popped and landed straight, and anything solid ends
// the run and sends you back to the last landmark.
//
// Steering works the way a bike does: the bars turn at a rate rather than
// snapping to lock, the bike has to lean before it turns, and how hard it
// can turn depends on speed. Ask more of the tyres than they hold and the
// bike slides, scrubs speed and, held too long, washes out.

import { clamp, damp, angleDelta } from '../util/math.js';

const GRAVITY = 13; // on the way up
const FALL_GRAVITY = 14.5; // on the way down, so the bike comes back with weight
const G = 9.8; // for lean angles
const GRIP = 10.5; // m/s² the tyres hold on flat dirt
const BANK_GRIP = 12; // extra grip per radian of berm
const MAX_SPEED = 21;
const WHEELBASE = 1.14;

const STEER_IN = 4; // bar travel per second toward the key, at walking pace
const STEER_OUT = 5.5; // bar travel per second back to centre
const K_LOW = 0.42; // tightest line (1/m) the bars allow at walking pace
const OVERSTEER = 1.22; // full lock at speed asks this much of the tyres
const LEAN_RATE = 8.5;
const SLIDE = 3; // how fast asking too much of the tyres builds into a wash-out // how quickly the bike tips into a turn
const ASSIST = 0.5; // with the bars centred, the bike settles down the trail

const BRAKE = 7.5; // m/s² at full brake
const CRUISE = 9; // soft pedalling holds this on the flat
const SPRINT = 13.5; // standing on the pedals gets to here
const CADENCE = 1.05; // crank radians per metre of travel

const AIR_ASSIST = 1.1; // how much a jump on a bend follows the bend
const AIR_STEER = 0.4; // rad/s of heading the hips can find in the air
const WHIP_RATE = 5.4; // rad/s the bike can be thrown sideways in the air
const POP_FLAT = 2.6; // m/s from a bunny hop on flat ground
const POP_LIP = 2.3; // m/s a pop adds on top of a lip
const POP_WINDOW = 0.33; // seconds either side of a lip that still count
const SOAK = 0.82; // crouching through a lip without popping flattens it

const TAU = Math.PI * 2;
const wrap = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};
const approach = (from, to, step) => (from < to ? Math.min(to, from + step) : Math.max(to, from - step));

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
    popBuffer: 0,
    popPower: 0,
    lipTime: -1,
    lipVy: 0,
    lipY: 0,
    rough: 0,
    splash: 0,
    // Bars, lean and tyres.
    bar: 0,
    steerHeld: 0,
    steerAngle: 0,
    tip: 0,
    slip: 0,
    drift: 0,
    brake: 0,
    // Pedalling and the rider's stance.
    drive: 0,
    seated: 1,
    sprint: false,
    // Suspension: vertical compression and fore-aft pitch, both springs.
    sus: 0,
    susVel: 0,
    dive: 0,
    diveVel: 0,
    // Air.
    whip: 0,
    whipVel: 0,
    handsUp: false,
    noseDown: false,
    wobble: 0,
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
    state.lipTime = -1;
    state.whip = 0;
    state.whipVel = 0;
    state.handsUp = false;
    state.noseDown = false;
    state.pending = 0;
  }

  /** Bars straight, springs settled, nothing carried over. */
  function settle() {
    Object.assign(state, {
      rough: 0,
      lean: 0,
      pitch: 0,
      crouch: 0,
      crouchHeld: false,
      popBuffer: 0,
      popPower: 0,
      bar: 0,
      steerHeld: 0,
      steerAngle: 0,
      tip: 0,
      slip: 0,
      drift: 0,
      brake: 0,
      drive: 0,
      seated: 1,
      sprint: false,
      sus: 0,
      susVel: 0,
      dive: 0,
      diveVel: 0,
      wobble: 0,
    });
  }

  function reset() {
    settle();
    Object.assign(state, {
      splash: 0,
      pedal: 0,
      wheel: 0,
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
    settle();
    state.crashed = null;
    state.crashTime = 0;
    state.offTime = 0;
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
    state.whip = 0;
    state.whipVel = 0;
    state.vy = vy;
    // The legs and fork push the bike away from the ground.
    state.susVel -= 3.5;
  }

  /** Springs and smoothing that run whatever the bike is doing. */
  function springs(dt, susTarget, diveTarget) {
    state.susVel += ((susTarget - state.sus) * 150 - state.susVel * 15) * dt;
    state.sus = clamp(state.sus + state.susVel * dt, -0.35, 1.3);
    state.diveVel += ((diveTarget - state.dive) * 95 - state.diveVel * 10) * dt;
    state.dive = clamp(state.dive + state.diveVel * dt, -0.16, 0.12);
  }

  /**
   * Advance the ride. Returns the events of this step so the UI can react.
   */
  function step(dt, input = {}) {
    const events = [];
    const steer = clamp(input.steer || 0, -1, 1);
    const pop = Boolean(input.pop);
    const brakeKey = Boolean(input.brake);
    const pedalKey = Boolean(input.pedal);

    if (state.crashed) {
      state.crashTime += dt;
      state.v = Math.max(0, state.v - 9 * dt);
      state.x += Math.sin(state.yaw) * state.v * dt;
      state.z += Math.cos(state.yaw) * state.v * dt;
      state.yaw += dt * 2.2;
      project();
      place();
      state.y = Math.max(state.ground, state.y - 9 * dt);
      springs(dt, 0, 0);
      return events;
    }
    if (state.ready > 0) {
      // Holding on the start line, one foot down: the rider can still sink
      // into the bike and turn the bars.
      state.ready = Math.max(0, state.ready - dt);
      state.crouch += ((pop ? 1 : 0) - state.crouch) * damp(6, dt);
      state.bar = approach(state.bar, steer * 0.5, STEER_OUT * dt);
      state.steerAngle = state.bar * 0.45;
      springs(dt, state.crouch * 0.6, 0);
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
      state.bar += (0 - state.bar) * damp(5, dt);
      state.steerAngle = 0;
      state.drift += (0 - state.drift) * damp(5, dt);
      state.brake += ((state.v > 0.3 ? 0.6 : 0) - state.brake) * damp(6, dt);
      state.seated += (1 - state.seated) * damp(3, dt);
      state.drive = 0;
      state.crouch += (0 - state.crouch) * damp(4, dt);
      state.tip += (0 - state.tip) * damp(5, dt);
      state.wheel += (state.v * dt) / 0.36;
      springs(dt, state.brake * 0.1, -0.05 * state.brake);
      return events;
    }

    state.time += dt;
    const here = sample(state.s, tmp);
    const trailYaw = Math.atan2(here.tx, here.tz);
    const off = Math.abs(state.d) - halfWidth;
    state.rough = off > 0 ? Math.min(1, off / 2.2) : 0;
    const v = state.v;

    // The brake lever is squeezed, not switched.
    state.brake += ((brakeKey ? 1 : 0) - state.brake) * damp(brakeKey ? 9 : 14, dt);
    state.wobble = Math.max(0, state.wobble - dt * 1.3);

    // ---- steering ------------------------------------------------------
    let scrub = 0;
    if (!state.air) {
      // The bars move at a rate, quicker the longer the key is held and
      // slower at speed; let go and they come back to centre on their own.
      state.steerHeld = steer !== 0 ? state.steerHeld + dt : 0;
      const build = 0.55 + 0.45 * Math.min(1, state.steerHeld / 0.25);
      const rate = steer !== 0 && steer * state.bar >= 0 ? (STEER_IN * build) / (1 + v * 0.03) : STEER_OUT;
      state.bar = approach(state.bar, steer, rate * dt);

      // How tight the bars let the bike turn falls with speed. Up to a
      // middling pace full lock asks a little more than the tyres can give;
      // flat out it asks a little less, so a fast bend has to be braked for
      // rather than flicked at.
      const ask = OVERSTEER - (OVERSTEER - 0.9) * clamp((v - 8) / 7, 0, 1);
      const kLimit = Math.min(K_LOW, (ask * GRIP) / Math.max(v * v, 1));
      const kWant = state.bar * kLimit;
      state.steerAngle = Math.atan(WHEELBASE * kWant);

      // The bike leans before it turns: that lag is the weight of it.
      const leanWant = Math.atan((v * v * kWant) / G);
      state.tip += (leanWant - state.tip) * damp(LEAN_RATE, dt);
      const surface = (1 - 0.35 * state.rough) * (state.inWater ? 0.8 : 1) * (1 - 0.3 * state.wobble);
      // Braking uses up some of what the tyres have for cornering.
      const grip = (GRIP + Math.abs(here.bank) * BANK_GRIP) * surface * (1 - 0.28 * state.brake);
      let aLat = G * Math.tan(state.tip);
      // What the bars are asking for, against what the tyres can give.
      // It builds as the bike tips in, full once it is leaned as far as the
      // tyres allow.
      const leanCap = Math.min(Math.abs(leanWant), Math.atan(grip / G));
      const demand = Math.abs(v * v * kWant) * Math.min(1, Math.abs(state.tip) / Math.max(0.05, leanCap * 0.98));
      const excess = demand - grip;
      if (excess > 0) {
        if (Math.abs(aLat) > grip) aLat = Math.sign(aLat) * grip;
        // A little over is a skid you can hold; well over and the front goes.
        state.slip += Math.max(0, excess / grip - 0.06) * SLIDE * dt;
        scrub = Math.min(excess, 8) * 0.6;
        // The lean can't go past what the tyres hold.
        state.tip = Math.atan(aLat / G);
      } else {
        state.slip = Math.max(0, state.slip - 1.6 * dt);
      }
      // Positive steer turns right, which lowers the heading angle in this
      // world (x to the right of the page, z down it).
      state.yaw -= (aLat / Math.max(v, 1.5)) * dt;
      // A light hand: with the bars centred the bike drifts back in line
      // with the trail rather than into a tree.
      const centred = 1 - Math.min(1, Math.abs(state.bar) * 2.5);
      state.yaw += clamp(angleDelta(state.yaw, trailYaw), -0.7, 0.7) * ASSIST * centred * dt;
      const driftWant = excess > 0.3 ? -Math.sign(aLat) * Math.min(0.42, 0.12 + state.slip * 0.35) : 0;
      state.drift += (driftWant - state.drift) * damp(6, dt);
      if (state.slip > 1) {
        if (crash('Washed out')) events.push({ type: 'crash', reason: state.crashed });
        return events;
      }
    } else {
      // Left and right throw the bike sideways under you; let go and it
      // swings back straight, or round the rest of the way past half a turn.
      // A skip over a crest is too short for that: the arrows stay on the
      // bars until the bike has really left the ground.
      const armed = state.fromLip || state.popped || state.airTime > 0.2;
      if (steer !== 0 && armed) {
        state.whipVel += (-steer * WHIP_RATE - state.whipVel) * damp(7, dt);
        state.whip += state.whipVel * dt;
      } else {
        const home = Math.round(state.whip / TAU) * TAU;
        const before = state.whip;
        state.whip += (home - state.whip) * damp(5.5, dt);
        state.whipVel = (state.whip - before) / dt;
      }
      // Body English: the hips can still nudge where the bike is heading,
      // so steering for a bend mid-jump helps rather than only crossing the
      // bike up; and a jump on a bend carries the bike round with it a little.
      state.yaw -= steer * AIR_STEER * dt;
      const landing = sample(state.s + Math.max(2, v * 0.4), tmp2);
      const toLanding = angleDelta(state.yaw, Math.atan2(landing.tx, landing.tz));
      state.yaw += clamp(toLanding, -0.5, 0.5) * AIR_ASSIST * dt;
      state.airSpin = state.whip;
      state.maxSpin = Math.max(state.maxSpin, Math.abs(state.whip));
      // The accumulated times score the trick; the live flags pose it.
      if (pedalKey) state.noHand += dt;
      if (brakeKey) state.dip += dt;
      state.handsUp = pedalKey;
      state.noseDown = brakeKey;
      // The bike follows its arc; pushing the bars forward dips the nose.
      const arc = clamp(Math.atan2(state.vy, Math.max(v, 3)) * 0.6, -0.45, 0.35) + 0.06;
      state.nose += ((brakeKey ? arc - 0.5 : arc) - state.nose) * damp(7, dt);
      if (armed) state.bar += (0 - state.bar) * damp(6, dt);
      else state.bar = approach(state.bar, steer, STEER_OUT * dt);
      state.steerAngle = state.bar * 0.3;
      state.tip += (0 - state.tip) * damp(2.5, dt);
      state.drift += (0 - state.drift) * damp(4, dt);
      state.slip = Math.max(0, state.slip - 2 * dt);
    }

    // ---- crouch and pop ------------------------------------------------
    // Hold to sink into the bike, let go to spring off it. The release is
    // forgiving around a lip: a little early is held until the lip, a little
    // late still adds the pop to the jump you are already on.
    if (state.popBuffer > 0) {
      state.popBuffer -= dt;
      if (state.popBuffer <= 0 && !state.air) {
        // The lip never came: hop where you are.
        takeOff(Math.max(state.vy, 0) + POP_FLAT * state.popPower);
        state.popped = true;
        state.launchS = state.s;
        events.push({ type: 'launch', landmark: null, popped: true });
      }
    }
    if (state.air && state.lipTime >= 0) state.lipTime += dt;
    if (pop) {
      state.crouch = Math.min(1, state.crouch + dt * 4.5);
      state.crouchHeld = true;
    } else if (state.crouchHeld) {
      state.crouchHeld = false;
      const power = 0.55 + 0.45 * state.crouch;
      state.susVel -= 5 * power;
      if (!state.air) {
        const reach = v * (POP_WINDOW + 0.04) + 0.4;
        const lip = jumps.find((j) => j.s > state.s - 0.2 && j.s - state.s <= reach);
        if (lip && v > 2) {
          state.popBuffer = POP_WINDOW + 0.1;
          state.popPower = power;
        } else {
          takeOff(Math.max(state.vy, 0) + POP_FLAT * power);
          state.popped = true;
          state.launchS = state.s;
          events.push({ type: 'launch', landmark: null, popped: true });
        }
      } else if (state.fromLip && !state.popped && state.lipTime >= 0 && state.lipTime <= POP_WINDOW) {
        // Late, but in time: aim for the height an on-time pop would have
        // reached, a little less the later it is.
        const goal = (state.lipVy + POP_LIP * power) ** 2 / (2 * GRAVITY) * (1 - 0.25 * (state.lipTime / POP_WINDOW));
        const above = state.y - state.lipY;
        state.vy = Math.max(state.vy + 1, Math.sqrt(2 * GRAVITY * Math.max(0, goal - above)));
        state.popped = true;
        events.push({ type: 'launch', landmark: null, popped: true });
      }
    }

    // ---- speed ---------------------------------------------------------
    const slope = (sample(state.s + 1.2, tmp2).h - sample(state.s - 1.2, tmp2).h) / 2.4;
    let a = 0;
    let pushing = 0;
    state.sprint = false;
    if (!state.air) {
      a -= 9.8 * slope;
      a -= 0.25 + 0.022 * v;
      if (v > 0.5) a -= BRAKE * state.brake;
      const canPedal = state.brake < 0.25 && !pop;
      if (canPedal && pedalKey && v < SPRINT) {
        // Out of the saddle: the push comes in strokes, strongest with a
        // crank level and forward.
        const stroke = Math.cos(state.pedal);
        pushing = 3.8 * (1 - v / SPRINT) * (0.55 + 0.9 * stroke * stroke);
        state.sprint = true;
      } else if (canPedal && v < CRUISE) {
        // Seated, spinning along.
        pushing = 2.6 * (1 - v / CRUISE);
      }
      a += pushing;
      a -= 7 * state.rough;
      a -= scrub;
      // Pumping: crouch through the back of a roller and it pays speed back.
      if (state.crouch > 0.5 && slope < -0.04) a += 3.2;
    } else {
      a -= 0.15;
    }
    state.v = clamp(v + a * dt, state.brake > 0.5 && !state.air ? 0.4 : 1.2, MAX_SPEED);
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
          // The ramp turns speed upward; the lip's kick adds a little more.
          let vy = Math.max(1.4, state.vy, state.v * Math.max(rise, 0.12)) * 1.12;
          state.lipVy = vy;
          state.lipY = state.y;
          let popped = false;
          if (state.popBuffer > 0) {
            // Released just before the lip: the big one.
            vy += POP_LIP * state.popPower;
            state.popBuffer = 0;
            popped = true;
          } else if (pop) {
            // Still crouched: the lip is soaked up, unless you let go soon.
            vy *= SOAK;
          }
          takeOff(vy);
          state.launchS = j.s;
          state.fromLip = true;
          state.popped = popped;
          state.lipTime = 0;
          state.stats.jumps += 1;
          events.push({ type: 'launch', landmark: j, popped });
          break;
        }
      }
    }

    // ---- ground and air ------------------------------------------------
    const ground = state.ground;
    if (!state.air) {
      const vyGround = (ground - state.y) / Math.max(dt, 1e-4);
      const before = state.vy;
      // A lip coming up does its own launching, and the ramp's speed upward
      // is carried into it rather than lost to the drop just past it.
      const lipNear = jumps.some((j) => j.s > state.s - 0.1 && j.s - state.s < 1.5);
      state.vy += (clamp(vyGround, -9, 8) - state.vy) * 0.45;
      if (lipNear) state.vy = Math.max(state.vy, before);
      // The ground pushing up compresses the fork.
      state.susVel += Math.max(0, state.vy - before) * 0.12;
      // Look a few centimetres ahead: only a real lip throws the bike.
      const look = 0.06;
      const ax = state.x + Math.sin(state.yaw) * state.v * look;
      const az = state.z + Math.cos(state.yaw) * state.v * look;
      const ahead = world.groundAt(ax, az);
      const ballistic = state.y + state.vy * look - 0.5 * GRAVITY * look * look;
      if (state.v > 3.5 && !lipNear && ahead < ballistic - 0.1) {
        // Over a crest: the bike carries on along the line it was on.
        takeOff(state.vy);
        state.susVel += 3.5;
        state.launchS = state.s;
        state.fromLip = false;
      } else {
        state.y = ground;
      }
    }
    if (state.air) {
      state.airTime += dt;
      state.vy -= (state.vy > 0 ? GRAVITY : FALL_GRAVITY) * dt;
      state.y += state.vy * dt;
      state.pending = Math.round(state.airTime * 100);
      if (state.y <= ground) {
        const airTime = state.airTime;
        const landSlope = (sample(state.s + 1.2, tmp2).h - sample(state.s - 1.2, tmp2).h) / 2.4;
        // What the wheels feel is the speed into the slope, not straight down:
        // landing on a downslope is soft, landing on the flat is not.
        const impact = Math.max(0, -(state.vy - landSlope * state.v) / Math.sqrt(1 + landSlope * landSlope));
        const spin = wrap(state.airSpin);
        const cased = state.fromLip && state.s - state.launchS < 5.5 && airTime > 0.18;
        state.y = ground;
        // Rolling on down the landing, not stopped dead on it.
        state.vy = state.v * landSlope;
        state.air = false;
        state.crouch = Math.min(1, impact / 8);
        state.susVel += 1 + impact * 0.5;
        state.diveVel -= impact * 0.05;
        if (airTime >= 0.18) {
          if (Math.abs(spin) > 0.6) {
            if (crash('Landed sideways')) events.push({ type: 'crash', reason: state.crashed });
            return events;
          }
          if (impact > 14.5) {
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
          const clean = !cased && impact < 10 && mismatch < 0.6 && Math.abs(spin) < 0.25;
          const grade = cased ? 'Cased' : clean ? 'Clean' : 'Sketchy';
          const base = Math.round(airTime * 100) + tricks.reduce((sum, t) => sum + t.points, 0);
          const points = Math.round(base * (grade === 'Clean' ? state.combo : grade === 'Sketchy' ? 0.5 : 0));
          state.score += points;
          state.stats.airTime += airTime;
          state.stats.tricks += tricks.length;
          // Whatever crossed-up angle is left kicks the bike that way.
          state.yaw += spin * 0.35;
          state.drift = spin * 0.6;
          if (grade === 'Clean') {
            state.stats.clean += 1;
            state.combo = Math.min(3, state.combo + 0.5);
            // Matched to a downslope, a landing gives speed back.
            if (landSlope < -0.08) state.v = Math.min(MAX_SPEED, state.v + 0.8);
          } else if (grade === 'Cased') {
            state.combo = 1;
            state.v *= 0.7;
            state.wobble = 1;
            state.susVel += 3;
          } else {
            state.combo = 1;
            state.v *= 0.86;
            state.wobble = 0.75;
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
            state.susVel += 2;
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
    const wobble = Math.sin(state.time * 15) * 0.14 * state.wobble;
    state.lean += ((state.air ? state.tip : state.tip + wobble) - state.lean) * damp(state.air ? 3 : 14, dt);
    const pitchTarget = state.air ? state.nose : Math.atan(slope);
    state.pitch += (pitchTarget - state.pitch) * damp(state.air ? 8 : 10, dt);
    state.wheel += (state.v * dt) / 0.36;
    if (pushing > 0) {
      state.pedal += state.v * dt * CADENCE;
    } else {
      // Freewheeling: the cranks come level, or outside foot down when the
      // bike is laid over in a corner.
      let rest = 0;
      if (!state.air && Math.abs(state.tip) > 0.3) rest = state.tip > 0 ? Math.PI / 2 : -Math.PI / 2;
      const base = rest === 0 ? Math.round(state.pedal / Math.PI) * Math.PI : rest + Math.round((state.pedal - rest) / TAU) * TAU;
      state.pedal += (base - state.pedal) * damp(7, dt);
    }
    state.drive += ((state.sprint ? 1 : pushing > 0 ? 0.35 : 0) - state.drive) * damp(6, dt);
    // Seated to spin along, up out of the saddle for everything else.
    const sit = !state.air && !state.sprint && pushing > 0 && state.crouch < 0.2 && state.rough === 0;
    state.seated += ((sit ? 1 : 0) - state.seated) * damp(sit ? 2.5 : 6, dt);
    if (!pop) state.crouch = Math.max(state.air ? 0.35 : 0, state.crouch - dt * (state.air ? 2 : 3.6));
    const susTarget = Math.min(1, state.crouch * 0.75) + state.brake * 0.12 + (state.air ? -0.12 : 0);
    const diveTarget = state.air ? 0 : -0.075 * state.brake * Math.min(1, state.v / 3) + 0.025 * state.drive;
    springs(dt, susTarget, diveTarget);
    if (!state.air && state.rough > 0) state.susVel += Math.sin(state.s * 9.1) * state.rough * 30 * dt;
    // The tyre noise follows the ground; a slide or a locked brake adds to it.
    state.rough = Math.max(state.rough, Math.min(0.8, state.slip * 0.9 + state.brake * Math.min(1, state.v / 12) * 0.35));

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
