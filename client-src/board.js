// Le plateau 3D de Wordhold, piloté par l'état du jeu : l'île d'hexagones KayKit en toon, les
// territoires (plaques de couleur), les cases attaquables (anneaux dorés), les bâtiments, les
// étiquettes (syllabe, soldats, siège) et les animations des coups (orbes, flèches, gerbes).
// Les tuiles, plaques et anneaux sont instanciés : une grande île reste légère pour un téléphone.
import {
  THREE, gsap, toon, outline, instancedOutline, model, meshesOf, burst, trail, sfx, shake, hitStop, floatText, toScreen, lights, camera, registerScene,
} from "./core.js";
import { t } from "./i18n.js";

const SQ3 = Math.sqrt(3);
const SIZE = 1.1547; // rayon d'un hexagone KayKit
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const key = (q, r) => `${q},${r}`;
const parse = (k) => k.split(",").map(Number);
const world = (q, r) => new THREE.Vector3(SQ3 * SIZE * (q + r / 2), 0, 1.5 * SIZE * r);
const hash = (q, r) => ((((q * 73856093) ^ (r * 19349663)) >>> 0) % 1000) / 1000;
export const TEAM_COLORS = ["#FF5A4A", "#4C8DFF", "#5BC45F", "#FFC531"];
const TEAM_MODEL = ["red", "blue", "green", "yellow"];
const SIEGE_NEED = 3;

const plateGeo = (() => {
  const s = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    const x = Math.cos(a) * 0.98;
    const y = Math.sin(a) * 0.98;
    i ? s.lineTo(x, y) : s.moveTo(x, y);
  }
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.05, bevelSegments: 1 }).rotateX(-Math.PI / 2);
})();
const ringGeo = new THREE.RingGeometry(0.86, 1.06, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2);
const orbGeo = new THREE.SphereGeometry(0.2, 14, 10);
const arrowGeo = new THREE.ConeGeometry(0.09, 0.5, 6).rotateX(Math.PI / 2);
const coinGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.12, 28).rotateX(Math.PI / 2);

/** Hauteur où poser l'étiquette d'une case, selon ce qui est construit dessus. */
const labelHeight = (c, ruins) => (c.k === "B" ? 2.3 : c.k === "O" ? 2.1 : c.b ? 1.55 : ruins ? 1.1 : c.k === "g" ? 1.5 : 0.62);

export function createBoard(layer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#8FD6F0");
  scene.fog = new THREE.Fog("#8FD6F0", 50, 110);
  registerScene(scene);
  const sun = lights(scene, { ground: "#5a7a5a", span: 16 });
  const sea = new THREE.Mesh(new THREE.CircleGeometry(160, 48).rotateX(-Math.PI / 2), toon("#3FA9D6"));
  sea.position.y = -0.55;
  sea.receiveShadow = true;
  const shallow = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), toon("#7CCFE6"));
  shallow.position.y = -0.5;
  shallow.receiveShadow = true;
  scene.add(sea, shallow);
  const clouds = [];
  for (let i = 0; i < 7; i++) {
    const c = model(i % 2 ? "cloud_big" : "cloud_small");
    c.userData.speed = 0.25 + (i % 3) * 0.1;
    scene.add(c);
    clouds.push(c);
  }

  let B = null; // le plateau construit pour la partie en cours
  let last = null; // dernier état reçu
  let ctx = { team: -1, lang: "en-US", me: null };
  const held = new Map(); // case → fin de l'animation de prise (son nouvel aspect attend l'impact)
  const cam = { yaw: 0, zoom: 1, pan: new THREE.Vector3(), spin: 0, dirty: true, last: "" };
  const tmp = new THREE.Object3D();
  const col = new THREE.Color();

  function dispose() {
    if (!B) return;
    scene.remove(B.group);
    for (const c of B.cells.values()) c.label?.remove();
    B = null;
  }

  function build(s) {
    dispose();
    const keys = Object.keys(s.cells);
    const n = keys.length;
    const group = new THREE.Group();
    scene.add(group);
    const R = s.R;
    const rad = SQ3 * SIZE * (R + 0.6);
    shallow.scale.setScalar(rad + 3.2);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -(rad + 2);
    sun.shadow.camera.right = sun.shadow.camera.top = rad + 2;
    sun.shadow.camera.updateProjectionMatrix();
    clouds.forEach((c, i) => c.position.set(-rad - 6 + i * ((2 * rad + 12) / 7), 6 + (i % 3), -rad - 4 - (i % 2) * 3));
    // Tuiles d'herbe (instanciées, avec leur contour)
    const tiles = meshesOf("hex_grass").map((m) => {
      const mat = toon("#ffffff", { map: m.map });
      // L'herbe KayKit tire sur le jaune : on la rapproche du vert franc de la maquette
      mat.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace(
          "#include <map_fragment>",
          "#include <map_fragment>\n float gl = dot(diffuseColor.rgb, vec3(.3,.59,.11)); float grass = smoothstep(.05, .25, diffuseColor.g - diffuseColor.b); diffuseColor.rgb = mix(diffuseColor.rgb, gl * vec3(.62, 1.3, .5), grass * .75);",
        );
      };
      const im = new THREE.InstancedMesh(m.geometry, mat, n);
      im.receiveShadow = im.castShadow = true;
      im.userData.local = m.matrix;
      group.add(im, instancedOutline(im, 2.2));
      return im;
    });
    const plates = new THREE.InstancedMesh(plateGeo, toon("#ffffff"), n);
    plates.receiveShadow = true;
    const rings = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color: "#FFD45A", transparent: true, depthWrite: false }), n);
    rings.frustumCulled = plates.frustumCulled = false;
    group.add(plates, instancedOutline(plates, 1.6), rings);
    const cells = new Map();
    keys.forEach((k, i) => {
      const [q, r] = parse(k);
      const pos = world(q, r);
      const h = hash(q, r);
      // Tuile : légèrement surélevée, herbe plus fraîche que l'original avec de petites variations
      tmp.position.copy(pos);
      tmp.rotation.set(0, 0, 0);
      tmp.scale.set(1, 1.3, 1);
      tmp.updateMatrix();
      for (const im of tiles) {
        const m = new THREE.Matrix4().multiplyMatrices(tmp.matrix, im.userData.local);
        im.setMatrixAt(i, m);
        im.setColorAt(i, col.set("#ffffff").offsetHSL((h - 0.5) * 0.02, 0, (h - 0.5) * 0.04));
      }
      const deco = new THREE.Group();
      deco.position.copy(pos).setY(0.1);
      group.add(deco);
      const label = document.createElement("div");
      label.className = "cell";
      label.innerHTML = "<b></b><i></i><u></u><s></s>";
      layer.appendChild(label);
      cells.set(k, { k, q, r, i, pos, h, deco, label, decoSig: "", labSig: "", plate: 0, plateColor: "", ring: 0, top: 0.62 });
    });
    for (const im of tiles) {
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.needsUpdate = true;
    }
    const bases = new Set(Object.entries(s.cells).filter(([, c]) => c.k === "B").map(([k]) => k));
    B = { sig: `${R}|${n}`, R, rad, group, tiles, plates, rings, cells, bases };
    cam.dirty = true;
  }

  // ---- Mise à jour depuis l'état ----
  function reachable(s, team) {
    const out = new Set();
    if (team < 0) return out;
    for (const [k, c] of Object.entries(s.cells)) {
      if (c.o !== team) continue;
      const [q, r] = parse(k);
      for (const [dq, dr] of DIRS) {
        const nk = key(q + dq, r + dr);
        const nb = s.cells[nk];
        if (nb && nb.o !== team) out.add(nk);
      }
    }
    return out;
  }
  /** Pour un château : combien de ses voisines chaque équipe tient. */
  function siegeOf(s, k) {
    const [q, r] = parse(k);
    const owner = s.cells[k]?.o;
    const n = {};
    for (const [dq, dr] of DIRS) {
      const c = s.cells[key(q + dq, r + dr)];
      if (c && c.o >= 0 && c.o !== owner) n[c.o] = (n[c.o] ?? 0) + 1;
    }
    return n;
  }
  const sylOf = (c) => c.s?.[ctx.lang] ?? Object.values(c.s ?? {})[0] ?? "";

  function setPlate(cell, owner, scale = 1) {
    tmp.position.copy(cell.pos).setY(0.11);
    tmp.rotation.set(0, 0, 0);
    tmp.scale.setScalar(owner >= 0 ? Math.max(0.001, scale) : 0.001);
    tmp.updateMatrix();
    B.plates.setMatrixAt(cell.i, tmp.matrix);
    if (owner >= 0) B.plates.setColorAt(cell.i, col.set(TEAM_COLORS[owner] ?? "#ffffff"));
    B.plates.instanceMatrix.needsUpdate = true;
    if (B.plates.instanceColor) B.plates.instanceColor.needsUpdate = true;
  }

  function decorate(cell, c) {
    const ruins = B.bases.has(cell.k) && c.k !== "B";
    const sig = `${c.k}|${c.b}|${c.lv}|${c.o}|${ruins}`;
    if (sig === cell.decoSig) return false;
    const first = !cell.decoSig;
    cell.decoSig = sig;
    cell.deco.clear();
    const rot = Math.floor(cell.h * 6) * (Math.PI / 3);
    const color = TEAM_MODEL[c.o] ?? "red";
    const add = (name, opts = {}, s = 1, x = 0, z = 0, r = rot) => {
      const m = model(name, opts);
      m.scale.setScalar(s);
      m.position.set(x, 0, z);
      m.rotation.y = r;
      cell.deco.add(m);
      return m;
    };
    if (c.k === "B") add(`castle_${color}`, {}, 1.05);
    else if (ruins) (add("ruins", {}, 1), c.o >= 0 && add(`flag_${color}`, {}, 1, 0.45, -0.3));
    else if (c.k === "O") add("outpost", { gray: true }, 1);
    else if (c.b) {
      const s = 0.82 + 0.06 * c.lv;
      if (c.b === "tour") add(`tower_${color}`, {}, s);
      else if (c.b === "caserne") add(`barracks_${color}`, {}, s);
      else if (c.b === "mine") add(`mine_${color}`, {}, s);
      else (add("wall", {}, 0.62, 0, -0.42, 0), add("wall", {}, 0.62, 0.36, 0.21, Math.PI / 3), add("wall", {}, 0.62, -0.36, 0.21, -Math.PI / 3), add(`home_${color}`, {}, 0.6));
    } else if (c.k === "g") {
      const coin = new THREE.Mesh(coinGeo, toon("#FFC531", { emissive: "#6a4a00" }));
      coin.position.y = 0.9;
      coin.castShadow = true;
      outline(coin, 2);
      coin.userData.spin = true;
      cell.deco.add(coin);
      add("crate", {}, 0.7, 0.45, 0.35);
    } else if (c.o < 0) {
      // Cases libres : des arbres et des rochers, toujours les mêmes pour une case
      if (cell.h < 0.26) add(cell.h < 0.1 ? "trees_B_large" : cell.h < 0.18 ? "trees_A_medium" : "trees_A_small", {}, 0.9);
      else if (cell.h > 0.9) (add("rock_A", {}, 1.1, -0.3, 0.2), add("rock_C", {}, 0.9, 0.35, -0.2));
    } else if (cell.h < 0.22) add(`home_${color}`, {}, 0.72);
    else if (cell.h > 0.86) add(`flag_${color}`, {}, 1, 0.42, -0.3);
    return !first;
  }

  function label(cell, c, s, reach) {
    const syl = sylOf(c);
    let siege = "";
    if (c.k === "B") {
      const n = siegeOf(s, cell.k);
      if (c.o === ctx.team) {
        const worst = Math.max(0, ...Object.values(n));
        siege = worst >= SIEGE_NEED ? "mine" : "";
      } else if (ctx.team >= 0) siege = `${n[ctx.team] ?? 0}`;
    }
    const sig = `${syl}|${c.tr}|${reach}|${c.o}|${c.k}|${c.b}|${c.lv}|${siege}|${ctx.team}`;
    if (sig === cell.labSig) return;
    cell.labSig = sig;
    const el = cell.label;
    el.querySelector("b").textContent = syl;
    el.querySelector("i").textContent = c.tr;
    el.querySelector("u").textContent = c.lv ? "★".repeat(c.lv) : "";
    const badge = el.querySelector("s");
    if (c.k === "B" && siege === "mine") badge.textContent = t("siege.mine");
    else if (c.k === "B" && siege !== "") badge.textContent = Number(siege) >= SIEGE_NEED ? t("siege.open") : t("siege.lock", { n: siege, need: SIEGE_NEED });
    else badge.textContent = "";
    el.dataset.team = c.o >= 0 ? (c.o === ctx.team ? "me" : `t${c.o}`) : c.k === "O" ? "post" : c.k === "g" ? "gold" : "none";
    el.dataset.kind = c.k === "B" ? "castle" : c.k === "O" ? "post" : "";
    el.dataset.siege = c.k === "B" ? (siege === "mine" ? "alarm" : siege !== "" && Number(siege) >= SIEGE_NEED ? "open" : siege !== "" ? "lock" : "") : "";
    el.classList.toggle("reach", reach);
    el.classList.toggle("strong", c.tr >= 10);
  }

  /** L'état a changé : plaques, anneaux, bâtiments, étiquettes. */
  function sync(s, next) {
    last = s;
    ctx = { ...ctx, ...next };
    if (!B || B.sig !== `${s.R}|${Object.keys(s.cells).length}`) {
      build(s);
      aim(s);
    }
    const reach = reachable(s, ctx.team);
    const now = performance.now();
    let ringsChanged = false;
    for (const cell of B.cells.values()) {
      const c = s.cells[cell.k];
      if (!c) continue;
      if ((held.get(cell.k) ?? 0) > now) continue;
      const owner = c.o;
      const pc = owner >= 0 ? TEAM_COLORS[owner] : "";
      if (pc !== cell.plateColor) {
        cell.plateColor = pc;
        setPlate(cell, owner);
      }
      decorate(cell, c);
      const r = reach.has(cell.k) ? 1 : 0;
      if (r !== cell.ring) {
        cell.ring = r;
        ringsChanged = true;
      }
      label(cell, c, s, !!r);
      cell.top = labelHeight(c, B.bases.has(cell.k) && c.k !== "B");
    }
    if (ringsChanged) cam.dirty = true;
  }

  /** La caméra regarde l'île avec mon château en bas à gauche. */
  function aim(s) {
    const mine = Object.entries(s.cells).find(([, c]) => c.k === "B" && c.o === ctx.team);
    if (!mine) {
      cam.yaw = 0;
      return;
    }
    const p = world(...parse(mine[0]));
    const portrait = innerWidth / innerHeight < 1.1;
    cam.yaw = portrait ? Math.atan2(p.x, p.z) : Math.atan2(p.z, -p.x) + 0.35;
    cam.pan.set(0, 0, 0);
    cam.zoom = 1;
    cam.dirty = true;
  }

  // ---- Commandes de la caméra : glisser, molette, pincer ----
  const pointers = new Map();
  let pinch = 0;
  const canvas = document.getElementById("gl");
  canvas.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    pinch = 0;
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p || !B) return;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomBy(d / pinch);
      pinch = d;
      p.x = e.clientX;
      p.y = e.clientY;
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    const k = (B.rad * 2.2) / innerHeight / cam.zoom;
    const right = new THREE.Vector3(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
    const fwd = new THREE.Vector3(Math.sin(cam.yaw), 0, Math.cos(cam.yaw));
    cam.pan.addScaledVector(right, -dx * k).addScaledVector(fwd, -dy * k * 1.3);
    clampPan();
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false },
  );
  function zoomBy(f) {
    cam.zoom = Math.max(0.75, Math.min(2.6, cam.zoom * f));
    cam.dirty = true;
  }
  function clampPan() {
    if (!B) return;
    const l = cam.pan.length();
    if (l > B.rad) cam.pan.multiplyScalar(B.rad / l);
    cam.dirty = true;
  }
  function recenter() {
    gsap.to(cam.pan, { x: 0, z: 0, duration: 0.6, ease: "power3.out", onUpdate: () => (cam.dirty = true) });
    gsap.to(cam, { zoom: 1, duration: 0.6, ease: "power3.out" });
  }
  /** Le tutoriel montre une case : la caméra s'en approche. */
  function focus(k, zoom = 1.6, lift = 0) {
    const cell = B?.cells.get(k);
    if (!cell) return recenter();
    // lift : la case apparaît plus haut que le centre (pour laisser la place à la carte du tutoriel)
    const d = (B.rad * camFactor()) / zoom;
    const fx = Math.sin(cam.yaw + cam.spin) * d * lift * 0.5;
    const fz = Math.cos(cam.yaw + cam.spin) * d * lift * 0.5;
    gsap.to(cam.pan, { x: cell.pos.x + fx, z: cell.pos.z + fz, duration: 0.9, ease: "power3.inOut", onUpdate: () => (cam.dirty = true) });
    gsap.to(cam, { zoom, duration: 0.9, ease: "power3.inOut" });
  }

  /** Distance de la caméra par rapport à la taille de l'île : plus près sur un petit écran. */
  const camFactor = () => (innerWidth / innerHeight < 1.1 ? 4.3 : innerHeight < 520 ? 2.35 : 3.3);
  function frameCamera(sh) {
    if (!B) return;
    const d = (B.rad * camFactor()) / cam.zoom;
    const yaw = cam.yaw + cam.spin;
    const off = new THREE.Vector3(Math.sin(yaw) * d * 0.62, d * 0.8, Math.cos(yaw) * d * 0.62);
    camera.fov = 34;
    camera.position.copy(cam.pan).add(off);
    camera.position.x += sh.x;
    camera.position.y += sh.y;
    camera.lookAt(cam.pan.x + sh.x * 0.5, 0, cam.pan.z);
    camera.updateProjectionMatrix();
    const sig = `${camera.position.x.toFixed(3)},${camera.position.y.toFixed(3)},${camera.position.z.toFixed(3)},${innerWidth}x${innerHeight}`;
    if (sig !== cam.last) {
      cam.last = sig;
      cam.dirty = true;
    }
  }

  // ---- Animations des coups ----
  const top = (k, y = 0.6) => {
    const cell = B?.cells.get(k);
    return cell ? cell.pos.clone().setY(y) : null;
  };
  /** Une case voisine de k qui appartient à l'équipe t (d'où partent les soldats). */
  function from(k, t) {
    const [q, r] = parse(k);
    for (const [dq, dr] of DIRS) {
      const nk = key(q + dq, r + dr);
      if (last?.cells[nk]?.o === t) return nk;
    }
    return null;
  }
  function fly(a, b, { mine = false, color = "#FFD45A", color2 = "#FF7A3A", height = 2.2, duration = 0.5, done }) {
    const orb = new THREE.Mesh(orbGeo, new THREE.MeshBasicMaterial({ color: mine ? "#FFE9A8" : "#ffffff" }));
    orb.position.copy(a);
    orb.scale.setScalar(mine ? 1 : 0.7);
    scene.add(orb);
    const tr = trail(orb, color, color2, { size: mine ? 0.38 : 0.26, rate: mine ? 90 : 50 });
    const p = { t: 0 };
    gsap.to(p, {
      t: 1,
      duration,
      ease: "power1.in",
      onUpdate: () => {
        orb.position.lerpVectors(a, b, p.t);
        orb.position.y += Math.sin(p.t * Math.PI) * height;
      },
      onComplete: () => {
        tr.stop();
        orb.removeFromParent();
        orb.material.dispose();
        done?.();
      },
    });
  }
  let arrows = 0;
  function arrow(a, b, done) {
    if (arrows > 10) return done?.();
    arrows++;
    const m = new THREE.Mesh(arrowGeo, toon("#E8E2D6"));
    outline(m, 1.5);
    scene.add(m);
    const p = { t: 0 };
    gsap.to(p, {
      t: 1,
      duration: 0.45,
      onUpdate: () => {
        const prev = m.position.clone();
        m.position.lerpVectors(a, b, p.t);
        m.position.y += Math.sin(p.t * Math.PI) * 1.5;
        m.lookAt(prev.lerp(m.position, 2));
      },
      onComplete: () => {
        arrows--;
        m.removeFromParent();
        done?.();
      },
    });
  }
  /** Le nouvel aspect d'une case prise, avec un rebond. */
  function reveal(k, big) {
    held.delete(k);
    const cell = B?.cells.get(k);
    const c = last?.cells[k];
    if (!cell || !c) return;
    cell.plateColor = c.o >= 0 ? TEAM_COLORS[c.o] : "";
    const pop = { s: 0.2 };
    gsap.to(pop, { s: 1, duration: big ? 0.7 : 0.45, ease: "elastic.out(1.1, 0.45)", onUpdate: () => setPlate(cell, c.o, pop.s) });
    if (decorate(cell, c) || big) gsap.fromTo(cell.deco.scale, { x: 0.3, y: 0.3, z: 0.3 }, { x: 1, y: 1, z: 1, duration: 0.6, ease: "elastic.out(1, 0.5)" });
    if (c.o >= 0 && !c.b && c.k === "" && big) {
      const flag = model(`flag_${TEAM_MODEL[c.o]}`);
      flag.position.set(0.35, 4, -0.25);
      cell.deco.add(flag);
      gsap.to(flag.position, { y: 0, duration: 0.55, ease: "bounce.out", delay: 0.1 });
    }
    cell.labSig = "";
    if (last) label(cell, c, last, false);
    gsap.fromTo(cell.label, { scale: big ? 1.8 : 1.4 }, { scale: 1, duration: 0.5, ease: "back.out(3)" });
  }

  /** Un événement du jeu : la scène l'anime. `mine` = c'est moi qui ai joué. */
  function onEvent(name, d) {
    if (!B || !last) return;
    const me = ctx.me;
    if (name === "cap") {
      for (const k of d.c ?? []) {
        const src = from(k, d.t);
        const mine = d.by === me;
        const lost = d.p === ctx.team && d.t !== ctx.team;
        const big = mine || lost || d.f !== undefined;
        const b = top(k, 0.5);
        if (!b) continue;
        held.set(k, performance.now() + 2000);
        const land = () => {
          if (mine) hitStop(90);
          shake(d.f !== undefined ? 1 : mine ? 0.45 : lost ? 0.3 : 0.08);
          burst(scene, b, "#FFD45A", TEAM_COLORS[d.t] ?? "#ffffff", { count: d.f !== undefined ? 140 : big ? 60 : 22, speed: d.f !== undefined ? 11 : 7, size: big ? 0.34 : 0.22 });
          if (d.f !== undefined) sfx.play("fall");
          else if (mine) sfx.play("cap");
          reveal(k, big);
          if (mine) {
            const sp = toScreen(b.clone().setY(1.4));
            floatText(sp.x, sp.y, "+1", "gold");
          }
        };
        const a = src ? top(src, 0.6) : null;
        if (a) fly(a, b, { mine, color: mine ? "#FFD45A" : TEAM_COLORS[d.t], color2: mine ? "#FF7A3A" : "#ffffff", done: land });
        else land();
      }
    } else if (name === "hit") {
      const k = d.c;
      const c = last.cells[k];
      const src = from(k, d.t);
      const mine = d.by === me;
      const b = top(k, c?.k === "B" ? 1.2 : 0.5);
      if (!b) return;
      const land = () => {
        const castle = c?.k === "B";
        if (mine) hitStop(castle ? 110 : 60);
        shake(castle ? (mine ? 0.5 : 0.25) : mine ? 0.2 : 0.05);
        burst(scene, b, castle ? "#FFFFFF" : "#FFD45A", castle ? "#9AA0B5" : "#FF5A4A", { count: castle ? 50 : mine ? 26 : 12, speed: castle ? 7 : 4, size: 0.24 });
        if (mine || castle) sfx.play(d.w ? "wall" : "hit");
        const sp = toScreen(b.clone().setY(c?.k === "B" ? 2.6 : 1.3));
        if (mine || castle || c?.o === ctx.team) floatText(sp.x, sp.y, `−${d.d}`, mine ? "gold" : "red");
        if (d.w && mine) floatText(sp.x, sp.y - 34, "🛡", "wall");
      };
      const a = src ? top(src, 0.6) : null;
      if (a) fly(a, b, { mine, color: mine ? "#FFD45A" : TEAM_COLORS[d.t] ?? "#fff", color2: "#ffffff", duration: 0.42, done: land });
      else land();
    } else if (name === "fort") {
      const b = top(d.c, 0.6);
      if (!b) return;
      const mine = d.by === me;
      burst(scene, b, "#FFFFFF", TEAM_COLORS[d.t] ?? "#FFD45A", { count: mine ? 26 : 10, speed: 2.5, size: 0.18, gravity: 0, up: 4 });
      if (mine) {
        sfx.play("fort");
        const sp = toScreen(b.clone().setY(1.3));
        floatText(sp.x, sp.y, "+", "blue");
      }
    } else if (name === "shot") {
      (d.c ?? []).forEach((k, i) => {
        const f = d.f?.[i];
        const a = f ? top(f, 1.6) : null;
        const b = top(k, 0.45);
        if (!a || !b) return;
        setTimeout(() => {
          arrow(a, b, () => {
            const mineHit = last?.cells[k]?.o === ctx.team || held.has(k);
            burst(scene, b, "#FF5A4A", "#FFFFFF", { count: mineHit ? 16 : 6, speed: 4, size: 0.18 });
            if (mineHit) {
              shake(0.1);
              sfx.play("shot");
              const sp = toScreen(b.clone().setY(1.2));
              floatText(sp.x, sp.y, "−", "red");
            }
          });
        }, i * 60);
      });
    } else if (name === "up") {
      const b = top(d.c, 0.8);
      if (!b) return;
      burst(scene, b, "#FFD45A", "#FFFFFF", { count: 50, speed: 4, size: 0.26, gravity: 3, up: 3 });
      const cell = B.cells.get(d.c);
      if (cell) {
        cell.decoSig = "";
        const c = last.cells[d.c];
        if (c) decorate(cell, c);
        gsap.fromTo(cell.deco.scale, { x: 0.2, y: 0.2, z: 0.2 }, { x: 1, y: 1, z: 1, duration: 0.8, ease: "elastic.out(1, 0.45)" });
      }
      if (d.by === me) sfx.play("up");
    } else if (name === "ev") {
      if (d.k !== "x2") shake(0.6);
    }
  }

  function frame(t, dt) {
    for (const c of clouds) {
      c.position.x += c.userData.speed * dt * 0.3;
      if (B && c.position.x > B.rad + 8) c.position.x = -B.rad - 8;
    }
    if (!B) return;
    // Anneaux dorés : ils pulsent
    const pulse = 1 + Math.sin(t * 5) * 0.03;
    B.rings.material.opacity = 0.55 + Math.sin(t * 5) * 0.35;
    for (const cell of B.cells.values()) {
      tmp.position.copy(cell.pos).setY(0.24);
      tmp.rotation.set(0, 0, 0);
      tmp.scale.setScalar(cell.ring ? pulse : 0.0001);
      tmp.updateMatrix();
      B.rings.setMatrixAt(cell.i, tmp.matrix);
      for (const o of cell.deco.children) if (o.userData.spin) o.rotation.y += dt * 2;
    }
    B.rings.instanceMatrix.needsUpdate = true;
  }

  /** Les étiquettes suivent la caméra (seulement quand elle a bougé). */
  function placeLabels(force = false) {
    if (!B || (!cam.dirty && !force)) return;
    cam.dirty = false;
    const a = toScreen(new THREE.Vector3(0, 0, 0));
    const b = toScreen(new THREE.Vector3(SQ3 * SIZE, 0, 0));
    const spacing = Math.hypot(b.x - a.x, b.y - a.y);
    layer.style.setProperty("--k", Math.max(0.5, Math.min(1.3, spacing / 74)).toFixed(3));
    layer.classList.toggle("tiny", spacing < 30);
    const v = new THREE.Vector3();
    for (const cell of B.cells.values()) {
      v.copy(cell.pos).setY(cell.top);
      const sp = toScreen(v);
      const off = sp.z > 1 || sp.x < -60 || sp.y < -60 || sp.x > innerWidth + 60 || sp.y > innerHeight + 60;
      cell.label.style.display = off ? "none" : "";
      if (!off) cell.label.style.transform = `translate(${sp.x.toFixed(1)}px, ${sp.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  /** Position à l'écran d'une case (pour le tutoriel et les messages). */
  function screenOf(k, y) {
    const cell = B?.cells.get(k);
    if (!cell) return null;
    return toScreen(cell.pos.clone().setY(y ?? cell.top));
  }

  return {
    scene,
    sync,
    frame,
    frameCamera,
    placeLabels,
    onEvent,
    focus,
    recenter,
    screenOf,
    aim: (s) => aim(s),
    reset: () => (dispose(), held.clear()),
    set spin(v) {
      cam.spin = v;
      cam.dirty = true;
    },
    get built() {
      return !!B;
    },
  };
}
