// Drives the 3D half of the demo: the page tipping into hills, the ride,
// the camera, and the hand-off to the rider.

import * as THREE from 'three';
import { clamp, lerp, smoothstep, easeInOut, damp, angleDelta } from '../util/math.js';
import { createRide } from './ride.js';
import { createAutopilot } from './autopilot.js';
import { loadPhoto } from './stage.js';

const TRANSFORM_SECONDS = 5.6;
const FOV_PAGE = 40;
const RESPAWN_AFTER = 1.35;

const pose = () => ({ pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: FOV_PAGE });

function blend(a, b, t, out) {
  out.pos.lerpVectors(a.pos, b.pos, t);
  out.target.lerpVectors(a.target, b.target, t);
  out.fov = lerp(a.fov, b.fov, t);
  return out;
}

export function createGame(stage, input, hooks = {}) {
  const { camera, look, rider, blob } = stage;
  const pagePose = pose();
  const obliquePose = pose();
  const chase = pose();
  const current = pose();
  const tmpA = {};
  const tmpB = {};

  let world = null;
  let ride = null;
  let autopilot = null;
  let auto = false;
  let phase = 'idle';
  let clock = 0;
  let transformT = 0;
  let camHeading = 0;
  let lastFrame = 0;
  let raf = 0;
  let hudClock = 0;
  let shake = 0;
  let roll = 0;
  let crashClock = 0;
  // The camera without its bumps: shake and the landing drop sit on top.
  const camBase = new THREE.Vector3();
  let drop = 0;
  let dropVel = 0;

  function setPhase(next) {
    phase = next;
    hooks.onPhase?.(next);
  }

  function fitDistance() {
    const half = Math.tan(THREE.MathUtils.degToRad(FOV_PAGE / 2));
    const v = (world.page.d * 0.6) / half;
    const h = (world.page.w * 0.6) / (half * camera.aspect);
    return Math.max(v, h);
  }

  function computePoses() {
    const T = world.trail;
    const fx = T.tx[0];
    const fz = T.tz[0];
    const az = Math.atan2(-fx, -fz);
    const fit = fitDistance();
    // The page starts in the same orientation as the photo, then swings
    // round behind the rider as it tips.
    const polarA = 0.12;
    pagePose.target.set(0, 0, 0);
    pagePose.pos.set(0, Math.cos(polarA) * fit, Math.sin(polarA) * fit);
    pagePose.fov = FOV_PAGE;

    const polarB = 1.02;
    const distB = fit * 0.52;
    obliquePose.target.set(T.x[0] + fx * 20, T.h[0], T.z[0] + fz * 20);
    obliquePose.pos.set(
      obliquePose.target.x + Math.sin(polarB) * Math.sin(az) * distB,
      obliquePose.target.y + Math.cos(polarB) * distB,
      obliquePose.target.z + Math.sin(polarB) * Math.cos(az) * distB,
    );
    obliquePose.fov = 48;
  }

  function chasePose(dt, out) {
    const st = ride.state;
    const p = ride.sample(st.s, tmpA);
    const ahead = ride.sample(Math.min(ride.length, st.s + 8 + st.v * 0.5), tmpB);
    // Sit behind the bike rather than behind the trail, but not so far that
    // a slide or a run wide swings the trail out of view.
    const trailYaw = Math.atan2(p.tx, p.tz);
    const want = trailYaw + clamp(angleDelta(trailYaw, st.yaw), -0.45, 0.45) * 0.6;
    camHeading += angleDelta(camHeading, want) * damp(st.air ? 2.5 : 4.2, dt);
    const dx = Math.sin(camHeading);
    const dz = Math.cos(camHeading);
    // A tall screen shows less to the sides, so stand further back on one.
    // Speed pulls the camera back and up, so there is more trail to read.
    const fast = clamp((st.v - 4) / 11, 0, 1);
    const back = (camera.aspect < 1 ? 5.2 : 3.9) + fast * 0.8;
    const cx = st.x - dx * back;
    const cz = st.z - dz * back;
    // Keep the lens out of the hillside between it and the rider.
    let floor = world.heightAt(cx, cz);
    for (let k = 1; k <= 4; k++) {
      const f = k / 5;
      floor = Math.max(floor, world.heightAt(st.x - dx * back * f, st.z - dz * back * f) - 0.4);
    }
    const lift = clamp((st.y - st.ground) * 0.35, 0, 1.6);
    out.pos.set(cx, Math.max(st.y + 1.4 + fast * 0.35 + lift, floor + 1.1), cz);
    out.target.set(ahead.x, Math.max(ahead.h, st.y - 0.5) + 0.75, ahead.z);
    // A tall screen needs a wider lens to keep the trail in view.
    out.fov = (camera.aspect < 1 ? 74 : 60) + fast * 8;
    return out;
  }

  function placeRider() {
    const st = ride.state;
    rider.group.position.set(st.x, st.y, st.z);
    // A slide shows as the back of the bike stepping out.
    rider.group.rotation.y = st.yaw + (st.crashed ? 0 : st.drift || 0);
    rider.update({
      pedal: st.pedal,
      lean: st.lean,
      pitch: st.pitch,
      crouch: st.crouch,
      time: clock,
      speed: st.v,
      wheel: st.wheel,
      air: st.air,
      noHand: st.air && Boolean(st.handsUp),
      dip: st.air && Boolean(st.noseDown),
      crash: st.crashed ? st.crashTime : -1,
      ground: st.ground,
      steer: st.steerAngle,
      bar: st.bar,
      sus: st.sus,
      dive: st.dive,
      whip: st.air ? st.whip : 0,
      seated: st.seated,
      drive: st.drive,
      brake: st.brake,
    });
    blob.visible = true;
    blob.position.set(st.x, st.ground + 0.09, st.z);
    const lift = clamp((st.y - st.ground) / 5, 0, 1);
    blob.material.opacity = 0.9 - lift * 0.55;
    blob.scale.setScalar(1 + lift * 0.8);
  }

  function applyTransform(p) {
    stage.setState({
      rise: smoothstep(0.08, 0.6, p),
      reveal: smoothstep(0.14, 0.62, p),
      ink: smoothstep(0.32, 0.76, p),
      pop: clamp((p - 0.4) / 0.52, 0, 1),
    });
    const riderScale = smoothstep(0.7, 0.9, p);
    rider.group.scale.setScalar(Math.max(0.0001, riderScale));
    blob.visible = riderScale > 0.5;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000 || 0.016));
    lastFrame = now;
    clock += dt;
    stage.tick(clock);

    if (phase === 'transform') {
      transformT += dt;
      const p = clamp(transformT / TRANSFORM_SECONDS, 0, 1);
      applyTransform(p);
      chasePose(dt, chase);
      if (p < 0.62) blend(pagePose, obliquePose, easeInOut(clamp((p - 0.06) / 0.56, 0, 1)), current);
      else blend(obliquePose, chase, easeInOut(clamp((p - 0.62) / 0.38, 0, 1)), current);
      camera.position.copy(current.pos);
      look.copy(current.target);
      camera.fov = current.fov;
      camera.updateProjectionMatrix();
      camera.lookAt(look);
      placeRider();
      if (p >= 1) {
        stage.setState({ rise: 1, reveal: 1, ink: 1, pop: 1 });
        rider.group.scale.setScalar(1);
        camBase.copy(camera.position);
        setPhase('ride');
        hooks.onRideStart?.();
      }
    } else if (phase === 'ride' || phase === 'crashed' || phase === 'finished') {
      const events = ride.step(dt, auto && autopilot ? autopilot() : input.read());
      for (const ev of events) {
        if (ev.type === 'landmark') hooks.onLandmark?.(ev.landmark);
        else if (ev.type === 'finish') {
          setPhase('finished');
          hooks.onFinish?.({ time: ev.time, score: ev.score, stats: ev.stats });
        } else if (ev.type === 'crash') {
          setPhase('crashed');
          crashClock = 0;
          shake = 1;
          hooks.onCrash?.(ev.reason);
        } else if (ev.type === 'splash') hooks.onSplash?.();
        else if (ev.type === 'launch') {
          // A pop kicks the camera up a touch.
          if (ev.popped) dropVel += 0.9;
          hooks.onLaunch?.(ev);
        } else if (ev.type === 'land') {
          // The camera takes the landing too: it drops, then comes back.
          shake = Math.max(shake, clamp(ev.impact / 12, 0.12, 0.8));
          dropVel -= clamp(ev.impact * 0.32, 0.6, 4.2);
          hooks.onLand?.(ev);
        } else if (ev.type === 'bump') {
          shake = Math.max(shake, 0.35);
          hooks.onBump?.();
        }
      }
      if (phase === 'crashed') {
        crashClock += dt;
        if (crashClock > RESPAWN_AFTER) {
          ride.respawn();
          setPhase('ride');
          hooks.onRespawn?.();
        }
      }
      placeRider();
      const st = ride.state;
      if (phase === 'finished') {
        // Once the rider has rolled to a stop, look back at them from ahead
        // so the finish gate stands behind them.
        const a = camHeading + 0.7 + Math.min(0.25, st.finishTime * 0.04);
        chase.pos.set(st.x + Math.sin(a) * 7.6, st.y + 1.9, st.z + Math.cos(a) * 7.6);
        chase.target.set(st.x, st.y + 1.25, st.z);
        chase.fov = 46;
        stage.faceFinish(true);
      } else if (phase === 'crashed') {
        // Hold the camera where it was and watch it happen.
        chase.target.set(st.x, st.y + 0.8, st.z);
      } else {
        chasePose(dt, chase);
      }
      // Follow closely while riding: a loose follow trails further behind
      // the faster the bike goes.
      camBase.lerp(chase.pos, damp(phase === 'finished' ? 2.2 : phase === 'crashed' ? 2 : 13, dt));
      // The drop is a spring: down on a landing, back up with a little bounce.
      dropVel += (-drop * 70 - dropVel * 9) * dt;
      drop = clamp(drop + dropVel * dt, -0.6, 0.35);
      camera.position.copy(camBase);
      camera.position.y += drop - (phase === 'ride' ? (st.sus || 0) * 0.08 : 0);
      look.lerp(chase.target, damp(10, dt));
      const fov = lerp(camera.fov, chase.fov, damp(4, dt));
      if (Math.abs(fov - camera.fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      camera.lookAt(look);
      // With the finish page on the right of a wide screen, turn the lens so
      // the rider stands clear of it.
      if (phase === 'finished' && camera.aspect > 1.25) camera.rotateY(-0.42);
      // Lean a little with the bike, and rattle on landings and rough ground.
      roll += (clamp(-st.lean * 0.22, -0.16, 0.16) - roll) * damp(5, dt);
      camera.rotateZ(roll);
      const rumble = phase === 'ride' && !st.air ? st.rough * 0.25 + clamp((st.v - 9) / 12, 0, 1) * 0.06 : 0;
      const jolt = shake + rumble;
      if (jolt > 0.01) {
        camera.position.x += (Math.random() - 0.5) * jolt * 0.3;
        camera.position.y += (Math.random() - 0.5) * jolt * 0.26;
        camera.rotateZ((Math.random() - 0.5) * jolt * 0.02);
      }
      shake *= Math.exp(-8 * dt);
      hudClock += dt;
      if (hudClock > 0.05) {
        hudClock = 0;
        hooks.onHud?.({
          progress: clamp(st.s / ride.length, 0, 1),
          time: st.time,
          speed: st.v,
          air: st.air,
          pending: st.pending,
          score: st.score,
          combo: st.combo,
          crashes: st.stats.crashes,
          landmarks: ride.landmarks,
          s: st.s,
        });
      }
    }
    stage.render();
  }

  return {
    get phase() {
      return phase;
    },
    get ride() {
      return ride;
    },
    /** Hand the controls to a simple rider that follows the trail. */
    setAutopilot(on) {
      auto = Boolean(on);
      if (auto && ride && !autopilot) autopilot = createAutopilot(ride, world);
    },
    /** Hold the rider on the start line for a countdown. */
    setReady(seconds) {
      if (ride) ride.state.ready = seconds;
    },
    /** Build the scene for a course and show it as a flat page. */
    async load(nextWorld, photoUrl) {
      world = nextWorld;
      ride = createRide(world);
      autopilot = createAutopilot(ride, world);
      stage.setPhoto(await loadPhoto(photoUrl));
      stage.build(world);
      stage.setState({ rise: 0, reveal: 0, ink: 0, pop: 0 });
      rider.group.scale.setScalar(0.0001);
      rider.group.position.set(world.trail.x[0], world.trail.h[0], world.trail.z[0]);
      blob.visible = false;
      camHeading = Math.atan2(world.trail.tx[0], world.trail.tz[0]);
      computePoses();
      camera.position.copy(pagePose.pos);
      look.copy(pagePose.target);
      camera.fov = FOV_PAGE;
      camera.updateProjectionMatrix();
      camera.lookAt(look);
      setPhase('page');
      if (!raf) {
        lastFrame = performance.now();
        raf = requestAnimationFrame(frame);
      }
    },
    /** Tip the page into 3D and drop in behind the rider. */
    startTransform() {
      transformT = 0;
      setPhase('transform');
    },
    /** Skip straight to the ride (used by Ride again). */
    restart() {
      if (!ride) return;
      ride.reset();
      stage.faceFinish(false);
      stage.setState({ rise: 1, reveal: 1, ink: 1, pop: 1 });
      rider.group.scale.setScalar(1);
      camHeading = Math.atan2(world.trail.tx[0], world.trail.tz[0]);
      chasePose(0.016, chase);
      camera.position.copy(chase.pos);
      camBase.copy(chase.pos);
      drop = 0;
      dropVel = 0;
      look.copy(chase.target);
      setPhase('ride');
      hooks.onRideStart?.();
    },
    /** Back to the flat page, ready to tip again. */
    resetToPage() {
      if (!world) return;
      ride.reset();
      stage.faceFinish(false);
      stage.setState({ rise: 0, reveal: 0, ink: 0, pop: 0 });
      rider.group.scale.setScalar(0.0001);
      blob.visible = false;
      computePoses();
      camera.position.copy(pagePose.pos);
      look.copy(pagePose.target);
      camera.fov = FOV_PAGE;
      camera.updateProjectionMatrix();
      camera.lookAt(look);
      setPhase('page');
    },
    stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      setPhase('idle');
    },
    resize(width, height) {
      stage.resize(width, height);
      if (world) computePoses();
    },
  };
}
