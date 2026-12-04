// The rider and bike: a drawn figure with a dark helmet, a red jersey and a
// red scarf to show which way the wind is going. The outline pass in
// stage.js draws the outer silhouette; each part here also carries a thin
// ink shell, so an arm in front of the body or a leg across the frame still
// gets its own line. Parts are lit from over the camera's shoulder, with
// pencil hatching on the side away from the light.
//
// The figure is posed every frame rather than animated: hands find the
// grips on the bars as they turn, feet find the pedals as the cranks go
// round, and the hips and shoulders move between seated, standing and
// crouched. The bike itself leans further than the rider in a corner, dives
// on the brakes and sags on a landing.

import * as THREE from 'three';

const SKIN = '#efd9bd';
const INK = '#2a2622';
const DARK = '#3d3833';
const RED = '#c2452f';
const FRAME = '#7a4a30';
const PAPER = '#f3ead8';
const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

const v = (x, y, z) => new THREE.Vector3(x, y, z);

function tube(a, b, radius, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 6), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

/**
 * A limb that can be re-posed every frame by stretching it between two
 * points: a tube with a ball at each end, so a bent arm or leg still reads
 * as one drawn line rather than two sausages. The ends can differ in size
 * and the cross-section can be flattened, which is how the torso is made.
 */
function limb(rA, rB, mat, { sx = 1, sz = 1 } = {}) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rB, rA, 1, 10, 1, true), mat);
  const ballA = new THREE.Mesh(new THREE.SphereGeometry(rA, 10, 8), mat);
  const ballB = new THREE.Mesh(new THREE.SphereGeometry(rB, 10, 8), mat);
  ballA.position.y = -0.5;
  ballB.position.y = 0.5;
  mesh.add(ballA, ballB);
  const dir = new THREE.Vector3();
  return {
    mesh,
    set(a, b) {
      dir.subVectors(b, a);
      const len = Math.max(0.05, dir.length());
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.scale.set(sx, len, sz);
      mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
      // The balls are children of a stretched tube, so squash them back.
      ballA.scale.set(1, 1 / len, 1);
      ballB.scale.set(1, 1 / len, 1);
    },
  };
}

/**
 * Two-bone reach: from a root towards a target, bending the joint towards
 * the pole. Writes the joint and the (possibly shortened) end.
 */
const ikU = new THREE.Vector3();
const ikN = new THREE.Vector3();
function reach(root, target, l1, l2, pole, joint, end) {
  ikU.subVectors(target, root);
  const d = Math.min(l1 + l2 - 0.002, Math.max(0.05, ikU.length()));
  ikU.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const away = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  ikN.copy(pole).addScaledVector(ikU, -pole.dot(ikU)).normalize();
  joint.copy(root).addScaledVector(ikU, along).addScaledVector(ikN, away);
  end.copy(root).addScaledVector(ikU, d);
}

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

const num = (x, fallback = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);

export function createRider() {
  const skin = fill(SKIN);
  const ink = fill(INK);
  const dark = fill(DARK);
  const red = fill(RED);
  const paper = fill(PAPER);
  const frameMat = fill(FRAME);
  const scarfMat = new THREE.MeshBasicMaterial({ color: RED, side: THREE.DoubleSide });
  const shell = shellMaterial();
  // Parts that get an ink shell; thin or boxy parts are left to the outline.
  const inked = [];

  const group = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.order = 'ZXY';
  group.add(tilt);
  const bike = new THREE.Group();
  bike.rotation.order = 'YZX';
  const body = new THREE.Group();
  tilt.add(bike, body);

  // ---- bike -------------------------------------------------------------
  // Bike space: z forward, y up, x to the rider's left, ground at y = 0.
  const R = v(0, 0.36, -0.56);
  const F = v(0, 0.36, 0.58);
  const BB = v(0, 0.33, -0.08);
  const S = v(0, 0.84, -0.3);
  const H1 = v(0, 0.92, 0.36);
  const H2 = v(0, 0.66, 0.43);
  const SADDLE = v(0, 1.0, -0.36);
  const headAxis = new THREE.Vector3().subVectors(H1, H2).normalize();

  const wheelGeo = new THREE.TorusGeometry(0.33, 0.058, 6, 24);
  const spokeGeo = new THREE.BoxGeometry(0.02, 0.64, 0.02);
  const makeWheel = (parent) => {
    const hub = new THREE.Group();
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
    parent.add(hub);
    return spin;
  };
  const rearHub = new THREE.Group();
  rearHub.position.copy(R);
  bike.add(rearHub);
  const rear = makeWheel(rearHub);
  // The front wheel turns with the bars.
  const frontHub = new THREE.Group();
  frontHub.position.copy(F);
  bike.add(frontHub);
  const front = makeWheel(frontHub);

  // The frame pivots on the rear axle, so the front dives on the brakes and
  // the whole thing sags into a landing while the wheels stay on the ground.
  // It is a dark wash rather than ink, so it separates from the rider's
  // legs; a pale bike disappears against pale ground.
  const frame = new THREE.Group();
  bike.add(frame);
  const frameTubes = [
    [BB, S, 0.05],
    [S, H1, 0.045],
    [BB, H2, 0.055],
    [H1, H2, 0.056],
    [S, v(0, 0.97, -0.33), 0.035],
  ];
  for (const [a, b, r] of frameTubes) {
    const t = tube(a, b, r, frameMat);
    frame.add(t);
    inked.push(t);
  }
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.3), ink);
  saddle.position.copy(SADDLE);
  saddle.rotation.x = 0.06;
  frame.add(saddle);
  // Rear triangle and fork are stretched every frame between the moving
  // frame and the fixed axles.
  const chainstay = limb(0.034, 0.034, frameMat);
  const seatstay = limb(0.03, 0.03, frameMat);
  const forkL = limb(0.032, 0.026, ink);
  const forkR = limb(0.032, 0.026, ink);
  bike.add(chainstay.mesh, seatstay.mesh, forkL.mesh, forkR.mesh);
  inked.push(chainstay.mesh, seatstay.mesh);

  // Bars: a stem and a wide riser bar, turning about the head tube.
  const bars = new THREE.Group();
  bars.position.copy(H1);
  frame.add(bars);
  bars.add(tube(v(0, 0, 0), v(0, 0.1, 0.02), 0.035, ink));
  bars.add(tube(v(0, 0.1, 0.02), v(0, 0.12, -0.04), 0.03, ink));
  bars.add(tube(v(-0.37, 0.13, -0.06), v(0.37, 0.13, -0.06), 0.022, ink));
  const GRIP = [v(-0.33, 0.13, -0.06), v(0.33, 0.13, -0.06)];

  const crank = new THREE.Group();
  crank.position.copy(BB);
  frame.add(crank);
  crank.add(tube(v(-0.1, 0, 0), v(0.1, 0, 0), 0.03, ink));
  crank.add(tube(v(0.11, 0, 0), v(0.11, 0, 0.17), 0.024, ink));
  crank.add(tube(v(-0.11, 0, 0), v(-0.11, 0, -0.17), 0.024, ink));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.016, 5, 18), ink);
  ring.position.set(-0.08, 0, 0);
  ring.rotation.y = Math.PI / 2;
  crank.add(ring);
  // Pedals on the ends of the arms; index 0 is the rider's right foot.
  const PEDAL = [v(-0.16, 0, -0.17), v(0.16, 0, 0.17)];
  const pedalGeo = new THREE.BoxGeometry(0.1, 0.025, 0.1);
  for (const p of PEDAL) {
    const pedal = new THREE.Mesh(pedalGeo, ink);
    pedal.position.copy(p);
    crank.add(pedal);
  }

  // ---- rider ------------------------------------------------------------
  // Proportions are a touch heroic so the figure reads at chase distance.
  const TORSO = 0.56;
  const UPPER_ARM = 0.3;
  const FOREARM = 0.29;
  const THIGH = 0.45;
  const SHIN = 0.46;

  const torso = limb(0.12, 0.155, red, { sx: 1.3, sz: 0.8 });
  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 9), dark);
  pelvis.scale.set(1.2, 0.85, 1);
  const neck = limb(0.05, 0.05, skin);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.118, 12, 10), skin);
  const helmetGroup = new THREE.Group();
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.152, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.58), dark);
  // A pale stripe over the crown, front to back: it is the first thing
  // seen from behind.
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.153, 0.022, 4, 18, Math.PI), paper);
  stripe.rotation.y = Math.PI / 2;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.025, 0.12), ink);
  visor.position.set(0, 0.035, 0.142);
  visor.rotation.x = 0.28;
  helmetGroup.add(helmet, stripe, visor);
  body.add(torso.mesh, pelvis, neck.mesh, head, helmetGroup);
  inked.push(torso.mesh, pelvis, head, helmet);

  const arms = [];
  for (const side of [-1, 1]) {
    // Short sleeves, so the forearms read against the jersey.
    const upper = limb(0.068, 0.06, red);
    const fore = limb(0.052, 0.045, skin);
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), ink);
    body.add(upper.mesh, fore.mesh, glove);
    inked.push(upper.mesh, fore.mesh);
    arms.push({ side, upper, fore, glove, shoulder: v(0, 0, 0), elbow: v(0, 0, 0), hand: v(0, 0, 0), grip: v(0, 0, 0) });
  }

  const legs = [];
  for (const side of [-1, 1]) {
    // Baggy shorts, bare shins, a knee pad between them.
    const thigh = limb(0.095, 0.075, dark);
    const shin = limb(0.07, 0.05, skin);
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.072, 8, 6), dark);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.25), ink);
    body.add(thigh.mesh, shin.mesh, pad, shoe);
    inked.push(thigh.mesh, shin.mesh, pad);
    legs.push({ side, thigh, shin, pad, shoe, hip: v(0, 0, 0), knee: v(0, 0, 0), foot: v(0, 0, 0), pedal: v(0, 0, 0) });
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

  function poseScarf(at, time, speed) {
    const lift = Math.min(1, speed / 9);
    for (let i = 0; i < SCARF_N; i++) {
      const t = i / (SCARF_N - 1);
      // Tied at the neck and streaming back low, so from the chase camera
      // it flies beside the shoulders rather than standing up off the head.
      const z = at.z - t * (0.34 + 0.5 * lift);
      const droop = t * t * (0.16 + (1 - lift) * 0.3);
      const wave = Math.sin(time * 12 - t * 5.5) * 0.07 * t * (0.4 + lift);
      const sway = Math.sin(time * 7.3 - t * 3) * 0.04 * t * lift;
      const y = at.y - droop + wave;
      const half = 0.085 * (1 - t * 0.5);
      const o = i * 6;
      scarfPos[o] = sway - half;
      scarfPos[o + 1] = y;
      scarfPos[o + 2] = z;
      scarfPos[o + 3] = sway + half;
      scarfPos[o + 4] = y + 0.02;
      scarfPos[o + 5] = z;
    }
    scarfGeo.attributes.position.needsUpdate = true;
    scarfGeo.computeBoundingSphere();
  }

  // Each inked part carries its shell as a child, so it follows every pose.
  for (const part of inked) {
    const targets = [part, ...part.children.filter((c) => c.isMesh)];
    for (const t of targets) t.add(new THREE.Mesh(t.geometry, shell));
  }

  // ---- posing -----------------------------------------------------------
  const m4 = new THREE.Matrix4();
  const bodyInv = new THREE.Matrix4();
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const hips = new THREE.Vector3();
  const chest = new THREE.Vector3();
  const neckAt = new THREE.Vector3();
  const headAt = new THREE.Vector3();
  const gripMid = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const frontPivot = new THREE.Vector3();
  let handsOff = 0;
  let lastTime = 0;

  /** A point on the bike (in the given part's space) in the rider's space. */
  function toBody(p, ...chain) {
    tmpA.copy(p);
    for (const o of chain) tmpA.applyMatrix4(o.matrix);
    return tmpA.applyMatrix4(bodyInv);
  }

  function update(pose = {}) {
    const time = num(pose.time);
    const dt = Math.min(0.1, Math.max(0, time - lastTime));
    lastTime = time;
    const crouch = num(pose.crouch);
    const sus = num(pose.sus, crouch * 0.6);
    const dive = num(pose.dive);
    const lean = num(pose.lean);
    const pedal = num(pose.pedal);
    const seated = num(pose.seated, 0);
    const drive = num(pose.drive);
    const brake = num(pose.brake);
    const whip = num(pose.whip);
    const bar = num(pose.bar);
    const steerAngle = num(pose.steer, bar * 0.3);
    const crashT = num(pose.crash, -1);
    const crashed = crashT >= 0;
    handsOff += ((pose.noHand && !crashed ? 1 : 0) - handsOff) * Math.min(1, dt * 12 || 1);
    const dip = pose.dip ? 1 : 0;

    // ---- the bike's own movement under the rider -----------------------
    crank.rotation.x = pedal;
    rear.rotation.z = -num(pose.wheel);
    front.rotation.z = -num(pose.wheel);
    // Turn the bars (and the wheel) a little more than the true steering
    // angle, so a turn reads from behind.
    const turn = -(steerAngle * 1.3 + bar * 0.12);
    frontHub.rotation.y = turn;
    bars.quaternion.setFromAxisAngle(headAxis, turn);

    // Frame: nose-down rotation about the rear axle, then the sag.
    const rx = -dive;
    frame.rotation.x = rx;
    frontPivot.copy(R).applyAxisAngle(X_AXIS, rx);
    frame.position.copy(R).sub(frontPivot);
    frame.position.y -= sus * 0.085;
    frame.updateMatrix();
    bars.updateMatrix();
    crank.updateMatrix();
    // Rear triangle and fork, from the moved frame to the axles.
    chainstay.set(tmpB.copy(BB).applyMatrix4(frame.matrix), R);
    seatstay.set(tmpB.copy(S).applyMatrix4(frame.matrix), R);
    tmpB.copy(H2).applyMatrix4(frame.matrix);
    forkL.set(tmpA.set(tmpB.x + 0.06, tmpB.y, tmpB.z), tmpB.set(F.x + 0.06, F.y, F.z));
    tmpB.copy(H2).applyMatrix4(frame.matrix);
    forkR.set(tmpA.set(tmpB.x - 0.06, tmpB.y, tmpB.z), tmpB.set(F.x - 0.06, F.y, F.z));

    // Bike under the body: laid over further than the rider in a corner,
    // rocked side to side when sprinting, thrown sideways in a whip.
    if (!crashed) {
      const rock = Math.sin(pedal) * 0.075 * Math.max(0, drive - 0.35);
      bike.rotation.set(0, whip * 0.85, lean * 0.3 + rock - whip * 0.45);
      bike.position.set(0, 0, 0);
    }

    // ---- the body -------------------------------------------------------
    tilt.rotation.z = lean;
    tilt.rotation.x = -num(pose.pitch);
    if (crashed) {
      // A crash throws the rider over the bars and leaves the bike to
      // tumble. The rider pitches forward past flat in the air, then settles
      // face down on the ground ahead of the bike rather than sinking into it.
      const t = crashT;
      const fall = Math.min(1, t / 0.9);
      const fly = Math.min(1, t / 0.7);
      const settle = Math.min(1, Math.max(0, (t - 0.75) / 0.35));
      body.position.set(0.15 * fall, 0.9 * Math.sin(fly * Math.PI) + 0.24 * fall, 1.8 * fall);
      body.rotation.set(1.85 * Math.min(1, t / 0.75) - 0.27 * settle, 0, 0.5 * fall);
      bike.rotation.set(0.3 * fall, 1.2 * fall, 1.45 * Math.min(1, t / 0.5));
      bike.position.set(0.2 * fall, 0.12 * fall, -0.3 * fall);
    } else {
      body.position.set(0, 0, 0);
      // The hips follow a whip part of the way.
      body.rotation.set(0, whip * 0.3, 0);
    }
    bike.updateMatrix();
    body.updateMatrix();
    bodyInv.copy(body.matrix).invert();

    // Hips: on the saddle to spin along, up and back over the bike to ride
    // it, low and further back in a crouch or under braking.
    const back = Math.min(1, brake * 0.8 + dip * 0.9 + Math.max(0, -dive) * 2);
    const saddleAt = toBody(tmpB.set(SADDLE.x, SADDLE.y + 0.07, SADDLE.z + 0.02), frame, bike);
    hips.set(
      0,
      1.2 - crouch * 0.3 - sus * 0.06 + drive * 0.05 - handsOff * 0.02,
      -0.38 - crouch * 0.1 - back * 0.14 + drive * 0.1,
    );
    if (!crashed) hips.lerp(saddleAt, seated);
    // Sprinting: the hips swing over the pedal going down.
    hips.x += Math.sin(pedal) * 0.03 * drive;

    // Torso: angle from horizontal. Upright when seated or hands-free, flat
    // in a crouch or a sprint, back on the brakes.
    let angle = 0.62 + seated * 0.18 - crouch * 0.26 - drive * 0.1 + back * 0.14 + handsOff * 0.35;
    if (crashed) angle = 0.4;
    chest.set(0, hips.y + Math.sin(angle) * TORSO, hips.z + Math.cos(angle) * TORSO);

    // Grips, and keep them within reach: if the bars are too far, the
    // shoulders go to them.
    const armReach = (UPPER_ARM + FOREARM) * 0.97;
    for (const arm of arms) {
      arm.grip.copy(toBody(GRIP[arm.side > 0 ? 1 : 0], bars, frame, bike));
    }
    gripMid.addVectors(arms[0].grip, arms[1].grip).multiplyScalar(0.5);
    if (!crashed && handsOff < 0.5) {
      // Shoulders sit narrower than the grips, which uses up some reach.
      const span = Math.abs(arms[1].grip.x - gripMid.x) - 0.19;
      const flat = Math.sqrt(Math.max(0.01, armReach * armReach - span * span));
      const dist = chest.distanceTo(gripMid);
      if (dist > flat) chest.lerp(gripMid, (dist - flat) / dist);
    }

    torso.set(hips, chest);
    pelvis.position.copy(hips);
    pelvis.rotation.set(-angle * 0.5, 0, 0);
    neckAt.set(chest.x, chest.y + 0.05, chest.z + 0.02);
    // Head up and looking down the trail, whatever the back is doing.
    headAt.set(chest.x, chest.y + 0.19, chest.z + 0.06 + (0.62 - angle) * 0.08);
    neck.set(neckAt, headAt);
    head.position.copy(headAt);
    helmetGroup.position.set(headAt.x, headAt.y + 0.012, headAt.z - 0.012);
    helmetGroup.rotation.set(-0.2 + (0.62 - angle) * 0.3, 0, 0);

    // Arms: elbows out and back, hands on the grips; thrown wide and up for
    // a no-hander; flailing in a crash.
    for (const arm of arms) {
      arm.shoulder.set(chest.x + arm.side * 0.19, chest.y - 0.03, chest.z - 0.02);
      if (crashed) {
        const flap = Math.sin(time * 11 + arm.side) * 0.25;
        tmpB.set(arm.shoulder.x + arm.side * 0.45, arm.shoulder.y + 0.15 + flap, arm.shoulder.z + 0.3);
      } else {
        tmpB.copy(arm.grip);
        if (handsOff > 0) {
          tmpA.set(arm.shoulder.x + arm.side * 0.55, arm.shoulder.y + 0.3, arm.shoulder.z - 0.05);
          tmpB.lerp(tmpA, handsOff);
        }
      }
      // Elbows out and back, more so the lower the rider gets.
      pole.set(arm.side * (0.45 + crouch * 0.15), -0.45 - handsOff * 0.4, -0.75);
      reach(arm.shoulder, tmpB, UPPER_ARM, FOREARM, pole, arm.elbow, arm.hand);
      arm.upper.set(arm.shoulder, arm.elbow);
      arm.fore.set(arm.elbow, arm.hand);
      arm.glove.position.copy(arm.hand);
    }

    // Legs: hips to pedals, knees forward and a little out.
    for (const leg of legs) {
      leg.hip.set(hips.x + leg.side * 0.1, hips.y - 0.04, hips.z + 0.02);
      if (crashed) {
        const kick = Math.sin(time * 9 + leg.side * 2) * 0.2;
        leg.pedal.set(leg.hip.x + leg.side * 0.2, leg.hip.y - 0.55, leg.hip.z + 0.25 + kick);
      } else {
        leg.pedal.copy(toBody(PEDAL[leg.side > 0 ? 1 : 0], crank, frame, bike));
        leg.pedal.y += 0.06;
      }
      pole.set(leg.side * 0.25, 0.25, 1);
      reach(leg.hip, leg.pedal, THIGH, SHIN, pole, leg.knee, leg.foot);
      leg.thigh.set(leg.hip, leg.knee);
      leg.shin.set(leg.knee, leg.foot);
      leg.pad.position.copy(leg.knee).addScaledVector(pole.normalize(), 0.03);
      leg.shoe.position.set(leg.foot.x, leg.foot.y - 0.05, leg.foot.z + 0.04);
    }

    // Scarf from the back of the neck.
    poseScarf(tmpA.set(chest.x, chest.y + 0.02, chest.z - 0.08), time, num(pose.speed));
  }

  update({});

  return { group, tilt, bike, body, update };
}
