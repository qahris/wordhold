// Wordhold : branche le runtime Word Bomb (wb) sur le plateau 3D et l'interface.
import { applyQuality, camera, draw, frozen, gsap, loadModels, quality, resize, sfx, shakeOffset, vfx } from "./core.js";
import { createBoard } from "./board.js";
import { createHud } from "./hud.js";
import { createTuto } from "./tuto.js";
import { setLanguage, t } from "./i18n.js";

const $ = (s) => document.querySelector(s);

/** Les textes fixes de la page (attribut data-t). */
function translatePage() {
  document.querySelectorAll("[data-t]").forEach((el) => (el.textContent = t(el.dataset.t)));
  $("#box").placeholder = t("type");
}

/** Une petite île de démonstration pour l'accueil (elle tourne doucement). */
function showcase() {
  const R = 4;
  const cells = {};
  const SYL = ["ION", "TR", "AN", "OU", "ER", "CH", "ENT", "LE", "IN", "QUE", "ES", "ON", "RE", "AI", "IS", "ME", "NE", "TE", "AR", "EUR"];
  let i = 0;
  for (let q = -R; q <= R; q++)
    for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) {
      const d0 = (Math.abs(q + 3) + Math.abs(r) + Math.abs(q + 3 + r)) / 2;
      const d1 = (Math.abs(q - 3) + Math.abs(r) + Math.abs(q - 3 + r)) / 2;
      const o = d0 <= 2 ? 0 : d1 <= 2 ? 1 : -1;
      cells[`${q},${r}`] = { o, tr: o >= 0 ? 6 : 3, k: "", b: "", lv: 0, w: 0, s: { x: SYL[i++ % SYL.length] } };
    }
  cells["-3,0"].k = "B";
  cells["3,0"].k = "B";
  cells["-3,0"].tr = cells["3,0"].tr = 30;
  cells["0,-2"].k = cells["1,1"].k = "O";
  cells["0,-2"].tr = cells["1,1"].tr = 14;
  cells["0,0"].k = "g";
  cells["-2,1"].b = "tour";
  cells["-2,1"].lv = 2;
  cells["2,-1"].b = "caserne";
  cells["2,-1"].lv = 1;
  return { R, cells, pts: [0, 0], out: [], pl: {}, end: 0, x2: 0, bots: [], lords: {} };
}

async function boot() {
  await wb.ready;
  setLanguage(wb.language || wb.me?.language);
  translatePage();
  sfx.volume(wb.volume ?? 0.6);
  wb.on("volume", (v) => sfx.volume(v));
  // Le son ne peut démarrer qu'après un geste du joueur
  addEventListener("pointerdown", () => sfx.enable(), { once: true });
  addEventListener("keydown", () => sfx.enable(), { once: true });

  // Les modèles : version compressée (meshopt), sinon la copie simple si le WebAssembly est refusé
  try {
    await loadModels(await (await fetch("kaykit.glb")).arrayBuffer());
  } catch (e) {
    console.warn("meshopt indisponible, modèles non compressés", e);
    await loadModels(await (await fetch("kaykit-plain.glb")).arrayBuffer());
  }
  const board = createBoard($("#labels"));
  const hud = createHud(board);
  const tuto = createTuto(board, hud);
  board.scene.add(vfx);
  applyQuality();
  $("#loading").remove();

  // ---- État du jeu → plateau ----
  let match = null;
  let demo = null;
  function render() {
    const st = wb.state;
    const s = st?.conq;
    const live = wb.started && s && ["intro", "play", "over"].includes(st.phase);
    if (live) {
      // Nouvelle partie : on repart d'un plateau neuf
      const id = `${s.R}|${s.end - (s.hold ?? 0)}`;
      if (id !== match) {
        match = id;
        demo = null;
        board.reset();
      }
      board.sync(s, { team: s.pl[wb.me?.sid]?.t ?? -1, lang: wb.language || wb.me?.language, me: wb.me?.sid });
      board.spin = 0;
    } else if (!demo) {
      match = null;
      demo = showcase();
      board.reset();
      board.sync(demo, { team: -1, lang: "x", me: null });
    }
  }
  wb.on("state", (st) => {
    hud.setState(st);
    render();
    tuto.view(wb.view, st?.phase);
  });
  wb.on("start", render);
  wb.on("stop", render);
  wb.on("players", () => hud.setState(wb.state));
  wb.on("view", (v) => {
    hud.setView(v);
    tuto.view(v, wb.state?.phase);
  });
  wb.on("event", (name, data) => {
    if (name === "nope") return hud.nope(data);
    board.onEvent(name, data);
    hud.onEvent(name, data);
    tuto.onEvent(name, data);
  });
  wb.on("verdict", (v) => {
    if (v && v.valid === false) hud.nope({ r: "inv", w: v.typed ?? v.word });
  });

  // ---- Saisie ----
  const box = $("#box");
  let sentAt = 0;
  box.addEventListener("input", () => {
    sfx.play("key");
    hud.paintInput();
    const now = performance.now();
    if (now - sentAt > 120) {
      sentAt = now;
      wb.send("type", box.value.slice(0, 24));
    }
  });
  box.addEventListener("keydown", (e) => {
    // 1, 2, 3 : l'amélioration proposée (les chiffres ne servent jamais dans les mots)
    if (/^[1-3]$/.test(e.key) && hud.pick(Number(e.key) - 1)) return e.preventDefault();
    if (e.key !== "Enter") return;
    e.preventDefault();
    const word = box.value.trim();
    if (!word) return;
    try {
      wb.submit(word.slice(0, 64));
      sfx.play("send");
    } catch {}
    box.value = "";
    hud.paintInput();
    wb.send("type", "");
  });
  $("#bar").addEventListener("submit", (e) => e.preventDefault());
  // Toujours prêt à taper : un clic sur le plateau remet le curseur dans la case
  $("#gl").addEventListener("pointerup", () => !$("#bar").hidden && setTimeout(() => box.focus(), 0));
  // Préparation en solo : adversaires, seigneur, difficulté, puis « c'est parti » (ou Entrée)
  document.querySelectorAll("#vote [data-n]").forEach((b) => (b.onclick = () => (wb.send("foes", Number(b.dataset.n)), sfx.play("click"))));
  document.querySelectorAll("#vote [data-l]").forEach((b) => (b.onclick = () => (wb.send("lord", b.dataset.l), sfx.play("click"))));
  document.querySelectorAll("#vote [data-d]").forEach((b) => (b.onclick = () => (wb.send("diff", b.dataset.d), sfx.play("click"))));
  $("#vote .go").onclick = () => (wb.send("ready", 1), sfx.play("go"));
  addEventListener("keydown", (e) => {
    if (wb.state?.phase === "vote" && e.key === "Enter") (wb.send("ready", 1), sfx.play("go"));
  });
  // Outils : recentrer, qualité, règles
  $("#recenter").onclick = () => board.recenter();
  $("#quality").onclick = () => {
    quality.tier = quality.tier === "haut" ? "bas" : "haut";
    quality.locked = true;
    applyQuality();
    $("#quality").textContent = quality.tier === "haut" ? "HD" : "SD";
  };
  $("#quality").textContent = quality.tier === "haut" ? "HD" : "SD";
  const rules = $("#rules");
  const openRules = () => {
    rules.hidden = false;
    rules.querySelector(".list").innerHTML = [2, 3, 4, 5, 6, 7].map((i) => `<li><b>${t(`tuto.${i}.t`)}</b><span>${t(`tuto.${i}.b`, { c: "" }).replace(" {c}", "")}</span></li>`).join("");
    gsap.from(rules.querySelector(".card"), { scale: 0.85, opacity: 0, duration: 0.3, ease: "back.out(2)" });
  };
  document.querySelectorAll(".help").forEach((b) => (b.onclick = openRules));
  rules.querySelector(".close").onclick = () => (rules.hidden = true);
  rules.querySelector(".again").onclick = () => {
    rules.hidden = true;
    if (wb.state?.phase === "play") tuto.start(false);
  };

  hud.setState(wb.state);
  hud.setView(wb.view);
  render();
  resize();

  // ---- Boucle ----
  let last = performance.now();
  let frames = 0;
  let fpsAt = last;
  let slow = 0;
  const loop = (now) => {
    requestAnimationFrame(loop);
    // Qualité basse : 30 images par seconde suffisent et ménagent la batterie
    if (quality.tier === "bas" && now - last < 30) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (demo) board.spin = (now / 1000) * 0.06;
    if (!frozen()) {
      board.frame(now / 1000, dt);
      vfx.update(dt);
    }
    const sh = shakeOffset();
    board.frameCamera(sh);
    draw(board.scene);
    board.placeLabels(sh.moving);
    hud.tick();
    tuto.frame();
    frames++;
    if (now - fpsAt > 1000) {
      const fps = Math.round((frames * 1000) / (now - fpsAt));
      // Automatique : on baisse la qualité si l'appareil peine
      if (!quality.locked && quality.tier === "haut") {
        slow = fps < 40 ? slow + 1 : 0;
        if (slow >= 3) {
          quality.tier = "bas";
          applyQuality();
          $("#quality").textContent = "SD";
        }
      }
      frames = 0;
      fpsAt = now;
    }
  };
  requestAnimationFrame(loop);
  window.__wordhold = { board, hud, tuto, camera };
}

boot().catch((e) => {
  const l = document.getElementById("loading");
  if (l) l.textContent = `Erreur : ${e.message}`;
  console.error(e);
});
