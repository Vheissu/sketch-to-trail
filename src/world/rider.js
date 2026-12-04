// The rider and bike: a drawn figure with a dark helmet, a red jersey and a
// red scarf to show which way the wind is going. The outline pass in
// stage.js draws the outer silhouette; each part here also carries a thin
// ink shell, so an arm in front of the body or a leg across the frame still
// gets its own line. Parts are lit from over the camera's shoulder, with
// pencil hatching on the side away from the light.

import * as THREE from 'three';

const SKIN = '#efd9bd';
const INK = '#2a2622';
const DARK = '#3d3833';
const RED = '#c2452f';
const FRAME = '#7a4a30';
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
  // A plain tube with a ball at each end, so a bent arm or leg still reads
  // as one drawn line rather than two sausages.
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 10, 1, true), mat);
  const ballGeo = new THREE.SphereGeometry(radius, 10, 8);
  const ballA = new THREE.Mesh(ballGeo, mat);
  const ballB = new THREE.Mesh(ballGeo, mat);
  ballA.position.y = -0.5;
  ballB.position.y = 0.5;
  mesh.add(ballA, ballB);
  const tmpDir = new THREE.Vector3();
  return {
    mesh,
    set(a, b) {
      tmpDir.subVectors(b, a);
      const len = tmpDir.length();
      mesh.position.copy(a).addScaledVector(tmpDir, 0.5);
      mesh.scale.set(1, Math.max(0.05, len), 1);
      mesh.quaternion.setFromUnitVectors(UP, tmpDir.normalize());
      // The balls are children of a stretched tube, so squash them back.
      const k = 1 / Math.max(0.05, len);
      ballA.scale.set(1, k, 1);
      ballB.scale.set(1, k, 1);
    },
  };
}

const v = (x, y, z) => new THREE.Vector3(x, y, z);

/** A flat colour, a shade darker with pencil hatching away from the light. */
function fill(color, { side = THREE.FrontSide } = {}) {
  return new THREE.ShaderMaterial({
    side,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uInk: { value: new THREE.Color(INK) },
      // Same cap as the stage's renderer, so the hatch is the same size on any screen.
      uPx: { value: Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      void main() {
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uInk;
      uniform float uPx;
      varying vec3 vN;
      void main() {
        // Light from above and over the camera's left shoulder, so the
        // rider always shows a lit side and a shaded side.
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        float l = dot(n, normalize(vec3(-0.5, 0.7, 0.5)));
        float lit = smoothstep(-0.08, 0.08, l);
        vec3 c = mix(uColor * 0.8, uColor, lit);
        float h = mod((gl_FragCoord.x + gl_FragCoord.y) / uPx, 6.0);
        float line = 1.0 - smoothstep(0.9, 1.8, h);
        c = mix(c, uInk, line * (1.0 - lit) * 0.4);
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

/** An ink shell: the back faces pushed out a little, a steady line width. */
function shellMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { uInk: { value: new THREE.Color(INK) } },
    vertexShader: /* glsl */ `
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        mv.xyz += n * (0.008 + 0.0022 * -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk;
      void main() {
        gl_FragColor = vec4(uInk, 1.0);
      }
    `,
  });
}

export function createRider() {
  const skin = fill(SKIN);
  const ink = fill(INK);
  const dark = fill(DARK);
  const red = fill(RED);
  const scarfMat = new THREE.MeshBasicMaterial({ color: RED, side: THREE.DoubleSide });
  const shell = shellMaterial();
  // Parts that get an ink shell; thin or boxy parts are left to the outline.
  const inked = [];

  const group = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.order = 'ZXY';
  group.add(tilt);
  const bike = new THREE.Group();
  const body = new THREE.Group();
  tilt.add(bike, body);
  body.scale.setScalar(1.14);

  // ---- bike -------------------------------------------------------------
  const R = v(0, 0.36, -0.56);
  const F = v(0, 0.36, 0.58);
  const BB = v(0, 0.33, -0.08);
  const S = v(0, 0.84, -0.3);
  const H1 = v(0, 0.92, 0.36);
  const H2 = v(0, 0.66, 0.43);
  const HB = v(0, 1.03, 0.33);

  const wheelGeo = new THREE.TorusGeometry(0.33, 0.058, 6, 24);
  const spokeGeo = new THREE.BoxGeometry(0.02, 0.64, 0.02);
  const makeWheel = (at) => {
    const hub = new THREE.Group();
    hub.position.copy(at);
    hub.rotation.y = Math.PI / 2;
    const spin = new THREE.Group();
    hub.add(spin);
    const tyre = new THREE.Mesh(wheelGeo, ink);
    spin.add(tyre);
    inked.push(tyre);
    for (let k = 0; k < 4; k++) {
      const spoke = new THREE.Mesh(spokeGeo, ink);
      spoke.rotation.z = (k * Math.PI) / 4;
      spin.add(spoke);
    }
    bike.add(hub);
    return spin;
  };
  const rear = makeWheel(R);
  const front = makeWheel(F);

  // The frame is a dark wash rather than ink, so it separates from the
  // rider's legs; a pale bike disappears against pale ground.
  const frameMat = fill(FRAME);
  const frame = [
    [BB, S, 0.05],
    [S, H1, 0.045],
    [BB, H2, 0.052],
    [H1, H2, 0.054],
    [BB, R, 0.038],
    [S, R, 0.036],
    [H2, F, 0.042],
    [v(0, 0.9, -0.3), v(0, 0.99, -0.34), 0.04],
    [H1, HB, 0.042],
  ];
  for (const [a, b, r] of frame) {
    const t = tube(a, b, r, frameMat);
    bike.add(t);
    inked.push(t);
  }
  bike.add(tube(v(-0.36, 1.05, 0.3), v(0.36, 1.05, 0.3), 0.03, ink));
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.32), ink);
  saddle.position.set(0, 1.0, -0.36);
  bike.add(saddle);

  const crank = new THREE.Group();
  crank.position.copy(BB);
  bike.add(crank);
  crank.add(tube(v(-0.1, 0, 0), v(0.1, 0, 0), 0.03, ink));
  const armL = tube(v(0.11, 0, 0), v(0.11, 0, 0.17), 0.024, ink);
  const armR = tube(v(-0.11, 0, 0), v(-0.11, 0, -0.17), 0.024, ink);
  crank.add(armL, armR);

  // ---- rider ------------------------------------------------------------
  const hips = v(0, 1.0, -0.28);
  const chest = v(0, 1.44, 0.1);
  const headAt = v(0, 1.63, 0.2);
  const torso = limb(0.16, red);
  torso.set(hips, chest);
  body.add(torso.mesh);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), skin);
  head.position.copy(headAt);
  body.add(head);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.165, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), dark);
  helmet.position.copy(headAt);
  helmet.rotation.x = -0.25;
  body.add(helmet);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.16), ink);
  visor.position.set(0, 1.66, 0.33);
  visor.rotation.x = 0.25;
  body.add(visor);
  const neck = limb(0.06, skin);
  neck.set(chest, headAt);
  body.add(neck.mesh);
  inked.push(torso.mesh, head, helmet);

  const arms = [];
  for (const side of [-1, 1]) {
    const shoulder = v(side * 0.19, 1.4, 0.1);
    const elbow = v(side * 0.31, 1.2, 0.2);
    const hand = v(side * 0.31, 1.06, 0.3);
    // Short sleeves, so the forearms read against the jersey.
    const upper = limb(0.064, red);
    const fore = limb(0.05, skin);
    inked.push(upper.mesh, fore.mesh);
    upper.set(shoulder, elbow);
    fore.set(elbow, hand);
    body.add(upper.mesh, fore.mesh);
    arms.push({ upper, fore, shoulder, elbow, hand, side });
  }

  const THIGH = 0.46;
  const SHIN = 0.48;
  const legs = [];
  for (const side of [-1, 1]) {
    const thigh = limb(0.086, dark);
    const shin = limb(0.06, skin);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.26), ink);
    inked.push(thigh.mesh, shin.mesh);
    body.add(thigh.mesh, shin.mesh, shoe);
    legs.push({ side, thigh, shin, shoe, hip: v(side * 0.11, 0.98, -0.26), knee: v(0, 0, 0), foot: v(0, 0, 0) });
  }

  // ---- scarf ------------------------------------------------------------
  const SCARF_N = 8;
  const scarfGeo = new THREE.BufferGeometry();
  const scarfPos = new Float32Array(SCARF_N * 2 * 3);
  scarfGeo.setAttribute('position', new THREE.BufferAttribute(scarfPos, 3));
  const scarfIdx = [];
  for (let i = 0; i < SCARF_N - 1; i++) {
    const o = i * 2;
    scarfIdx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
  }
  scarfGeo.setIndex(scarfIdx);
  const scarf = new THREE.Mesh(scarfGeo, scarfMat);
  scarf.frustumCulled = false;
  body.add(scarf);

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpU = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const FORWARD = v(0, 0, 1);
  const out = new THREE.Vector3();

  function poseLegs(phase, crouch) {
    for (const leg of legs) {
      const a = phase + (leg.side > 0 ? 0 : Math.PI);
      leg.foot.set(leg.side * 0.13, BB.y + Math.sin(a) * 0.17 - 0.04, BB.z + Math.cos(a) * 0.17);
      leg.hip.set(leg.side * 0.11, 0.98 - crouch * 0.1, -0.26 + crouch * 0.04);
      tmpU.subVectors(leg.foot, leg.hip);
      const d = Math.min(THIGH + SHIN - 0.01, tmpU.length());
      tmpU.normalize();
      const along = (THIGH * THIGH - SHIN * SHIN + d * d) / (2 * d);
      const away = Math.sqrt(Math.max(0, THIGH * THIGH - along * along));
      tmpN.copy(FORWARD).addScaledVector(tmpU, -FORWARD.dot(tmpU)).normalize();
      leg.knee.copy(leg.hip).addScaledVector(tmpU, along).addScaledVector(tmpN, away);
      leg.thigh.set(leg.hip, leg.knee);
      leg.shin.set(leg.knee, leg.foot);
      leg.shoe.position.set(leg.foot.x, leg.foot.y - 0.02, leg.foot.z + 0.05);
    }
  }

  function poseScarf(time, speed) {
    const lift = Math.min(1, speed / 9);
    for (let i = 0; i < SCARF_N; i++) {
      const t = i / (SCARF_N - 1);
      // Tied at the neck and streaming back low, so from the chase camera
      // it flies beside the shoulders rather than standing up off the head.
      const z = 0.0 - t * (0.34 + 0.5 * lift);
      const droop = t * t * (0.16 + (1 - lift) * 0.3);
      const wave = Math.sin(time * 12 - t * 5.5) * 0.07 * t * (0.4 + lift);
      const y = 1.42 - droop + wave;
      const half = 0.085 * (1 - t * 0.5);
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

  // Each inked part carries its shell as a child, so it follows every pose.
  for (const part of inked) {
    const targets = [part, ...part.children.filter((c) => c.isMesh)];
    for (const t of targets) t.add(new THREE.Mesh(t.geometry, shell));
  }

  poseLegs(0, 0);
  poseScarf(0, 0);

  return {
    group,
    tilt,
    bike,
    body,
    /**
     * @param pose { pedal, lean, pitch, crouch, time, speed, wheel, air,
     *               noHand, dip, crash, ground }
     */
    update(pose) {
      crank.rotation.x = pose.pedal;
      rear.rotation.z = -pose.wheel;
      front.rotation.z = -pose.wheel;
      const crouch = pose.crouch || 0;
      poseLegs(pose.pedal, crouch);

      // Arms: on the bars, or thrown wide for a no-hander.
      for (const arm of arms) {
        tmpA.copy(arm.shoulder);
        tmpA.y -= crouch * 0.1;
        tmpA.z += crouch * 0.04;
        if (pose.noHand) {
          out.set(arm.side * 0.62, 1.52, 0.02);
          tmpB.copy(arm.shoulder).lerp(out, 0.55);
          arm.upper.set(tmpA, tmpB);
          arm.fore.set(tmpB, out);
        } else {
          tmpB.copy(arm.elbow);
          tmpB.y -= crouch * 0.07;
          arm.upper.set(tmpA, tmpB);
          arm.fore.set(tmpB, arm.hand);
        }
      }
      torso.set(tmpA.copy(hips).setY(hips.y - crouch * 0.1), tmpB.copy(chest).setY(chest.y - crouch * 0.12));
      head.position.set(0, headAt.y - crouch * 0.14, headAt.z + crouch * 0.03);
      helmet.position.copy(head.position);
      visor.position.set(0, headAt.y + 0.03 - crouch * 0.14, headAt.z + 0.13 + crouch * 0.03);
      poseScarf(pose.time || 0, pose.speed || 0);

      tilt.rotation.z = pose.lean || 0;
      tilt.rotation.x = -(pose.pitch || 0);

      // A crash throws the rider over the bars and leaves the bike to
      // tumble. The rider pitches forward past flat in the air, then settles
      // face down on the ground ahead of the bike rather than sinking into it.
      if (pose.crash >= 0) {
        const t = pose.crash;
        const fall = Math.min(1, t / 0.9);
        const fly = Math.min(1, t / 0.7);
        const settle = Math.min(1, Math.max(0, (t - 0.75) / 0.35));
        body.position.set(0.15 * fall, 0.9 * Math.sin(fly * Math.PI) + 0.24 * fall, 1.8 * fall);
        body.rotation.set(1.85 * Math.min(1, t / 0.75) - 0.27 * settle, 0, 0.5 * fall);
        bike.rotation.set(0.3 * fall, 1.2 * fall, 1.45 * Math.min(1, t / 0.5));
        bike.position.set(0.2 * fall, 0.12 * fall, -0.3 * fall);
      } else {
        body.position.set(0, 0, 0);
        body.rotation.set(0, 0, 0);
        bike.position.set(0, 0, 0);
        bike.rotation.set(0, 0, 0);
      }
    },
  };
}
