// Hero background for kendrickbuilds.com.au
//
// Two layers in one WebGL scene:
//   1. a domain-warped fBm shader on a screen-filling plane (slow teal aurora)
//   2. a drifting field of soft round points for depth and parallax
//
// Hard rules this file follows:
//   - no WebGL  -> never runs; CSS keeps the page looking finished
//   - reduced motion -> renders exactly one static frame, no loop
//   - tab hidden or hero scrolled away -> loop pauses, no wasted GPU
//   - device pixel ratio capped, particle count scaled to viewport
//   - the scene is decorative: it never carries information the page needs

import * as THREE from 'three';

const VERT_PLANE = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG_PLANE = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform vec2  uRes;
uniform vec2  uPointer;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + 17.1;
    a *= 0.5;
  }
  return v;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0) * 1.7;
  float t = uTime * 0.030;

  // domain warp: two noise fields bending a third
  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - vec2(t, 0.0)));
  float f = fbm(p + 1.55 * q + vec2(0.0, -t * 0.6));

  float band  = smoothstep(0.34, 0.98, f);
  float crest = smoothstep(0.58, 1.06, fbm(p * 1.75 + 2.1 * q));

  vec3 base = vec3(0.051, 0.059, 0.078);   // #0D0F14
  vec3 deep = vec3(0.012, 0.130, 0.132);
  vec3 teal = vec3(0.000, 0.898, 0.800);   // #00E5CC

  vec3 col = base;
  col = mix(col, deep, band * 0.78);
  col += teal * pow(crest, 2.3) * 0.46;

  // a soft pool of light that follows the pointer
  vec2 pp = uPointer * vec2(aspect, 1.0) * 0.5;
  col += teal * 0.085 * exp(-length(p - pp) * 2.7);

  // vignette: keep the headline legible over the bright middle
  float vig = smoothstep(1.40, 0.20, length((vUv - 0.5) * vec2(aspect, 1.0) * 1.45));
  col *= 0.48 + 0.74 * vig;

  // film grain, so flat areas never band on a dark screen
  col += (hash(vUv * uRes + fract(uTime)) - 0.5) * 0.015;

  gl_FragColor = vec4(col, 1.0);
}
`;

const VERT_POINTS = /* glsl */ `
attribute float aSize;
attribute float aSeed;
uniform float uTime;
uniform float uDpr;
varying float vAlpha;
varying float vSeed;

void main() {
  vec3 pos = position;
  float s = aSeed * 6.2831853;
  pos.x += sin(uTime * 0.33 + s) * 0.38;
  pos.y += cos(uTime * 0.27 + s * 1.7) * 0.30;
  pos.z += sin(uTime * 0.21 + s * 2.9) * 0.34;

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  float dist = max(-mv.z, 0.001);
  // Small and crisp. A generous divisor keeps near points from blooming into
  // bokeh blobs, which is what a large divisor/point-size pair always does.
  gl_PointSize = aSize * uDpr * (22.0 / dist);
  vAlpha = 0.14 + 0.68 * smoothstep(16.0, 4.0, dist);
  vSeed = aSeed;
}
`;

const FRAG_POINTS = /* glsl */ `
precision mediump float;
uniform vec3 uColor;
uniform vec3 uColor2;
varying float vAlpha;
varying float vSeed;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.0, d);
  vec3 col = mix(uColor, uColor2, step(0.78, vSeed));
  gl_FragColor = vec4(col, a * vAlpha * 0.72);
}
`;

function makeScene(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 100);
  camera.position.set(0, 0, 7);

  // ---- layer 1: the shader plane, sized to always cover the viewport ----
  const planeUniforms = {
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uPointer: { value: new THREE.Vector2(0, 0) },
  };
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      vertexShader: VERT_PLANE,
      fragmentShader: FRAG_PLANE,
      uniforms: planeUniforms,
      depthWrite: false,
      depthTest: false,
      fog: false,
    })
  );
  plane.position.z = -8;
  plane.renderOrder = -1;
  scene.add(plane);

  // ---- layer 2: drifting points ----
  const group = new THREE.Group();
  scene.add(group);

  let points = null;
  let pointUniforms = null;

  function buildPoints(count) {
    if (points) {
      group.remove(points);
      points.geometry.dispose();
      points.material.dispose();
    }
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3 + 0] = (Math.random() - 0.5) * 15;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 8.4;
      // Keep every point well behind the camera plane. Points that drift close
      // to the lens are the ones that turn into giant soft blobs.
      positions[i * 3 + 2] = -0.5 - Math.random() * 6.5;
      sizes[i] = 0.8 + Math.random() * 1.6;
      seeds[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    pointUniforms = {
      uTime: { value: 0 },
      uDpr: { value: 1 },
      uColor: { value: new THREE.Color('#00E5CC') },
      uColor2: { value: new THREE.Color('#9FF6EC') },
    };
    points = new THREE.Points(
      geo,
      new THREE.ShaderMaterial({
        vertexShader: VERT_POINTS,
        fragmentShader: FRAG_POINTS,
        uniforms: pointUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    group.add(points);
  }

  // ---- sizing ----
  let vw = 0;
  let vh = 0;

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    vw = Math.max(1, Math.floor(rect.width));
    vh = Math.max(1, Math.floor(rect.height));

    // A cheap phone should not push the same number of pixels as a desktop.
    const dpr = Math.min(window.devicePixelRatio || 1, vw < 700 ? 1.6 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(vw, vh, false);

    camera.aspect = vw / vh;
    camera.updateProjectionMatrix();

    // fit the plane to the frustum at its depth so edges never show
    const dist = camera.position.z - plane.position.z;
    const h = 2 * Math.tan((camera.fov * Math.PI) / 360) * dist;
    plane.scale.set(h * camera.aspect, h, 1);

    planeUniforms.uRes.value.set(vw, vh);
    if (pointUniforms) pointUniforms.uDpr.value = dpr;

    const want = vw < 700 ? 420 : vw < 1200 ? 800 : 1200;
    if (!points || points.geometry.attributes.position.count !== want) buildPoints(want);
  }

  // ---- pointer ----
  const target = new THREE.Vector2(0, 0);
  const eased = new THREE.Vector2(0, 0);

  function onPointer(e) {
    const rect = canvas.getBoundingClientRect();
    target.set(
      ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
      -(((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1)
    );
  }

  function frame(time) {
    planeUniforms.uTime.value = time;
    if (pointUniforms) pointUniforms.uTime.value = time;

    eased.lerp(target, 0.045);
    planeUniforms.uPointer.value.copy(eased);
    camera.position.x = eased.x * 0.55;
    camera.position.y = eased.y * 0.35;
    camera.lookAt(0, 0, 0);

    group.rotation.y = time * 0.02;
    group.rotation.x = Math.sin(time * 0.07) * 0.05;

    renderer.render(scene, camera);
  }

  return { resize, frame, onPointer };
}

// Ask the browser whether it can give us a context before three.js tries and
// logs a pile of errors. Users with WebGL blocked should get a silent, clean
// page, not a console full of red.
function webglSupported() {
  try {
    const probe = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (probe.getContext('webgl2') || probe.getContext('webgl')));
  } catch (err) {
    return false;
  }
}

export function startHero() {
  const canvas = document.querySelector('[data-hero-canvas]');
  if (!canvas) return;

  if (!webglSupported()) {
    canvas.style.display = 'none';
    return;
  }

  // Respect the OS setting: one static frame, no animation loop.
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let scene;
  try {
    scene = makeScene(canvas);
  } catch (err) {
    // No WebGL, blocked context, driver trouble: leave the CSS backdrop alone.
    canvas.style.display = 'none';
    return;
  }

  scene.resize();
  // The WebGL layer replaces the flat CSS grid. Only claim that once the scene
  // has actually built, so a failure leaves the CSS backdrop intact.
  document.documentElement.classList.add('webgl');
  window.addEventListener('resize', () => scene.resize(), { passive: true });
  window.addEventListener('pointermove', (e) => scene.onPointer(e), { passive: true });

  if (reduced) {
    scene.frame(0);
    return;
  }

  const hero = canvas.closest('.hero') || canvas;
  let visible = true;
  let running = false;
  let raf = 0;
  const t0 = performance.now();

  const tick = () => {
    scene.frame((performance.now() - t0) / 1000);
    raf = requestAnimationFrame(tick);
  };

  const start = () => {
    if (running || !visible || document.hidden) return;
    running = true;
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    running = false;
    cancelAnimationFrame(raf);
  };

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        visible = entries[0].isIntersecting;
        visible ? start() : stop();
      },
      { threshold: 0.01 }
    ).observe(hero);
  }

  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  start();
}

// The module is deferred, so the canvas exists by the time this runs — but
// guard anyway, because a cached module can execute before the body is parsed.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startHero, { once: true });
} else {
  startHero();
}
