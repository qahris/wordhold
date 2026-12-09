// L'interface autour du plateau : bandeau des royaumes, horloge, fil des actions, saisie avec la
// syllabe surlignée, choix d'amélioration, jauge de la dernière case, annonces, et les écrans
// d'accueil, de vote, d'intro et de fin.
import { gsap, sfx } from "./core.js";
import { TEAM_COLORS } from "./board.js";
import { t } from "./i18n.js";

const $ = (s) => document.querySelector(s);
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const parse = (k) => k.split(",").map(Number);
const key = (q, r) => `${q},${r}`;
const fold = (s) => s.normalize("NFD").replace(/\p{M}+/gu, "").toUpperCase();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const setText = (el, v) => {
  if (el && el.textContent !== String(v)) el.textContent = v;
};
const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const BICON = { tour: "🏹", caserne: "🛡", mine: "⛏", rempart: "🧱" };

export function createHud(board) {
  const box = $("#box");
  const mirror = $("#mirror");
  let st = null;
  let s = null;
  let view = {};
  let lastSay = 0;
  let lastAlarm = 0;
  let wallTip = false;
  let phase = null;

  const me = () => wb.me?.sid;
  const myTeam = () => s?.pl?.[me()]?.t ?? -1;
  const lang = () => wb.language || wb.me?.language || "en-US";
  const teamName = (ti) => t(`team.${ti}`);
  const lordOf = (ti) => s?.lords?.[ti];
  const who = (sid) => (sid === me() ? t("you") : String(sid).startsWith("lord:") ? t(`lord.${lordOf(sid.slice(5)) ?? "brick"}`) : wb.player(sid)?.name ?? "?");
  /** Le texte d'une action : la forme « Tu … » quand c'est moi. */
  const act = (k, by, v) => t(by === me() ? `${k}.me` : k, { who: esc(who(by)), ...v });
  const sylOf = (c) => c?.s?.[lang()] ?? Object.values(c?.s ?? {})[0] ?? "";

  // ---- Fil des actions ----
  function feed(html, cls = "") {
    const f = $("#feed");
    const el = document.createElement("div");
    el.className = cls;
    el.innerHTML = html;
    f.prepend(el);
    gsap.from(el, { x: 40, opacity: 0, duration: 0.35, ease: "back.out(2)" });
    while (f.children.length > 4) f.lastChild.remove();
    setTimeout(() => gsap.to(el, { opacity: 0, duration: 0.6, onComplete: () => el.remove() }), 7000);
  }
  // ---- Annonces au centre ----
  function banner(text, cls = "") {
    const b = $("#banner");
    b.className = `banner show ${cls}`;
    b.textContent = text;
    gsap.fromTo(b, { xPercent: -50, yPercent: -50, scale: 0.6, opacity: 0 }, { xPercent: -50, yPercent: -50, scale: 1, opacity: 1, duration: 0.45, ease: "back.out(2.5)" });
    clearTimeout(banner.timer);
    banner.timer = setTimeout(() => gsap.to(b, { opacity: 0, duration: 0.4 }), 2200);
  }
  function toast(text) {
    const el = $("#toast");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("show"), 2600);
  }
  function nope(d) {
    toast(t(`nope.${d?.r ?? "inv"}`, { w: d?.w ?? "", n: d?.n ?? 0, need: d?.need ?? 3 }));
    sfx.play("nope");
    $("#bar").classList.remove("shake");
    void $("#bar").offsetWidth;
    $("#bar").classList.add("shake");
    if (d?.r === "siege" && d.c) board.focus(d.c, 1.3);
  }

  // ---- Saisie : la syllabe que mon mot touche est surlignée ----
  function targets() {
    const out = [];
    if (!s) return out;
    const team = myTeam();
    const reach = new Set();
    for (const [k, c] of Object.entries(s.cells)) {
      if (c.o !== team) continue;
      const [q, r] = parse(k);
      for (const [dq, dr] of DIRS) {
        const nk = key(q + dq, r + dr);
        if (s.cells[nk] && s.cells[nk].o !== team) reach.add(nk);
      }
    }
    for (const k of reach) out.push({ syl: fold(sylOf(s.cells[k])), kind: "atk", castle: s.cells[k].k === "B" });
    for (const [, c] of Object.entries(s.cells)) if (c.o === team) out.push({ syl: fold(sylOf(c)), kind: "fort" });
    return out.filter((x) => x.syl);
  }
  function paintInput() {
    const raw = box.value.toUpperCase();
    const chars = [...raw];
    const folded = chars.map((c) => fold(c) || c);
    const flat = folded.join("");
    let hit = null;
    for (const x of targets()) {
      const i = flat.indexOf(x.syl);
      if (i < 0) continue;
      if (!hit || (x.kind === "atk" && hit.kind !== "atk") || (x.castle && !hit.castle)) hit = { ...x, i };
    }
    // Les positions de `flat` et des caractères tapés concordent (un caractère reste un caractère)
    let html = "";
    let pos = 0;
    chars.forEach((c, j) => {
      const len = folded[j].length;
      const inHit = hit && pos >= hit.i && pos < hit.i + hit.syl.length;
      html += inHit ? `<em class="${hit.kind}">${esc(c)}</em>` : esc(c);
      pos += len;
    });
    mirror.innerHTML = html || "";
    $("#bar").dataset.hit = hit ? hit.kind : "";
  }

  // ---- Bandeau des royaumes ----
  function teams() {
    const n = s.pts.length;
    const holder = { L: $("#teamsL"), R: $("#teamsR") };
    if ($("#teamsL").childElementCount + $("#teamsR").childElementCount !== n) {
      holder.L.innerHTML = "";
      holder.R.innerHTML = "";
      for (let ti = 0; ti < n; ti++) {
        const el = document.createElement("div");
        el.className = "team";
        el.dataset.t = ti;
        el.style.setProperty("--c", TEAM_COLORS[ti]);
        el.innerHTML = `<div class="crest"></div><div class="txt"><b></b><span class="meta"></span></div><span class="pts"></span>`;
        (ti < Math.ceil(n / 2) ? holder.L : holder.R).appendChild(el);
      }
    }
    const cells = s.pts.map(() => 0);
    const troops = s.pts.map(() => 0);
    let free = 0;
    for (const c of Object.values(s.cells)) {
      if (c.o >= 0) (cells[c.o]++, (troops[c.o] += c.tr));
      else free++;
    }
    const total = Object.keys(s.cells).length;
    document.querySelectorAll(".team").forEach((el) => {
      const ti = Number(el.dataset.t);
      const members = Object.entries(s.pl).filter(([, p]) => p.t === ti).map(([sid]) => who(sid));
      if (lordOf(ti)) members.push(t(`lord.${lordOf(ti)}`));
      setText(el.querySelector("b"), t("kingdom", { c: teamName(ti) }).replace(/^./, (x) => x.toUpperCase()));
      setText(el.querySelector(".meta"), `${members.slice(0, 3).join(", ") || "—"} · ${t("cells", { n: cells[ti] })} · ${t("troops", { n: troops[ti] })}`);
      setText(el.querySelector(".pts"), `${s.pts[ti]} ${t("pts")}`);
      el.classList.toggle("mine", ti === myTeam());
      el.classList.toggle("out", s.out.includes(ti));
    });
    const tug = $("#tug");
    if (tug.childElementCount !== n) tug.innerHTML = s.pts.map((_, ti) => `<i style="background:${TEAM_COLORS[ti]}"></i>`).join("");
    [...tug.children].forEach((el, ti) => (el.style.width = `${(cells[ti] / total) * 100}%`));
    setText($("#free"), t("free", { n: free }));
  }

  // ---- Ma dernière case : la jauge vers l'amélioration ----
  function lastCell() {
    const el = $("#last");
    const k = view.last;
    const c = k && s?.cells[k];
    if (!c || c.o !== myTeam() || c.k === "B") return void (el.hidden = true);
    el.hidden = false;
    const b = c.b ? `${t(`b.${c.b}`)} ${t("up.lv", { v: c.lv })}` : t("last.none");
    setText(el.querySelector("b"), t("last.title", { b }));
    el.querySelectorAll("i").forEach((p, j) => p.classList.toggle("on", j < (c.w ?? 0)));
    setText(el.querySelector("span"), c.lv >= 4 ? t("last.max") : t("last.left", { n: 5 - (c.w ?? 0) }));
  }

  // ---- Amélioration à choisir ----
  let upSig = "";
  function upgrade() {
    const el = $("#up");
    const up = view.up;
    if (!up) {
      el.hidden = true;
      upSig = "";
      return;
    }
    const sig = `${up.c}|${up.o.join()}`;
    if (sig !== upSig) {
      upSig = sig;
      el.hidden = false;
      el.innerHTML = `<b class="title">${esc(t("up.title"))}</b><div class="bar"><i></i></div><div class="opts">${up.o
        .map((b, i) => {
          const lv = b === up.b ? up.lv + 1 : Math.max(1, up.lv + 1);
          return `<button data-i="${i}"><span class="ico">${BICON[b] ?? "★"}</span><b>${i + 1}. ${esc(t(`b.${b}`))}</b><em>${esc(t("up.lv", { v: Math.min(4, lv) }))}</em><small>${esc(t(`b.${b}.d`))}</small></button>`;
        })
        .join("")}</div>`;
      el.querySelectorAll("button").forEach((btn) => (btn.onclick = () => pick(Number(btn.dataset.i))));
      gsap.from(el, { y: 40, opacity: 0, duration: 0.35, ease: "back.out(2)" });
      sfx.play("up");
    }
  }
  function pick(i) {
    if (!view.up || !(i >= 0 && i < view.up.o.length)) return false;
    wb.send("up", i);
    sfx.play("click");
    return true;
  }

  // ---- Écrans ----
  function screen(name) {
    for (const id of ["lobby", "vote", "intro", "over"]) $(`#${id}`).hidden = id !== name;
    $("#hud").hidden = name !== "play" && name !== "over";
    document.body.dataset.screen = name;
  }
  function lobby() {
    const rec = st?.rec ?? [];
    $("#best").innerHTML = rec.length
      ? rec.map((r, i) => `<li><span>${i + 1}</span><b>${esc(r.name)}</b><em>${r.score}</em></li>`).join("")
      : `<li class="none">${esc(t("lobby.none"))}</li>`;
  }
  /** Préparation en solo : adversaires, seigneur, difficulté (ce que le serveur a retenu). */
  function vote() {
    const su = st.setup ?? { foes: 1, lord: "mix" };
    const mine = st.dvotes?.[me()] ?? "normal";
    document.querySelectorAll("#vote [data-n]").forEach((b) => b.classList.toggle("on", Number(b.dataset.n) === su.foes));
    document.querySelectorAll("#vote [data-l]").forEach((b) => b.classList.toggle("on", b.dataset.l === su.lord));
    document.querySelectorAll("#vote [data-d]").forEach((b) => b.classList.toggle("on", b.dataset.d === mine));
  }
  function intro() {
    const team = myTeam();
    // Pendant l'intro, la partie n'existe pas encore : on lit la préparation
    const su = st?.setup;
    const spect = !!wb.me?.spectating;
    setText($("#intro h2"), spect ? t("spectate") : su?.foes > 1 ? t("intro.many", { n: su.foes }) : su && su.lord !== "mix" ? t("intro.solo", { who: t(`lord.${su.lord}`) }) : t("intro.ready"));
    $("#intro h2").style.color = "";
  }
  let overShown = 0;
  function over() {
    const res = st.res;
    if (!res || overShown === res.secs + res.win) return;
    overShown = res.secs + res.win;
    const won = myTeam() === res.win;
    const el = $("#over");
    el.querySelector("h2").textContent = myTeam() < 0 ? t("kingdom", { c: teamName(res.win) }) : won ? t("win") : t("lose");
    el.querySelector("h2").className = won ? "win" : "lose";
    el.querySelector(".why").textContent = `${t(`why.${res.why}`)} · ${t("over.time", { m: Math.floor(res.secs / 60), s: res.secs % 60 })}`;
    el.querySelector(".rank").innerHTML = res.rank
      .slice(0, 8)
      .map((sid, i) => `<li class="${sid === me() ? "me" : ""}"><span>${i + 1}</span><b>${esc(who(sid))}</b><em>${res.pts[sid] ?? 0}</em></li>`)
      .join("");
    el.querySelector(".titles").innerHTML = res.titles.map((x) => `<span><b>${esc(t(x.k))}</b> ${esc(who(x.sid))} · ${x.v}</span>`).join("");
    el.querySelector(".record").hidden = !res.record;
    gsap.from(el.querySelector(".card"), { scale: 0.7, opacity: 0, duration: 0.5, ease: "back.out(2)" });
    sfx.play(won ? "win" : "lose");
  }

  function sayLine() {
    const l = st?.say;
    if (!l || l.at === lastSay) return;
    lastSay = l.at;
    const el = $("#say");
    el.textContent = t(`say.${l.k}`, Object.fromEntries(Object.entries(l.v ?? {}).map(([a, b]) => [a, a === "t" || a === "b" ? teamName(b) : b])));
    el.classList.add("show");
    clearTimeout(sayLine.timer);
    sayLine.timer = setTimeout(() => el.classList.remove("show"), 4200);
  }

  // ---- Entrées ----
  return {
    nope,
    pick,
    paintInput,
    get state() {
      return st;
    },
    setState(next) {
      st = next;
      s = st?.conq ?? null;
      const ph = !st || !wb.started ? "lobby" : st.phase;
      if (ph !== phase) {
        const prev = phase;
        phase = ph;
        if (ph === "play") {
          sfx.play("go");
          if (prev === "intro") banner(t("intro.go"));
        }
      }
      if (ph === "lobby") (screen("lobby"), lobby());
      else if (ph === "vote") (screen("vote"), vote());
      else if (ph === "intro") (screen("intro"), intro());
      else if (ph === "over") (screen("over"), s && teams(), over());
      else screen("play");
      if (s && ph === "play") {
        teams();
        lastCell();
        paintInput();
      }
      sayLine();
      const spect = !!wb.me?.spectating || myTeam() < 0;
      $("#bar").hidden = spect || ph !== "play";
      $("#spect").hidden = !spect || ph !== "play";
    },
    setView(v) {
      view = v ?? {};
      upgrade();
      if (s) lastCell();
    },
    onEvent(name, d) {
      if (!s) return;
      const mine = d?.by === me();
      const team = myTeam();
      if (name === "cap") {
        const k = d.c?.[0];
        const c = s.cells[k];
        const syl = `<b>${esc(sylOf(c))}</b>`;
        if (d.f !== undefined) {
          feed(t("feed.fall", { t: esc(teamName(d.f)) }), "big");
          banner(t("feed.fall", { t: teamName(d.f) }), "fall");
        } else if (d.p >= 0 && d.p === team && d.t !== team) feed(t("feed.lost", { s: syl }), "bad");
        else if (mine || s.pl[d.by]?.t === team) feed(d.post ? act("feed.post", d.by) : d.p >= 0 ? act("feed.steal", d.by, { s: syl, t: esc(teamName(d.p)) }) : act("feed.cap", d.by, { s: syl }), mine ? "me" : "");
      } else if (name === "hit") {
        const c = s.cells[d.c];
        if (c?.k === "B") {
          feed(act("feed.castle", d.by, { t: esc(teamName(c.o)), d: d.d }), mine ? "me" : c.o === team ? "bad" : "");
          if (d.w && mine && !wallTip) (wallTip = true), feed(t("feed.wall"), "dim");
          if (c.o === team && performance.now() - lastAlarm > 6000) {
            lastAlarm = performance.now();
            banner(t("alarm"), "alarm");
            sfx.play("alarm");
          }
        }
      } else if (name === "up" && (mine || s.pl[d.by]?.t === team)) {
        feed(act("feed.up", d.by, { b: esc(t(`b.${d.b}`)), lv: d.lv }), mine ? "me" : "");
      } else if (name === "ev") {
        banner(t(`ev.${d.k}`), "event");
        sfx.play("alarm");
      }
    },
    /** Chaque image : l'horloge et les comptes à rebours. */
    tick() {
      const now = wb.now();
      if (phase === "play" && s) {
        const left = s.end - now;
        setText($("#clock"), mmss(left));
        $("#clock").classList.toggle("hurry", left < 30_000);
        $("#x2").hidden = !(now < s.x2);
        const up = view.up;
        if (up) {
          const bar = $("#up .bar i");
          if (bar) bar.style.width = `${Math.max(0, Math.min(1, (up.until - now) / 15000)) * 100}%`;
        }
        // Ce que tapent mes coéquipiers
        const mates = Object.entries(st.ty ?? {}).filter(([sid]) => sid !== me() && s.pl[sid]?.t === myTeam());
        setText($("#typing"), mates.map(([sid, w]) => `${who(sid)} : ${w}`).join(" · "));
      }
      if (phase === "vote" || phase === "intro") setText($(`#${phase} .count`), Math.max(0, Math.ceil((st.go - now) / 1000)));
      $("#offline").hidden = wb.online !== false;
    },
    banner,
    toast,
  };
}
