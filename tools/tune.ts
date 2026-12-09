// Équilibrage de Wordhold : des joueurs simulés (débutant, moyen, excellent) contre les seigneurs ou entre eux.
// Usage : npm run tune -- [nombre de parties par cas]
import { Table, RecordBook } from "../src/game/table.js";
import { neighbours, tierOf, dist, type ConqState, type Conquest } from "../src/game/conquest.js";
import type { Supply } from "../src/game/supply.js";
import { Fake } from "../test/fakearena.js";

// Syllabes de 2 lettres prises dans A-U, mots complétés avec V-Z : un mot ne contient que sa syllabe
const L = "ABCDEFGHIJKLMNOPRSTU";
const ALL: string[] = [];
for (const a of L) for (const b of L) ALL.push(a + b);
const fake = {
  take: (_l: string, _t: number, avoid: Set<string> = new Set()) => {
    for (let i = 0; i < 50; i++) {
      const s = ALL[Math.floor(Math.random() * ALL.length)]!;
      if (!avoid.has(s)) return s;
    }
    return ALL.find((s) => !avoid.has(s)) ?? "AB";
  },
  prepare: async () => {},
  stock: async () => {},
} as unknown as Supply;
let uid = 0;
/** Un mot unique de `len` lettres qui contient la syllabe. */
function word(syl: string, len: number): string {
  let pad = "";
  let x = ++uid;
  while (x > 0) (pad += "VWXYZ"[x % 5]), (x = Math.floor(x / 5));
  while (pad.length + syl.length < len) pad += "V";
  return syl + pad;
}

type Skill = "debutant" | "moyen" | "excellent";
const PROFILE: Record<Skill, { every: [number, number]; len: [number, number]; miss: number }> = {
  debutant: { every: [7000, 12000], len: [5, 8], miss: 0.2 },
  moyen: { every: [4200, 6500], len: [6, 10], miss: 0.08 },
  excellent: { every: [2400, 3400], len: [9, 13], miss: 0.02 },
};
const between = ([a, b]: [number, number]) => a + Math.random() * (b - a);

/** Ce que joue un joueur simulé : la syllabe d'une case choisie selon son niveau. */
function choose(m: Conquest, s: ConqState, sid: string, skill: Skill, force: number): string | null {
  const me = s.pl[sid];
  if (!me) return null;
  const t = me.t;
  const reach = m.reachable(t);
  const castles = Object.entries(s.cells).filter(([, c]) => c.k === "B" && c.o !== t && c.o >= 0).map(([k]) => k);
  const open = reach.filter((k) => s.cells[k]!.k === "B" && m.canSiege(k, t));
  if (skill !== "debutant" && open.length) return open[0]!;
  if (skill === "debutant" && open.length && Math.random() < 0.3) return open[0]!;
  // Les cases d'encerclement à moi, faibles : on les renforce (les bons joueurs surtout)
  const ring = castles.flatMap((k) => neighbours(k)).filter((k) => s.cells[k]?.o === t && s.cells[k]!.tr < 4);
  if (ring.length && Math.random() < (skill === "excellent" ? 0.5 : 0.2)) return ring[0]!;
  const options = reach.filter((k) => s.cells[k]!.k !== "B");
  if (!options.length) return null;
  if (skill === "debutant") {
    if (Math.random() < 0.15) {
      const mine = Object.keys(s.cells).filter((k) => s.cells[k]!.o === t && s.cells[k]!.k !== "B");
      return mine[Math.floor(Math.random() * mine.length)] ?? null;
    }
    options.sort((a, b) => s.cells[a]!.tr - s.cells[b]!.tr + (Math.random() - 0.5) * 6);
    return options[0]!;
  }
  // Moyen et excellent : vers le château ennemi le plus proche, en prenant ce qui tombe
  const toward = (k: string) => Math.min(...castles.map((c) => dist(k, c)));
  const cost = (k: string) => toward(k) * (skill === "excellent" ? 3 : 1.5) + (s.cells[k]!.tr >= force ? 6 : 0) + s.cells[k]!.tr * 0.4 + Math.random() * 2;
  options.sort((a, b) => cost(a) - cost(b));
  return options[0]!;
}

function run(skills: Skill[], diff = "normal"): { secs: number; why: string; win: number; teamOf: number[]; firstSiege: number; minCastle: number } {
  const g = new Fake();
  skills.forEach((_, i) => g.add(`p${i}`, `P${i}`));
  const t = new Table(g, { supply: fake, records: new RecordBook(null), log: () => {} }, false);
  g.started = true;
  t.onStart();
  if (skills.length === 1) (t.onInput("p0", "diff", diff), t.onInput("p0", "ready", 1));
  skills.forEach((_, i) => t.onInput(`p${i}`, "tuto", 1));
  g.advance(16_000);
  const m = t.mode!;
  const teamOf = skills.map((_, i) => m.s.pl[`p${i}`]?.t ?? -1);
  const next = skills.map(() => g.now() + between(PROFILE.moyen.every));
  let guard = 0;
  let firstSiege = -1;
  let minCastle = 999;
  while (g.state.phase === "play" && guard++ < 20_000) {
    const i = next.indexOf(Math.min(...next));
    g.advance(Math.max(0, next[i]! - g.now()));
    if (g.state.phase !== "play") break;
    const p = PROFILE[skills[i]!];
    next[i] = g.now() + between(p.every);
    const sid = `p${i}`;
    const v = g.view(sid);
    if (v.up) t.onInput(sid, "up", 0);
    if (Math.random() < p.miss) continue;
    const len = Math.round(between(p.len));
    const k = choose(m, m.s, sid, skills[i]!, Math.max(2, len - 3));
    if (!k) continue;
    // Plus la syllabe est dure, plus il faut de temps pour trouver un mot
    const TIER_TIME = [1, 1, 1.25, 1.6, 2.1, 2.8];
    next[i] = g.now() + between(p.every) * TIER_TIME[tierOf(m.s.cells[k]!)]!;
    for (const [ck, cc] of Object.entries(m.s.cells)) if (cc.k === "B" && cc.o !== m.s.pl.p0?.t && cc.o >= 0) { if (firstSiege < 0 && m.canSiege(ck, m.s.pl.p0!.t)) firstSiege = (g.now() - g.state.t0) / 60000; minCastle = Math.min(minCastle, cc.tr); }
    const lang = "fr-FR";
    t.onSubmit(sid, word(m.s.cells[k]!.s[lang]!, len), true);
  }
  return { secs: g.state.res?.secs ?? -1, why: g.state.res?.why ?? "?", win: g.state.res?.win ?? -1, teamOf, firstSiege, minCastle };
}

const N = Number(process.argv[2] ?? 8);
const cases: Array<{ name: string; skills: Skill[]; diff?: string }> = [
  { name: "seul débutant / normal", skills: ["debutant"], diff: "normal" },
  { name: "seul moyen / normal", skills: ["moyen"], diff: "normal" },
  { name: "seul excellent / normal", skills: ["excellent"], diff: "normal" },
  { name: "seul excellent / dur", skills: ["excellent"], diff: "dur" },
  { name: "seul excellent / cauchemar", skills: ["excellent"], diff: "cauchemar" },
  { name: "1c1 moyen contre moyen", skills: ["moyen", "moyen"] },
  { name: "2c2 moyens", skills: ["moyen", "moyen", "moyen", "moyen"] },
  { name: "1c1 excellent contre excellent", skills: ["excellent", "excellent"] },
  { name: "1c1 excellent contre débutant", skills: ["excellent", "debutant"] },
  { name: "2c2 excellents contre moyens", skills: ["excellent", "moyen", "excellent", "moyen"] },
];
const only = process.argv[3];
for (const c of cases) {
  if (only && !c.name.includes(only)) continue;
  const rows = Array.from({ length: N }, () => run(c.skills, c.diff));
  const mins = rows.map((r) => r.secs / 60);
  const avg = mins.reduce((a, b) => a + b, 0) / rows.length;
  const why: Record<string, number> = {};
  for (const r of rows) why[r.why] = (why[r.why] ?? 0) + 1;
  // Victoires du joueur p0 (son équipe)
  const won = rows.filter((r) => r.win === r.teamOf[0]).length;
  console.log(`${c.name.padEnd(34)} durée moy. ${avg.toFixed(1)} min (min ${Math.min(...mins).toFixed(1)}, max ${Math.max(...mins).toFixed(1)}) · p0 gagne ${won}/${N} · ${JSON.stringify(why)} · 1er siège ${rows.map((r) => r.firstSiege.toFixed(1)).join(" ")} · château min ${rows.map((r) => r.minCastle).join(" ")}`);
}
