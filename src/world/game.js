// Drives the 3D half of the demo: the page tipping into hills, the ride,
// the camera, and the hand-off to the rider.

import * as THREE from 'three';
import { clamp, lerp, smoothstep, easeInOut, damp, angleDelta } from '../util/math.js';
import { createRide } from './ride.js';
import { loadPhoto } from './stage.js';

const TRANSFORM_SECONDS = 5.6;
const FOV_PAGE = 40;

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
  let phase = 'idle';
  let clock = 0;
  let transformT = 0;
  let camHeading = 0;
  let lastFrame = 0;
  let raf = 0;
  let hudClock = 0;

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
    const ahead = ride.sample(Math.min(ride.length, st.s + 11), tmpB);
    camHeading += angleDelta(camHeading, Math.atan2(p.tx, p.tz)) * damp(3.4, dt);
    const dx = Math.sin(camHeading);
    const dz = Math.cos(camHeading);
    const back = 6.9;
    const cx = st.x - dx * back;
    const cz = st.z - dz * back;
    const floor = world.heightAt(cx, cz);
    out.pos.set(cx, Math.max(st.y + 2.75, floor + 1.7), cz);
    out.target.set(ahead.x, Math.max(ahead.h, st.y - 1.2) + 0.9, ahead.z);
    // A tall screen needs a wider lens to keep the trail in view.
    out.fov = (camera.aspect < 1 ? 74 : 58) + clamp(st.v / 14, 0, 1) * 9;
    return out;
  }

  function placeRider(dt) {
    const st = ride.state;
    const p = ride.sample(st.s, tmpA);
    rider.group.position.set(st.x, st.y, st.z);
    rider.group.rotation.y = Math.atan2(p.tx, p.tz) + st.psi;
    const tumble = st.crashed ? Math.min(1.5, st.crashTime * 5) : 0;
    rider.update({
      pedal: st.pedal,
      lean: st.crashed ? 1.15 : st.lean,
      pitch: st.crashed ? 0.1 : st.pitch,
      crouch: st.crouch,
      time: clock,
      speed: st.v,
      wheel: st.wheel,
      tumble,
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
      placeRider(dt);
      if (p >= 1) {
        stage.setState({ rise: 1, reveal: 1, ink: 1, pop: 1 });
        rider.group.scale.setScalar(1);
        setPhase('ride');
        hooks.onRideStart?.();
      }
    } else if (phase === 'ride' || phase === 'crashed' || phase === 'finished') {
      const events = ride.step(dt, input.read());
      for (const ev of events) {
        if (ev.type === 'landmark') hooks.onLandmark?.(ev.landmark);
        else if (ev.type === 'finish') {
          setPhase('finished');
          hooks.onFinish?.({ time: ev.time });
        } else if (ev.type === 'crash') {
          setPhase('crashed');
          hooks.onCrash?.(ev.reason);
        } else if (ev.type === 'splash') hooks.onSplash?.();
        else if (ev.type === 'land') hooks.onLand?.(ev);
      }
      placeRider(dt);
      if (phase === 'finished') {
        // A slow orbit once the rider has rolled to a stop.
        const st = ride.state;
        const a = camHeading + Math.PI + st.finishTime * 0.22;
        chase.pos.set(st.x + Math.sin(a) * 9.5, st.y + 3.4, st.z + Math.cos(a) * 9.5);
        chase.target.set(st.x, st.y + 1.0, st.z);
        chase.fov = 52;
      } else {
        chasePose(dt, chase);
      }
      camera.position.lerp(chase.pos, damp(phase === 'finished' ? 2.2 : 8, dt));
      look.lerp(chase.target, damp(10, dt));
      const fov = lerp(camera.fov, chase.fov, damp(4, dt));
      if (Math.abs(fov - camera.fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      camera.lookAt(look);
      hudClock += dt;
      if (hudClock > 0.05) {
        hudClock = 0;
        const st = ride.state;
        hooks.onHud?.({
          progress: clamp(st.s / ride.length, 0, 1),
          time: st.time,
          speed: st.v,
          air: st.air,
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
    /** Build the scene for a course and show it as a flat page. */
    async load(nextWorld, photoUrl) {
      world = nextWorld;
      ride = createRide(world);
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
      stage.setState({ rise: 1, reveal: 1, ink: 1, pop: 1 });
      rider.group.scale.setScalar(1);
      camHeading = Math.atan2(world.trail.tx[0], world.trail.tz[0]);
      chasePose(0.016, chase);
      camera.position.copy(chase.pos);
      look.copy(chase.target);
      setPhase('ride');
      hooks.onRideStart?.();
    },
    /** Back to the flat page, ready to tip again. */
    resetToPage() {
      if (!world) return;
      ride.reset();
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
