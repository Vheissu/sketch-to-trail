// What the page lies on. The drawn sheet has a torn edge and sits on a
// sketchbook with a spiral binding; the sketchbook sits on a wooden desk
// with a pencil and an eraser beside it. Everything here is outside the
// page, built once per world, and drawn with the same marks as the hills.

import * as THREE from 'three';
import { NOISE_GLSL, FOG_GLSL, HATCH_GLSL, TEAR_GLSL, PIXEL_RATIO, tearFor, tornOutline, addInkEdges, sketchMaterial } from './sketch.js';

const col = (hex) => new THREE.Color(hex);
const LIGHT = new THREE.Vector3(-0.5, 1, 0.35).normalize();
/** The top of the sketchbook, just under the drawn sheet. */
const PAD_TOP = -0.55;

function fogUniforms(sky, near = 140, far = 700) {
  return { uSky: { value: col(sky) }, uFogNear: { value: near }, uFogFar: { value: far } };
}

function deskMaterial(P) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDesk: { value: col(P.desk) },
      uInk: { value: col(P.ink) },
      uPad: { value: new THREE.Vector4(-1, 1, -1, 1) },
      uThick: { value: 5 },
      uLight: { value: LIGHT.clone() },
      uPx: PIXEL_RATIO,
      ...fogUniforms(P.sky),
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uDesk;
      uniform vec3 uInk;
      uniform vec4 uPad;
      uniform float uThick;
      uniform vec3 uLight;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      ${HATCH_GLSL}
      void main() {
        vec2 p = vWorld.xz;
        vec2 centre = vec2(uPad.x + uPad.y, uPad.z + uPad.w) * 0.5;
        vec2 halfSize = vec2(uPad.y - uPad.x, uPad.w - uPad.z) * 0.5;
        vec2 q0 = abs(p - centre) - halfSize;
        float inPad = length(max(q0, 0.0)) + min(max(q0.x, q0.y), 0.0);
        // The sketchbook covers this; the hills can dip below the desk.
        if (inPad < -0.5) discard;

        // Planks running across, each a slightly different wash.
        float plankW = uThick * 6.0;
        float pz = p.y / plankW;
        float id = floor(pz);
        float tone = hash21(vec2(id, 3.0));
        vec3 c = uDesk * (0.9 + 0.12 * tone);
        c *= 0.95 + 0.08 * fbm(vec2(p.x * 0.012, p.y * 0.05) + id * 7.0);
        // Grain: long wavy pencil lines along each plank.
        float gs = uThick * 0.5;
        float g = (p.y + 2.4 * sin(p.x * 0.011 + id * 2.3) + 3.0 * fbm(vec2(p.x * 0.005, p.y * 0.03) + id)) / gs;
        float grain = hatchLines(g, p.x / gs * 0.12, 9.0, 1.0, 3.0, id);
        c = mix(c, uDesk * 0.6, grain * 0.5);
        // Seams between planks in ink.
        float sd = abs(fract(pz + 0.5) - 0.5) * plankW;
        float sfw = fwidth(p.y) * uPx;
        float seam = (1.0 - smoothstep(sfw * 0.8, sfw * 2.2, sd)) * (1.0 - smoothstep(1.0, 3.0, sfw));
        c = mix(c, uInk, seam * 0.55);

        // The sketchbook's shadow, hatched, thrown away from the light.
        vec2 off = -uLight.xz / uLight.y * uThick;
        vec2 q = abs(p - off - centre) - halfSize;
        float sdist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
        float shadow = 1.0 - smoothstep(-uThick * 0.2, uThick * 0.5 + 2.0 * (vnoise(p * 0.08) - 0.5), sdist);
        float ao = 1.0 - smoothstep(0.0, uThick * 1.2, inPad);
        c *= 1.0 - 0.14 * shadow - 0.08 * ao;
        float hs = hatchLines(dot(p, vec2(0.7071, 0.7071)) * 0.9, dot(p, vec2(-0.7071, 0.7071)) * 0.9, 6.0, 1.1, 4.0, 2.0);
        c = mix(c, uInk, hs * shadow * 0.42);
        gl_FragColor = vec4(applyFade(c, vWorld), 1.0);
      }
    `,
  });
}

/** The top face of the sketchbook, round the torn sheet. */
function padTopMaterial(P) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBounds: { value: new THREE.Vector4() },
      uTear: { value: new THREE.Vector2(3, 1) },
      uPaper: { value: col(P.paper) },
      uShade: { value: col(P.paperShade) },
      uInk: { value: col(P.ink) },
      uLight: { value: LIGHT.clone() },
      ...fogUniforms(P.sky, 200, 800),
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPaper;
      uniform vec3 uShade;
      uniform vec3 uInk;
      uniform vec3 uLight;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      ${TEAR_GLSL}
      void main() {
        vec2 p = vWorld.xz;
        // The torn sheet covers the middle.
        if (tornInside(p) > 0.2) discard;
        vec3 c = mix(uPaper, uShade, 0.45) * (0.97 + 0.05 * vnoise(p * 0.3));
        // The sheet's own small shadow on the page beneath.
        vec2 off = -uLight.xz / uLight.y * 0.9;
        float sh = smoothstep(-1.2, 0.0, tornInside(p - off));
        c *= 1.0 - 0.16 * sh;
        gl_FragColor = vec4(applyFade(c, vWorld), 1.0);
      }
    `,
  });
}

/** The sides of the sketchbook: the edges of a stack of pages. */
function padSideMaterial(P) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPaper: { value: col(P.paper) },
      uShade: { value: col(P.paperShade) },
      uInk: { value: col(P.ink) },
      uLight: { value: LIGHT.clone() },
      uTop: { value: PAD_TOP },
      uPx: PIXEL_RATIO,
      uBottom: { value: -5 },
      ...fogUniforms(P.sky, 200, 800),
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPaper;
      uniform vec3 uShade;
      uniform vec3 uInk;
      uniform vec3 uLight;
      uniform float uTop;
      uniform float uBottom;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${FOG_GLSL}
      ${HATCH_GLSL}
      void main() {
        vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float lit = smoothstep(-0.2, 0.4, dot(N, uLight));
        vec3 c = mix(uShade * 0.9, mix(uPaper, uShade, 0.3), lit);
        // Page edges: fine lines, closer together than the eye can count.
        float depth = (uTop - vWorld.y) / max(0.01, uTop - uBottom);
        float along = vWorld.x + vWorld.z;
        float pages = hatchLines(depth * 60.0, along * 0.4, 5.0, 0.9, 4.0, 1.0);
        c = mix(c, uInk, pages * 0.22);
        // Darker where it meets the desk.
        c *= 0.86 + 0.14 * smoothstep(0.75, 0.98, 1.0 - depth);
        c *= 1.0 - 0.1 * smoothstep(0.85, 1.0, depth);
        gl_FragColor = vec4(applyFade(c, vWorld), 1.0);
      }
    `,
  });
}

/** The torn edge of the drawn sheet, hanging from the hills to the pad. */
function sheetEdgeMaterial(P) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uRise: { value: 0 },
      uPaper: { value: col(P.paper) },
      uShade: { value: col(P.paperShade) },
      uLight: { value: LIGHT.clone() },
      ...fogUniforms(P.sky, 260, 900),
    },
    vertexShader: /* glsl */ `
      attribute float aTop;
      attribute float aHeight;
      uniform float uRise;
      varying vec3 vWorld;
      varying float vTop;
      void main() {
        vec3 p = position;
        p.y = mix(${PAD_TOP.toFixed(2)}, aHeight * uRise, aTop);
        vWorld = p;
        vTop = aTop;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPaper;
      uniform vec3 uShade;
      varying vec3 vWorld;
      varying float vTop;
      ${FOG_GLSL}
      void main() {
        // The torn fibres catch the light along the top.
        vec3 c = mix(uShade, uPaper * 1.03, smoothstep(0.55, 0.95, vTop));
        gl_FragColor = vec4(applyFade(c, vWorld), 1.0);
      }
    `,
  });
}

export function createDesk(P) {
  const group = new THREE.Group();
  const deskMat = deskMaterial(P);
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), deskMat);
  desk.rotation.x = -Math.PI / 2;
  desk.position.y = -5;
  desk.renderOrder = -1;
  group.add(desk);

  const padTopMat = padTopMaterial(P);
  const padSideMat = padSideMaterial(P);
  const sheetMat = sheetEdgeMaterial(P);
  const ringMat = sketchMaterial({ color: '#57524b', shade: P.graphite, paper: P.paper, ink: P.ink, sky: P.sky, edges: false, hatch: 3, fogNear: 200, fogFar: 800 });
  const woodMat = (c, hatch) =>
    sketchMaterial({ color: c, shade: '#8a8f9c', paper: P.paper, ink: P.ink, sky: P.sky, hatch, fogNear: 140, fogFar: 760, edgeWidth: 1.8 });
  const pencilPaint = woodMat(P.ochre, 0.5);
  const pencilWood = woodMat('#e2c49a', 0.7);
  const pencilLead = woodMat(P.ink, 0.7);
  const pencilTin = woodMat('#a9a49a', 0.8);
  const pencilRubber = woodMat(P.eraser, 0.8);
  const eraserMat = woodMat(P.eraser, 0.6);
  const shared = [deskMat, padTopMat, padSideMat, sheetMat, ringMat, pencilPaint, pencilWood, pencilLead, pencilTin, pencilRubber, eraserMat];

  let built = [];

  function clear() {
    for (const m of built) {
      group.remove(m);
      m.traverse((c) => c.geometry && c.geometry.dispose());
    }
    built = [];
  }

  function add(obj) {
    group.add(obj);
    built.push(obj);
    return obj;
  }

  function build(w) {
    clear();
    const S = w.page.d;
    const { minX, maxX, minZ, maxZ } = w.bounds;
    const { inset, amp } = tearFor(w);
    const thick = Math.max(3, S * 0.03);
    const out = Math.max(4, S * 0.035);
    const deskY = PAD_TOP - thick;
    const pad = { minX: minX - out, maxX: maxX + out, minZ: minZ - out, maxZ: maxZ + out * 1.6 };

    desk.position.y = deskY;
    deskMat.uniforms.uPad.value.set(pad.minX, pad.maxX, pad.minZ, pad.maxZ);
    deskMat.uniforms.uThick.value = thick;
    padTopMat.uniforms.uBounds.value.set(minX, maxX, minZ, maxZ);
    padTopMat.uniforms.uTear.value.set(inset, amp);
    padSideMat.uniforms.uBottom.value = deskY;

    // Top of the sketchbook.
    const top = new THREE.Mesh(new THREE.PlaneGeometry(pad.maxX - pad.minX, pad.maxZ - pad.minZ), padTopMat);
    top.rotation.x = -Math.PI / 2;
    top.position.set((pad.minX + pad.maxX) / 2, PAD_TOP, (pad.minZ + pad.maxZ) / 2);
    add(top);

    // Its four sides.
    const sides = [];
    const corners = [
      [pad.minX, pad.maxZ],
      [pad.maxX, pad.maxZ],
      [pad.maxX, pad.minZ],
      [pad.minX, pad.minZ],
    ];
    for (let k = 0; k < 4; k++) {
      const [x0, z0] = corners[k];
      const [x1, z1] = corners[(k + 1) % 4];
      sides.push(x0, PAD_TOP, z0, x1, PAD_TOP, z1, x1, deskY, z1, x0, PAD_TOP, z0, x1, deskY, z1, x0, deskY, z0);
    }
    const sideGeo = new THREE.BufferGeometry();
    sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(sides, 3));
    const sideMesh = new THREE.Mesh(sideGeo, padSideMat);
    sideMesh.frustumCulled = false;
    add(sideMesh);

    // The torn sheet's edge.
    const outline = tornOutline(w);
    const pos = [];
    const flag = [];
    const height = [];
    const index = [];
    outline.forEach((p, i) => {
      pos.push(p.x, 0, p.z, p.x, 0, p.z);
      flag.push(1, 0);
      height.push(p.y, p.y);
      const a = i * 2;
      const b = ((i + 1) % outline.length) * 2;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    });
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    edgeGeo.setAttribute('aTop', new THREE.Float32BufferAttribute(flag, 1));
    edgeGeo.setAttribute('aHeight', new THREE.Float32BufferAttribute(height, 1));
    edgeGeo.setIndex(index);
    const edge = new THREE.Mesh(edgeGeo, sheetMat);
    edge.frustumCulled = false;
    add(edge);

    // Spiral binding along the far edge.
    const rr = thick * 0.62;
    const ringGeo = new THREE.TorusGeometry(rr, Math.max(0.18, thick * 0.07), 6, 18);
    ringGeo.rotateY(Math.PI / 2);
    const gap = Math.max(2.4, S * 0.028);
    const count = Math.floor((pad.maxX - pad.minX - gap * 2) / gap);
    const rings = new THREE.InstancedMesh(ringGeo, ringMat, Math.max(1, count));
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      dummy.position.set(pad.minX + gap * 1.5 + i * gap, PAD_TOP - thick * 0.42, pad.maxZ - rr * 0.45);
      dummy.rotation.set(0.25, 0, 0);
      dummy.updateMatrix();
      rings.setMatrixAt(i, dummy.matrix);
    }
    rings.frustumCulled = false;
    add(rings);

    // A pencil lying beside the sketchbook.
    const r = Math.max(1.2, S * 0.021);
    const len = S * 0.68;
    const pencil = new THREE.Group();
    const body = addInkEdges(new THREE.CylinderGeometry(r, r, len, 6, 1), 20);
    const bodyMesh = new THREE.Mesh(body, pencilPaint);
    pencil.add(bodyMesh);
    const coneLen = r * 3.2;
    const cone = addInkEdges(new THREE.CylinderGeometry(r * 0.32, r, coneLen * 0.72, 6, 1), 20);
    const coneMesh = new THREE.Mesh(cone, pencilWood);
    coneMesh.position.y = len / 2 + coneLen * 0.36;
    pencil.add(coneMesh);
    const lead = addInkEdges(new THREE.CylinderGeometry(0, r * 0.32, coneLen * 0.28, 6, 1), 20);
    const leadMesh = new THREE.Mesh(lead, pencilLead);
    leadMesh.position.y = len / 2 + coneLen * 0.72 + coneLen * 0.14;
    pencil.add(leadMesh);
    const tin = addInkEdges(new THREE.CylinderGeometry(r * 1.04, r * 1.04, r * 1.8, 12, 1), 35);
    const tinMesh = new THREE.Mesh(tin, pencilTin);
    tinMesh.position.y = -len / 2 - r * 0.9;
    pencil.add(tinMesh);
    const rub = addInkEdges(new THREE.CylinderGeometry(r * 0.98, r * 0.98, r * 1.5, 12, 1), 35);
    const rubMesh = new THREE.Mesh(rub, pencilRubber);
    rubMesh.position.y = -len / 2 - r * 1.8 - r * 0.75;
    pencil.add(rubMesh);
    // Lie it down along the desk, pointing roughly at the page.
    pencil.rotation.set(Math.PI / 2, 0, 0.0);
    const holder = new THREE.Group();
    holder.add(pencil);
    holder.position.set(pad.maxX + S * 0.1 + r, deskY + r * 0.87, (minZ + maxZ) / 2 + S * 0.08);
    holder.rotation.y = Math.PI + 0.16;
    add(holder);

    // An eraser, worn on one corner.
    const eraserGeo = addInkEdges(new THREE.BoxGeometry(S * 0.13, S * 0.045, S * 0.07), 20);
    const eraser = new THREE.Mesh(eraserGeo, eraserMat);
    eraser.position.set(pad.minX - S * 0.13, deskY + S * 0.0225, minZ + S * 0.15);
    eraser.rotation.y = 0.5;
    add(eraser);
  }

  return {
    group,
    build,
    setRise(v) {
      sheetMat.uniforms.uRise.value = v;
    },
    dispose() {
      clear();
      for (const m of shared) m.dispose();
    },
  };
}
