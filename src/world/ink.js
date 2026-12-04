// The pass that turns the rendered scene into a drawing: an ink line wherever
// one surface passes in front of another, and a sheet of paper laid over the
// whole frame. The lines are redrawn a few times a second with a little
// wobble, so they shimmer the way a hand-inked frame does.
//
// Only true silhouettes are drawn. A fold in the ground (the terrain is a
// mesh of small triangles, so it is full of them) bends the depth buffer
// without breaking it, and drawing those turns a hillside into speckle. So
// the test asks two things: the depth must jump by a real distance, and the
// jump must not grow with the sampling width the way a fold does.

import * as THREE from 'three';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform float uNear;
  uniform float uFar;
  uniform float uTime;
  uniform float uInk;
  uniform float uPaper;
  uniform vec3 uInkColor;
  uniform vec3 uPaperColor;
  uniform float uPx;
  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float dist(vec2 uv) {
    float d = texture2D(tDepth, uv).x;
    return (uNear * uFar) / (uFar - d * (uFar - uNear));
  }
  float raw(vec2 uv) {
    return texture2D(tDepth, uv).x;
  }

  // One silhouette test along an axis. 1/z is linear across the screen on a
  // flat surface, so its second difference is zero there, grows with the
  // sampling width at a fold, and stays the same size at a step.
  float stepEdge(vec2 uv, vec2 dir, float zc) {
    float d0 = raw(uv);
    float near = abs(raw(uv - dir) + raw(uv + dir) - 2.0 * d0);
    float wide = abs(raw(uv - dir * 3.0) + raw(uv + dir * 3.0) - 2.0 * d0);
    float fold = wide / (3.0 * near + 1e-6);
    // The raw buffer is close to near/z, so this is the jump in metres.
    float metres = near * zc * zc / uNear;
    float need = max(0.28, 0.018 * zc);
    return (1.0 - smoothstep(0.5, 0.8, fold)) * smoothstep(need, need * 2.2, metres);
  }

  void main() {
    // Positions and steps in CSS pixels, so a retina screen gets the same
    // line weight and grain as any other.
    vec2 px = vUv / uTexel / uPx;
    vec2 texel = uTexel * uPx;
    // Redraw the lines eight times a second with a fresh wobble.
    float frame = floor(uTime * 8.0);
    vec2 wob = vec2(vnoise(px * 0.33 + frame * 7.13), vnoise(px * 0.33 + 31.7 - frame * 3.7)) - 0.5;
    vec2 uv = vUv + wob * texel * 1.5;

    vec3 col = texture2D(tColor, uv).rgb;
    float z = dist(uv);
    float line = max(stepEdge(uv, vec2(texel.x, 0.0), z), stepEdge(uv, vec2(0.0, texel.y), z));
    // Nothing to outline against the empty sky.
    line *= 1.0 - smoothstep(uFar * 0.7, uFar * 0.95, z);
    // Press harder close to the camera, lighter into the distance.
    float press = mix(0.92, 0.3, smoothstep(30.0, 260.0, z));
    // Break the line up a little so it reads as pencil, not as a vector.
    float tooth = 0.72 + 0.28 * vnoise(px * 0.9 + frame * 1.7);
    col = mix(col, uInkColor, line * press * tooth * uInk);

    // The sheet: tooth, a few fibres and a warm cast over everything.
    vec2 sp = px * 0.45;
    float grain = vnoise(sp * 0.9) * 0.5 + vnoise(sp * 2.6) * 0.3 + vnoise(sp * 7.5) * 0.2;
    float fibre = smoothstep(0.78, 0.86, vnoise(vec2(sp.x * 0.18, sp.y * 2.4)));
    vec3 sheet = mix(vec3(1.0), uPaperColor, 0.55) * (0.93 + 0.11 * grain) * (1.0 - 0.05 * fibre);
    col *= mix(vec3(1.0), sheet, uPaper);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createInk(renderer, { ink = '#2a2622', paper = '#f3ead8' } = {}) {
  const target = new THREE.WebGLRenderTarget(4, 4, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  target.depthTexture = new THREE.DepthTexture(4, 4);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: target.texture },
      tDepth: { value: target.depthTexture },
      uTexel: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.3 },
      uFar: { value: 1200 },
      uTime: { value: 0 },
      uInk: { value: 1 },
      uPaper: { value: 1 },
      uInkColor: { value: new THREE.Color(ink) },
      uPaperColor: { value: new THREE.Color(paper) },
      uPx: { value: 1 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);

  return {
    uniforms: material.uniforms,
    setSize(width, height, pixelRatio) {
      const w = Math.max(2, Math.round(width * pixelRatio));
      const h = Math.max(2, Math.round(height * pixelRatio));
      target.setSize(w, h);
      material.uniforms.uTexel.value.set(1 / w, 1 / h);
      material.uniforms.uPx.value = pixelRatio;
    },
    render(world, worldCamera, time) {
      material.uniforms.uNear.value = worldCamera.near;
      material.uniforms.uFar.value = worldCamera.far;
      material.uniforms.uTime.value = time;
      renderer.setRenderTarget(target);
      renderer.render(world, worldCamera);
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
