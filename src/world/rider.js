// The rider and bike: a simple ink silhouette that still reads at speed.
// Built from capsules and tubes, with a red pencil scarf to show motion.

import * as THREE from 'three';

const INK = '#262320';
const RED = '#c2452f';
const UP = new THREE.Vector3(0, 1, 0);

function tube(a, b, radius, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 6), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

/** A limb that can be re-posed every frame by stretching it between two points. */
function limb(radius, mat) {
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, 1, 3, 8), mat);
  const tmpDir = new THREE.Vector3();
  return {
    mesh,
    set(a, b) {
      tmpDir.subVectors(b, a);
      const len = tmpDir.length();
      mesh.position.copy(a).addScaledVector(tmpDir, 0.5);
      mesh.scale.set(1, Math.max(0.05, len - radius * 2), 1);
      mesh.quaternion.setFromUnitVectors(UP, tmpDir.normalize());
    },
  };
}

const v = (x, y, z) => new THREE.Vector3(x, y, z);

export function createRider() {
  const ink = new THREE.MeshBasicMaterial({ color: INK });
  const red = new THREE.MeshBasicMaterial({ color: RED, side: THREE.DoubleSide });
  const group = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.order = 'ZXY';
  group.add(tilt);
  const body = new THREE.Group();
  body.scale.setScalar(1.14);
  tilt.add(body);

  // ---- bike -------------------------------------------------------------
  const R = v(0, 0.36, -0.56);
  const F = v(0, 0.36, 0.58);
  const BB = v(0, 0.33, -0.08);
  const S = v(0, 0.84, -0.3);
  const H1 = v(0, 0.92, 0.36);
  const H2 = v(0, 0.66, 0.43);
  const HB = v(0, 1.03, 0.33);

  const wheelGeo = new THREE.TorusGeometry(0.32, 0.04, 6, 18);
  const spokesGeo = new THREE.BoxGeometry(0.02, 0.62, 0.02);
  const makeWheel = (at) => {
    const hub = new THREE.Group();
    hub.position.copy(at);
    hub.rotation.y = Math.PI / 2;
    const spin = new THREE.Group();
    hub.add(spin);
    spin.add(new THREE.Mesh(wheelGeo, ink));
    for (let k = 0; k < 3; k++) {
      const spoke = new THREE.Mesh(spokesGeo, ink);
      spoke.rotation.z = (k * Math.PI) / 3;
      spin.add(spoke);
    }
    body.add(hub);
    return spin;
  };
  const rear = makeWheel(R);
  const front = makeWheel(F);

  const frame = [
    [BB, S, 0.035],
    [S, H1, 0.032],
    [BB, H2, 0.038],
    [H1, H2, 0.04],
    [BB, R, 0.028],
    [S, R, 0.026],
    [H2, F, 0.03],
    [v(0, 0.9, -0.3), v(0, 0.99, -0.34), 0.03],
    [H1, HB, 0.03],
  ];
  for (const [a, b, r] of frame) body.add(tube(a, b, r, ink));
  body.add(tube(v(-0.34, 1.05, 0.3), v(0.34, 1.05, 0.3), 0.028, ink));
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.3), ink);
  saddle.position.set(0, 1.0, -0.36);
  body.add(saddle);

  const crank = new THREE.Group();
  crank.position.copy(BB);
  body.add(crank);
  crank.add(tube(v(-0.1, 0, 0), v(0.1, 0, 0), 0.03, ink));
  const armL = tube(v(0.11, 0, 0), v(0.11, 0, 0.17), 0.022, ink);
  const armR = tube(v(-0.11, 0, 0), v(-0.11, 0, -0.17), 0.022, ink);
  crank.add(armL, armR);

  // ---- rider ------------------------------------------------------------
  const hips = v(0, 1.0, -0.28);
  const chest = v(0, 1.44, 0.1);
  const headAt = v(0, 1.63, 0.2);
  const torso = limb(0.15, ink);
  torso.set(hips, chest);
  body.add(torso.mesh);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 10, 8), ink);
  head.position.copy(headAt);
  body.add(head);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.16), ink);
  visor.position.set(0, 1.66, 0.33);
  visor.rotation.x = 0.25;
  body.add(visor);
  const neck = limb(0.06, ink);
  neck.set(chest, headAt);
  body.add(neck.mesh);

  const arms = [];
  for (const side of [-1, 1]) {
    const shoulder = v(side * 0.19, 1.4, 0.1);
    const elbow = v(side * 0.31, 1.2, 0.2);
    const hand = v(side * 0.31, 1.06, 0.3);
    const upper = limb(0.055, ink);
    const fore = limb(0.048, ink);
    upper.set(shoulder, elbow);
    fore.set(elbow, hand);
    body.add(upper.mesh, fore.mesh);
    arms.push({ upper, fore, shoulder, elbow, hand });
  }

  const THIGH = 0.46;
  const SHIN = 0.48;
  const legs = [];
  for (const side of [-1, 1]) {
    const thigh = limb(0.075, ink);
    const shin = limb(0.06, ink);
    body.add(thigh.mesh, shin.mesh);
    legs.push({ side, thigh, shin, hip: v(side * 0.11, 0.98, -0.26), knee: v(0, 0, 0), foot: v(0, 0, 0) });
  }

  // ---- scarf ------------------------------------------------------------
  const SCARF_N = 7;
  const scarfGeo = new THREE.BufferGeometry();
  const scarfPos = new Float32Array(SCARF_N * 2 * 3);
  scarfGeo.setAttribute('position', new THREE.BufferAttribute(scarfPos, 3));
  const scarfIdx = [];
  for (let i = 0; i < SCARF_N - 1; i++) {
    const o = i * 2;
    scarfIdx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
  }
  scarfGeo.setIndex(scarfIdx);
  const scarf = new THREE.Mesh(scarfGeo, red);
  scarf.frustumCulled = false;
  body.add(scarf);

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpU = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const FORWARD = v(0, 0, 1);

  function poseLegs(phase, crouch) {
    for (const leg of legs) {
      const a = phase + (leg.side > 0 ? 0 : Math.PI);
      // Pedal position on the crank circle, in the bike's side plane.
      leg.foot.set(leg.side * 0.13, BB.y + Math.sin(a) * 0.17 - 0.04, BB.z + Math.cos(a) * 0.17);
      leg.hip.set(leg.side * 0.11, 0.98 - crouch * 0.1, -0.26 + crouch * 0.04);
      tmpU.subVectors(leg.foot, leg.hip);
      const d = Math.min(THIGH + SHIN - 0.01, tmpU.length());
      tmpU.normalize();
      const along = (THIGH * THIGH - SHIN * SHIN + d * d) / (2 * d);
      const out = Math.sqrt(Math.max(0, THIGH * THIGH - along * along));
      tmpN.copy(FORWARD).addScaledVector(tmpU, -FORWARD.dot(tmpU)).normalize();
      leg.knee.copy(leg.hip).addScaledVector(tmpU, along).addScaledVector(tmpN, out);
      leg.thigh.set(leg.hip, leg.knee);
      leg.shin.set(leg.knee, leg.foot);
    }
  }

  function poseScarf(time, speed) {
    const lift = Math.min(1, speed / 9);
    for (let i = 0; i < SCARF_N; i++) {
      const t = i / (SCARF_N - 1);
      const z = 0.02 - t * (0.35 + 0.55 * lift);
      const droop = (1 - lift) * t * t * 0.42;
      const wave = Math.sin(time * 11 - t * 5.5) * 0.07 * t * (0.4 + lift);
      const y = 1.5 - droop + wave;
      const half = 0.075 * (1 - t * 0.55);
      const o = i * 6;
      scarfPos[o] = -half;
      scarfPos[o + 1] = y;
      scarfPos[o + 2] = z;
      scarfPos[o + 3] = half;
      scarfPos[o + 4] = y + 0.02;
      scarfPos[o + 5] = z;
    }
    scarfGeo.attributes.position.needsUpdate = true;
  }

  poseLegs(0, 0);
  poseScarf(0, 0);

  return {
    group,
    tilt,
    body,
    /**
     * @param pose { pedal, lean, pitch, crouch, time, speed, wheel, tumble }
     */
    update(pose) {
      crank.rotation.x = pose.pedal;
      rear.rotation.z = -pose.wheel;
      front.rotation.z = -pose.wheel;
      const crouch = pose.crouch || 0;
      poseLegs(pose.pedal, crouch);
      // Arms follow the shoulders down when the rider crouches.
      for (const arm of arms) {
        tmpA.copy(arm.shoulder);
        tmpA.y -= crouch * 0.1;
        tmpA.z += crouch * 0.04;
        tmpB.copy(arm.elbow);
        tmpB.y -= crouch * 0.07;
        arm.upper.set(tmpA, tmpB);
        arm.fore.set(tmpB, arm.hand);
      }
      torso.set(tmpA.copy(hips).setY(hips.y - crouch * 0.1), tmpB.copy(chest).setY(chest.y - crouch * 0.12));
      head.position.set(0, headAt.y - crouch * 0.14, headAt.z + crouch * 0.03);
      visor.position.set(0, headAt.y + 0.03 - crouch * 0.14, headAt.z + 0.13 + crouch * 0.03);
      poseScarf(pose.time || 0, pose.speed || 0);
      tilt.rotation.z = pose.lean || 0;
      tilt.rotation.x = -(pose.pitch || 0);
      tilt.rotation.y = pose.tumble || 0;
    },
  };
}
