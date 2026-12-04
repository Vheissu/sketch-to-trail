// A simple rider that follows the trail: it steers at a point on the line
// ahead, brakes when the corner coming up is tighter than the tyres can hold
// and pops off the lips. It exists so the trails can be checked end to end
// without a person at the keys, and it is never used in normal play.

import { clamp, angleDelta } from '../util/math.js';

const GRIP = 10.5;

export function createAutopilot(ride, world) {
  const tmp = {};
  const tmp2 = {};
  const colliders = (world?.colliders || []).slice().sort((a, b) => a.s - b.s);
  return function drive() {
    const st = ride.state;
    // Tightest corner in the next stretch, and the speed it allows.
    let kMax = 0;
    for (let d = 2; d < 12 + st.v * 0.9; d += 2) {
      const q = ride.sample(Math.min(ride.length, st.s + d), tmp2);
      kMax = Math.max(kMax, Math.abs(q.k) - Math.abs(q.bank) * 0.05);
    }
    // Aim a short way ahead in a tight corner, so the bike follows the line
    // instead of cutting across it.
    const look = clamp(2.6 + st.v * 0.55 - kMax * 9, 2.6, 9);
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
    let steer = dodge || clamp(-err * 2.4, -1, 1);
    const allowed = Math.sqrt((GRIP * 1.2) / Math.max(kMax, 1e-3));
    const brake = !st.air && st.v > allowed + 0.4;
    if (st.air) steer = clamp(st.airSpin * 2.5, -1, 1);
    const lip = ride.jumps.find((j) => j.s > st.s && j.s < st.s + 4);
    return {
      steer,
      brake,
      pedal: !brake && st.v < 11,
      pop: Boolean(lip) && st.v > 6,
    };
  };
}
