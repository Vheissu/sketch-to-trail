// A simple rider that follows the trail: it steers at a point on the line
// ahead, brakes in time for corners tighter than the tyres can hold and pops
// off the lips. It exists so the trails can be checked end to end without a
// person at the keys, and it is never used in normal play.

import { clamp, angleDelta } from '../util/math.js';

const GRIP = 10.5;
const BRAKING = 5.5;
const POP_LIP = 2.3; // matches ride.js // m/s² it plans on, well under what the brake can do

export function createAutopilot(ride, world) {
  const tmp = {};
  const tmp2 = {};
  const colliders = (world?.colliders || []).slice().sort((a, b) => a.s - b.s);
  let lastErr = 0;
  let lastTime = 0;
  return function drive() {
    const st = ride.state;
    // Brake if any corner ahead is tighter than the speed allows, leaving
    // room to scrub the speed off before it rather than in it.
    let kMax = 0;
    let brake = false;
    for (let d = 1; d < 14 + st.v * 1.6; d += 1.5) {
      const q = ride.sample(Math.min(ride.length, st.s + d), tmp2);
      const k = Math.max(1e-3, Math.abs(q.k) - Math.abs(q.bank) * 0.05);
      if (d < 12 + st.v * 0.9) kMax = Math.max(kMax, k);
      const allowed = Math.sqrt((GRIP * (st.v > 8 ? 0.84 : 0.92)) / k);
      if (st.v * st.v > allowed * allowed + 2 * BRAKING * Math.max(0, d - 1.5)) brake = true;
    }
    // Aim a short way ahead in a tight corner, so the bike follows the line
    // instead of cutting across it.
    const look = clamp(2.8 + st.v * 0.55 - kMax * 9, 2.8, 9);
    // Aim a little to one side of anything solid in the way.
    let side = 0;
    for (const c of colliders) {
      if (c.s < st.s + 1) continue;
      if (c.s > st.s + 16) break;
      const room = c.r + 0.95;
      if (Math.abs(c.d - side) < room) side = c.d > 0 ? c.d - room : c.d + room;
    }
    side = clamp(side, -ride.halfWidth + 0.8, ride.halfWidth - 0.8);
    // Drifting onto the verge: forget the dodge and get back on the dirt.
    const wide = Math.abs(st.d) > ride.halfWidth - 0.35;
    if (wide) side = 0;
    // Anything close and in the way gets full lock away from it.
    let dodge = 0;
    for (const c of colliders) {
      if (c.s < st.s + 0.5 || c.s > st.s + 9) continue;
      if (Math.abs(c.d - st.d) < c.r + 0.75) dodge = c.d > st.d ? -1 : 1;
    }
    const p = ride.sample(Math.min(ride.length, st.s + look), tmp);
    p.x -= p.tz * side;
    p.z += p.tx * side;
    const want = Math.atan2(p.x - st.x, p.z - st.z);
    const err = angleDelta(st.yaw, want);
    // The bars take a moment to come round, so lead the error a little:
    // where the error will be a tenth of a second from now.
    const step = st.time - lastTime;
    const lead = step > 1e-4 ? ((err - lastErr) / step) * 0.1 : 0;
    lastErr = err;
    lastTime = st.time;
    let steer = dodge || clamp(-(err * 2.6 + lead), -1, 1);
    if (Math.abs(st.slip) > 0.4) steer *= 0.5;
    if (brake && st.air) brake = false;
    // In the air: let the bike come back straight before the wheels touch.
    // Steering on the way down nudges the heading, but leave enough time
    // for the whip it also causes to swing back.
    if (st.air) steer = clamp(st.airSpin * 2.5, -1, 1);
    // Crouch on the way up to a lip and let go just before it, but only if
    // the extra height would still come down on the landing.
    const lip = ride.jumps.find((j) => j.s > st.s);
    const toLip = lip ? lip.s - st.s : Infinity;
    let pop = false;
    if (lip && st.v > 5 && !st.air && toLip < st.v * 0.5 && toLip > st.v * 0.12) {
      const vy = st.v * 0.52 + POP_LIP;
      const flight = vy / 13 + Math.sqrt((2 * (vy * vy / 26 + 2.5)) / 14.5);
      pop = st.v * flight < (lip.landS ?? lip.s + 7) - lip.s + 0.5;
    }
    return {
      steer,
      brake,
      pedal: !brake && !pop && st.v < 11.5,
      pop,
    };
  };
}
