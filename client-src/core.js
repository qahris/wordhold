// Le socle du rendu « Diorama lisible » : qualité, ombrage toon 3 tons, contours d'encre (aussi pour
// les maillages instanciés), effets d'écran (pmndrs postprocessing), particules (three.quarks),
// sons (ZzFX) et sensations d'impact (gsap).
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, VignetteEffect } from "postprocessing";
import {
  BatchedRenderer, ParticleSystem, ConstantValue, IntervalValue, ColorRange, SphereEmitter, PointEmitter,
  SizeOverLife, ColorOverLife, PiecewiseBezier, Bezier, Gradient, ApplyForce, RenderMode, Vector3 as QV3, Vector4 as QV4,
} from "three.quarks";
import { zzfx, ZZFX } from "zzfx";
import gsap from "gsap";

export { THREE, gsap };
export const INK = "#1E1A2E";

// ---- Qualité ----
// bas : pas d'ombres ni d'effets d'écran, résolution réduite, 30 i/s. haut : ombres, halo, anticrénelage.
const lowGuess = (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 4) <= 4 || /Android|iPhone|iPad/i.test(navigator.userAgent);
export const quality = { tier: lowGuess ? "bas" : "haut", locked: false };

export const canvas = document.getElementById("gl");
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
export const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 260);

let composer = null;
let renderPass = null;
let effectPass = null;
function buildComposer() {
  composer?.dispose();
  composer = new EffectComposer(renderer, { multisampling: Math.min(4, renderer.capabilities.maxSamples) });
  renderPass = new RenderPass(new THREE.Scene(), camera);
  const bloom = new BloomEffect({ luminanceThreshold: 0.82, luminanceSmoothing: 0.12, intensity: 1.1, mipmapBlur: true, radius: 0.6 });
  effectPass = new EffectPass(camera, bloom, new VignetteEffect({ darkness: 0.38, offset: 0.32 }), new SMAAEffect());
  composer.addPass(renderPass);
  composer.addPass(effectPass);
}

const scenes = new Set();
export const registerScene = (s) => scenes.add(s);
export function applyQuality() {
  const high = quality.tier === "haut";
  renderer.shadowMap.enabled = high;
  renderer.setPixelRatio(high ? Math.min(2, devicePixelRatio) : Math.min(1, devicePixelRatio) * 0.8);
  if (high && !composer) buildComposer();
  resize();
  // Les matériaux doivent être recompilés quand les ombres changent
  for (const s of scenes) s.traverse((o) => o.material && (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => (m.needsUpdate = true)));
}

export function resize() {
  const w = canvas.clientWidth || innerWidth;
  const h = canvas.clientHeight || innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  composer?.setSize(w, h);
  const res = new THREE.Vector2(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
  for (const m of outlineMats) m.uniforms.res.value.copy(res);
}
addEventListener("resize", resize);

export function draw(scene) {
  if (quality.tier === "haut" && composer) {
    renderPass.mainScene = scene;
    renderPass.mainCamera = camera;
    effectPass.mainCamera = camera;
    composer.render();
  } else renderer.render(scene, camera);
}

// ---- Ombrage toon : 3 bandes nettes ----
const gradient = new THREE.DataTexture(new Uint8Array([96, 168, 255]), 3, 1, THREE.RedFormat);
gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
gradient.needsUpdate = true;
export function toon(color, opts = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: gradient, ...opts });
}

// ---- Contour d'encre : coque inversée d'épaisseur constante à l'écran (instanciée ou non) ----
const outlineMats = [];
export function outlineMaterial(width = 2.2) {
  const m = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(INK) }, width: { value: width }, res: { value: new THREE.Vector2(1280, 720) } },
    side: THREE.BackSide,
    vertexShader: `
      uniform float width; uniform vec2 res;
      void main() {
        vec4 lp = vec4(position, 1.0);
        vec3 ln = normal;
        #ifdef USE_INSTANCING
          lp = instanceMatrix * lp;
          ln = mat3(instanceMatrix) * ln;
        #endif
        vec4 clip = projectionMatrix * modelViewMatrix * lp;
        vec3 n = normalize(normalMatrix * ln);
        vec2 dir = normalize((projectionMatrix * vec4(n, 0.0)).xy + 1e-6);
        clip.xy += dir * width * 2.0 / res * clip.w;
        gl_Position = clip;
      }`,
    fragmentShader: `uniform vec3 color; void main() { gl_FragColor = vec4(color, 1.0); }`,
  });
  outlineMats.push(m);
  return m;
}
const outlineMat = outlineMaterial(2.2);
const outlineByWidth = new Map([[2.2, outlineMat]]);
const hullCache = new Map();
export function hullGeometry(geo) {
  if (hullCache.has(geo.uuid)) return hullCache.get(geo.uuid);
  // Normales lissées (sinon la coque se fend aux arêtes vives des modèles low-poly)
  let g = new THREE.BufferGeometry();
  const p = geo.attributes.position;
  const pos = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) pos.set([p.getX(i), p.getY(i), p.getZ(i)], i * 3);
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  if (geo.index) g.setIndex(Array.from(geo.index.array));
  g = mergeVertices(g, 1e-3);
  g.computeVertexNormals();
  hullCache.set(geo.uuid, g);
  return g;
}
const outlineFor = (width) => {
  if (!outlineByWidth.has(width)) outlineByWidth.set(width, outlineMaterial(width));
  return outlineByWidth.get(width);
};
/** Ajoute un contour à chaque maillage d'un objet. */
export function outline(obj, width = 2.2) {
  const meshes = [];
  obj.traverse((o) => o.isMesh && !o.userData.hull && meshes.push(o));
  for (const m of meshes) {
    const h = new THREE.Mesh(hullGeometry(m.geometry), outlineFor(width));
    h.userData.hull = true;
    h.raycast = () => {};
    m.add(h);
  }
  return obj;
}
/** Un contour instancié qui suit un InstancedMesh (mêmes matrices). */
export function instancedOutline(mesh, width = 2.2) {
  const h = new THREE.InstancedMesh(hullGeometry(mesh.geometry), outlineFor(width), mesh.count);
  h.instanceMatrix = mesh.instanceMatrix;
  h.userData.hull = true;
  h.frustumCulled = false;
  return h;
}

// ---- Modèles KayKit (meshopt), convertis en toon ----
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export const models = new Map();
export async function loadModels(buffer) {
  const gltf = await loader.parseAsync(buffer, "");
  for (const n of gltf.scene.children) models.set(n.name, n);
}
const toonCache = new Map();
/** Une copie toon d'un modèle KayKit (option : désaturé pour les avant-postes neutres). */
export function model(name, { gray = false, tint = null } = {}) {
  const src = models.get(name);
  if (!src) return new THREE.Group();
  const o = src.clone(true);
  o.traverse((m) => {
    if (!m.isMesh) return;
    const old = m.material;
    const ck = `${old.uuid}|${gray}|${tint}`;
    if (!toonCache.has(ck)) {
      const mat = toon(tint ?? "#ffffff", { map: old.map });
      if (gray)
        mat.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace(
            "#include <map_fragment>",
            "#include <map_fragment>\n float l = dot(diffuseColor.rgb, vec3(.3,.59,.11)); diffuseColor.rgb = mix(vec3(l), vec3(1.), .35) * vec3(1.05,1.02,.97);",
          );
        };
      toonCache.set(ck, mat);
    }
    m.material = toonCache.get(ck);
    m.castShadow = true;
    m.receiveShadow = true;
  });
  return outline(o);
}
/** Les maillages d'un modèle avec leur matrice locale (pour les instancier). */
export function meshesOf(name) {
  const src = models.get(name);
  if (!src) return [];
  src.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const out = [];
  src.traverse((m) => m.isMesh && out.push({ geometry: m.geometry, map: m.material.map, matrix: new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld) }));
  return out;
}

// ---- Particules (three.quarks) ----
export const vfx = new BatchedRenderer();
const dot = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.45, "rgba(255,255,255,.9)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const v4 = (hex, a = 1) => {
  const c = new THREE.Color(hex);
  return new QV4(c.r, c.g, c.b, a);
};
const fade = () => new Gradient([[new QV3(1, 1, 1), 0], [new QV3(1, 1, 1), 1]], [[1, 0], [1, 0.6], [0, 1]]);
const dotMat = new THREE.MeshBasicMaterial({ map: dot, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
function system(p) {
  const ps = new ParticleSystem({ material: dotMat, renderMode: RenderMode.BillBoard, worldSpace: true, ...p });
  ps.addBehavior(new SizeOverLife(new PiecewiseBezier([[new Bezier(1, 0.9, 0.5, 0), 0]])));
  ps.addBehavior(new ColorOverLife(fade()));
  return ps;
}
let live = 0;
/** Une gerbe d'étincelles (au plus count particules, plus douce en qualité basse). */
export function burst(scene, pos, colorA, colorB = colorA, { count = 40, speed = 6, size = 0.2, life = 0.7, gravity = 6, up = 0 } = {}) {
  // Trop de gerbes en même temps : on saute les petites
  if (live > 24 && count < 30) return null;
  const n = quality.tier === "bas" ? Math.ceil(count / 2) : count;
  const ps = system({
    duration: 0.2,
    looping: false,
    autoDestroy: true,
    startLife: new IntervalValue(life * 0.5, life),
    startSpeed: new IntervalValue(speed * 0.4, speed),
    startSize: new IntervalValue(size * 0.5, size),
    startColor: new ColorRange(v4(colorA), v4(colorB)),
    emissionOverTime: new ConstantValue(0),
    emissionBursts: [{ time: 0, count: new ConstantValue(n), cycle: 1, interval: 0.01, probability: 1 }],
    shape: new SphereEmitter({ radius: 0.15 }),
  });
  if (gravity) ps.addBehavior(new ApplyForce(new QV3(0, -1, 0), new ConstantValue(gravity)));
  if (up) ps.addBehavior(new ApplyForce(new QV3(0, 1, 0), new ConstantValue(up)));
  ps.emitter.position.copy(pos);
  scene.add(ps.emitter);
  vfx.addSystem(ps);
  live++;
  setTimeout(() => live--, life * 1000 + 300);
  return ps;
}
/** Une traînée qui suit un objet (boule de feu, troupes). À arrêter avec trail.stop(). */
export function trail(parent, colorA, colorB, { rate = 90, size = 0.3, life = 0.35 } = {}) {
  const ps = system({
    duration: 10,
    looping: true,
    startLife: new IntervalValue(life * 0.6, life),
    startSpeed: new ConstantValue(0.3),
    startSize: new IntervalValue(size * 0.6, size),
    startColor: new ColorRange(v4(colorA), v4(colorB)),
    emissionOverTime: new ConstantValue(quality.tier === "bas" ? rate / 2 : rate),
    shape: new PointEmitter(),
  });
  parent.add(ps.emitter);
  vfx.addSystem(ps);
  return {
    stop() {
      ps.endEmit();
      setTimeout(() => {
        vfx.deleteSystem(ps);
        ps.emitter.removeFromParent();
      }, life * 1000 + 100);
    },
  };
}

// ---- Sons (ZzFX : générés par code, aucun fichier) ----
let audioOn = false;
let volume = 0.6;
const SOUNDS = {
  key: [0.25, 0.05, 1400, , 0.005, 0.01, 1, 2, , , , , , , , , , 0.4],
  click: [0.6, 0.05, 900, , 0.01, 0.03, 1, 1.4, , , , , , , , , , 0.6],
  send: [0.5, 0.05, 600, , 0.01, 0.05, 1, 1.6, 4, , , , , , , , , 0.6],
  cap: [1, 0.05, 520, 0.01, 0.08, 0.22, 1, 1.8, , , 340, 0.06, , , , , , 0.8, 0.03],
  hit: [1.4, 0.1, 160, , 0.02, 0.12, 4, 2.4, -6, , , , , 0.6, , 0.2, , 0.6, 0.02],
  wall: [1.3, 0.05, 90, , 0.02, 0.2, 3, 2.6, -4, , , , , 0.9, , 0.3, , 0.5, 0.03],
  shot: [0.5, 0.05, 700, , 0.02, 0.08, 1, 2, -12, , , , , , , , , 0.6],
  fort: [0.7, 0.05, 700, 0.01, 0.06, 0.18, 1, 1.2, , , 200, 0.05, , , , , , 0.7, 0.02],
  up: [1, 0.05, 440, 0.02, 0.2, 0.4, 1, 1.4, , , 300, 0.08, 0.06, , , , , 0.8, 0.05],
  nope: [0.8, 0.05, 220, , 0.03, 0.12, 2, 1.6, -3, , , , , , , , , 0.6],
  alarm: [1, 0.05, 480, 0.02, 0.1, 0.3, 2, 1, , , -120, 0.1, 0.1, , , , , 0.6, 0.05],
  fall: [1.6, 0.05, 60, 0.05, 0.3, 0.8, 4, 0.8, -2, , , , , 1.5, , 0.6, 0.1, 0.4, 0.2],
  win: [1.2, 0.05, 523, 0.02, 0.3, 0.5, 1, 1.4, , , 260, 0.1, 0.12, , , , , 0.8, 0.1],
  lose: [1, 0.05, 300, 0.02, 0.2, 0.5, 2, 1.6, -4, , -60, 0.12, , , , , , 0.6, 0.1],
  go: [1, 0.05, 660, 0.01, 0.1, 0.3, 1, 1.6, , , 220, 0.06, , , , , , 0.8, 0.04],
};
export const sfx = {
  enable() {
    audioOn = true;
    try {
      ZZFX.audioContext?.resume?.();
    } catch {}
  },
  volume(v) {
    volume = Math.max(0, Math.min(1, Number(v) || 0));
  },
  play(name) {
    if (!audioOn || !volume || !SOUNDS[name]) return;
    try {
      const s = [...SOUNDS[name]];
      s[0] = (s[0] ?? 1) * volume;
      zzfx(...s);
    } catch {}
  },
};

// ---- Sensations d'impact : gel d'image, tremblement, flash ----
let trauma = 0;
export const shake = (t) => (trauma = Math.min(1, trauma + t));
export function shakeOffset() {
  trauma = Math.max(0, trauma - 0.025);
  const k = trauma * trauma; // au carré : les petits coups bougent à peine, les gros secouent fort
  return { x: (Math.random() - 0.5) * k * 0.9, y: (Math.random() - 0.5) * k * 0.6, moving: k > 0.0005 };
}
let frozenUntil = 0;
/** Gel d'image court (60 à 120 ms) : le coup « pèse ». */
export function hitStop(ms) {
  frozenUntil = performance.now() + ms;
  gsap.globalTimeline.timeScale(0.03);
  setTimeout(() => gsap.globalTimeline.timeScale(1), ms);
}
export const frozen = () => performance.now() < frozenUntil;

/** Un chiffre qui saute à l'écran (dégâts, +1 case). */
export function floatText(x, y, txt, cls = "") {
  const layer = document.getElementById("fx");
  if (layer.childElementCount > 16) return;
  const el = document.createElement("div");
  el.className = `float ${cls}`;
  el.textContent = txt;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  layer.appendChild(el);
  gsap.fromTo(el, { xPercent: -50, yPercent: -50, y: 0, scale: 0.4, opacity: 1 }, { xPercent: -50, yPercent: -50, y: -60, scale: 1, duration: 0.9, ease: "back.out(3)" });
  gsap.to(el, { opacity: 0, duration: 0.3, delay: 0.75, onComplete: () => el.remove() });
}

/** Position à l'écran (pixels CSS) d'un point 3D. */
const tmpV = new THREE.Vector3();
export function toScreen(v) {
  tmpV.copy(v).project(camera);
  return { x: (tmpV.x * 0.5 + 0.5) * canvas.clientWidth, y: (-tmpV.y * 0.5 + 0.5) * canvas.clientHeight, z: tmpV.z };
}

/** Lumières de diorama : ciel doux + soleil franc (avec ombres en qualité haute). */
export function lights(scene, { sky = "#ffffff", ground = "#5a7a5a", sun = "#ffffff", power = 1.7, hemi = 0.95, span = 14 } = {}) {
  scene.add(new THREE.HemisphereLight(sky, ground, hemi));
  const s = new THREE.DirectionalLight(sun, power);
  s.position.set(-8, 16, 9);
  s.castShadow = true;
  s.shadow.mapSize.set(2048, 2048);
  s.shadow.camera.left = s.shadow.camera.bottom = -span;
  s.shadow.camera.right = s.shadow.camera.top = span;
  s.shadow.camera.far = 80;
  s.shadow.bias = -0.0005;
  s.shadow.normalBias = 0.02;
  scene.add(s);
  scene.add(s.target);
  return s;
}
