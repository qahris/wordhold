// Le tutoriel de la première partie, par-dessus le vrai jeu : 7 étapes, la caméra montre chaque
// chose (ton château, une case à prendre, un avant-poste, le château ennemi…) avec un repère qui pulse.
// Seul contre les seigneurs, la partie attend (côté serveur) tant qu'il n'est pas fini ou passé.
// Le panneau Règles le résume et peut le relancer (sans mettre la partie en pause).
import { gsap, sfx } from "./core.js";
import { TEAM_COLORS } from "./board.js";
import { t } from "./i18n.js";

const $ = (s) => document.querySelector(s);
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const parse = (k) => k.split(",").map(Number);
const key = (q, r) => `${q},${r}`;
const hexDist = (a, b) => {
  const [q1, r1] = parse(a);
  const [q2, r2] = parse(b);
  return (Math.abs(q1 - q2) + Math.abs(r1 - r2) + Math.abs(q1 + r1 - q2 - r2)) / 2;
};

export function createTuto(board, hud) {
  const el = $("#tuto");
  const mark = $("#mark");
  let step = 0;
  let running = false;
  let fromServer = false;
  let target = null;
  let waitCap = false;

  /** Ce que montre chaque étape (une case de l'état courant). */
  function targetFor(i, s, team) {
    const cells = Object.entries(s.cells);
    const myCastle = cells.find(([, c]) => c.k === "B" && c.o === team)?.[0];
    const near = (list) => (myCastle ? list.sort((a, b) => hexDist(a, myCastle) - hexDist(b, myCastle))[0] : list[0]) ?? null;
    if (i === 1) return myCastle ?? null;
    if (i === 2 || i === 3) {
      const reach = new Set();
      for (const [k, c] of cells) {
        if (c.o !== team) continue;
        const [q, r] = parse(k);
        for (const [dq, dr] of DIRS) {
          const nk = key(q + dq, r + dr);
          if (s.cells[nk] && s.cells[nk].o < 0 && s.cells[nk].k === "") reach.add(nk);
        }
      }
      return near([...reach]);
    }
    if (i === 4) return near(cells.filter(([, c]) => c.o === team && c.k !== "B").map(([k]) => k));
    if (i === 5) return near(cells.filter(([, c]) => c.k === "O").map(([k]) => k));
    if (i === 6) return near(cells.filter(([, c]) => c.k === "B" && c.o !== team).map(([k]) => k));
    return null;
  }

  function show(i) {
    const s = hud.state?.conq;
    if (!s) return;
    step = i;
    const team = s.pl[wb.me?.sid]?.t ?? 0;
    target = targetFor(i, s, team);
    if (target) board.focus(target, i === 1 || i === 6 ? 1.5 : 1.8, innerHeight < 520 ? 0.12 : 0.3);
    else board.recenter();
    const card = el.querySelector(".card");
    card.querySelector(".step").textContent = t("tuto.step", { i, n: 7 });
    card.querySelector("h3").textContent = t(`tuto.${i}.t`);
    card.querySelector("p").textContent = t(`tuto.${i}.b`, { c: t(`team.${team}`) });
    card.style.setProperty("--c", TEAM_COLORS[team]);
    const next = card.querySelector(".next");
    next.textContent = i === 7 ? t("tuto.go") : t("tuto.next");
    card.querySelector(".skip").textContent = t("tuto.skip");
    card.querySelector(".pause").hidden = !(fromServer && s.bots?.length);
    card.querySelector(".pause").textContent = t("tuto.pause");
    waitCap = i === 2;
    gsap.fromTo(card, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35, ease: "back.out(2)" });
    sfx.play("click");
  }

  function start(server) {
    if (running) return;
    running = true;
    fromServer = server;
    el.hidden = false;
    document.body.classList.add("tuto-on");
    show(1);
  }
  function finish() {
    if (!running) return;
    running = false;
    el.hidden = true;
    mark.hidden = true;
    document.body.classList.remove("tuto-on");
    board.recenter();
    if (fromServer) wb.send("tuto", 1);
    fromServer = false;
    $("#box").focus();
  }
  el.querySelector(".next").onclick = () => (step >= 7 ? finish() : show(step + 1));
  el.querySelector(".skip").onclick = finish;

  return {
    start,
    finish,
    get running() {
      return running;
    },
    /** Le serveur dit si c'est ma première partie. */
    view(v, phase) {
      // Un instant après le début (le temps de l'annonce « À l'attaque ! »)
      if (v?.tuto && phase === "play" && !running && !this.pending) {
        this.pending = true;
        setTimeout(() => {
          this.pending = false;
          if (wb.view?.tuto && wb.state?.phase === "play") start(true);
        }, 1600);
      }
    },
    /** Étape 2 : dès que je prends une case, on passe à la suite. */
    onEvent(name, d) {
      if (running && waitCap && name === "cap" && d.by === wb.me?.sid) setTimeout(() => running && show(3), 900);
    },
    /** Le repère suit la case montrée. */
    frame() {
      if (!running || !target) {
        mark.hidden = true;
        return;
      }
      const p = board.screenOf(target, 0.3);
      if (!p) return;
      mark.hidden = false;
      mark.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
    },
  };
}
