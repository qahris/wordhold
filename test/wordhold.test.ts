import assert from "node:assert/strict";
import { RecordBook, Table } from "../src/game/table.js";
import { Supply } from "../src/game/supply.js";
import { Fake } from "./fakearena.js";
import { SIEGE_NEED, WALL, castleMax, forceOf, neighbours, type ConqState } from "../src/game/conquest.js";

// Syllabes de 2 lettres de A à U ; les mots sont complétés avec V à Z (ils ne contiennent que leur syllabe)
const L = "ABCDEFGHIJKLMNOPRSTU";
const SYL: string[] = [];
for (const a of L) for (const b of L) SYL.push(a + b);
let roll = 0;
const supply = new Supply({
  syllables: async ({ n }) => Array.from({ length: n }, () => ({ syllable: SYL[roll++ % SYL.length]!, count: 1000 })),
});
await supply.prepare(["fr-FR"], [1, 2, 3, 4, 5]);
await supply.stock(["fr-FR"], { 1: 200, 2: 100, 3: 60, 4: 40, 5: 30 });
let uid = 0;
/** Un mot unique de `len` lettres qui contient la syllabe. */
const word = (syl: string, len = 8) => {
  let pad = "";
  let x = ++uid;
  while (x > 0) (pad += "VWXYZ"[x % 5]), (x = Math.floor(x / 5));
  while (pad.length + syl.length < len) pad += "V";
  return syl + pad;
};

function setup(n = 1, records = new RecordBook(null), known = true) {
  const g = new Fake();
  for (let i = 0; i < n; i++) g.add(`p${i}`, `Joueur${i}`);
  const t = new Table(g, { supply, records, log: () => {}, hidden: (id) => id === "up0" && n === 9 }, false);
  g.started = true;
  t.onStart();
  if (known) for (let i = 0; i < n; i++) records.learned(`up${i}`);
  if (n === 1) (t.onInput("p0", "diff", "normal"), t.onInput("p0", "ready", 1));
  g.advance(16_000);
  if (known) for (let i = 0; i < n; i++) t.onInput(`p${i}`, "tuto", 1);
  return { g, t, s: () => g.state.conq as ConqState, m: t.mode! };
}

// ---- La carte, les forces, l'attaque d'une case ----
{
  const { g, t, s, m } = setup(1);
  assert.equal(g.state.phase, "play");
  assert.equal(s().R, 5, "seul : île de rayon 5");
  assert.equal(Object.keys(s().cells).length, 91);
  assert.deepEqual(s().bots, [1], "seul : un seigneur par défaut");
  assert.ok(["brick", "quill", "ink"].includes(s().lords[1]!));
  const bases = Object.entries(s().cells).filter(([, c]) => c.k === "B");
  assert.equal(bases.length, 2);
  for (const [k] of bases) assert.equal(neighbours(k).filter((nk) => s().cells[nk]).length, 6, "un château a ses 6 voisines");
  assert.equal(s().cm![0], castleMax(1));
  assert.ok(Object.values(s().cells).filter((c) => c.k === "O").length >= 7, "des avant-postes");
  assert.equal(forceOf("ABCDEFGH"), 5, "un mot envoie longueur − 3 soldats");
  assert.equal(forceOf("AB"), 2);
  assert.equal(forceOf("ABCDEFGHIJKLMNOP"), 8, "8 soldats au plus");
  // Attaque trop faible : les défenseurs tombent, la case n'est pas prise
  const k = m.reachable(0).find((x) => s().cells[x]!.o === -1 && s().cells[x]!.k === "")!;
  const c = s().cells[k]!;
  c.tr = 9;
  m.reroll(c);
  t.onSubmit("p0", word(c.s["fr-FR"]!, 8), true);
  assert.equal(c.o, -1);
  assert.equal(c.tr, 4);
  t.onSubmit("p0", word(c.s["fr-FR"]!, 12), true);
  assert.equal(c.o, 0, "plus de troupes que la case : elle est prise");
  // Un mot déjà joué ne compte pas
  const again = word(c.s["fr-FR"]!, 8);
  const before = g.events.length;
  t.onSubmit("p0", again, true);
  t.onSubmit("p0", again, true);
  assert.equal(g.events.slice(before).filter((e) => e.name === "nope" && (e.data as { r: string }).r === "used").length, 1);
}

// ---- Le château : il faut l'assiéger, ses remparts arrêtent ce qui dépasse 4 soldats ----
{
  const { g, t, s, m } = setup(1);
  const base = Object.entries(s().cells).find(([, c]) => c.k === "B" && c.o === 1)![0];
  const castle = s().cells[base]!;
  // Une case voisine du château à moi : il devient attaquable par mes mots, mais pas encore frappable
  const around = neighbours(base);
  Object.assign(s().cells[around[0]!]!, { o: 0, tr: 9 });
  m.reroll(castle);
  const tr0 = castle.tr;
  const n0 = g.events.length;
  t.onSubmit("p0", word(castle.s["fr-FR"]!, 12), true);
  const nope = g.events.slice(n0).find((e) => e.name === "nope");
  assert.ok(nope, "château pas assiégé : refusé");
  assert.deepEqual([(nope!.data as { r: string }).r, (nope!.data as { n: number }).n, (nope!.data as { need: number }).need], ["siege", 1, SIEGE_NEED]);
  assert.equal(castle.tr, tr0);
  // Trois voisines : siège
  for (const nk of around.slice(1, SIEGE_NEED)) Object.assign(s().cells[nk]!, { o: 0, tr: 9 });
  assert.ok(m.canSiege(base, 0));
  const tr1 = castle.tr;
  t.onSubmit("p0", word(castle.s["fr-FR"]!, 14), true);
  assert.equal(castle.tr, tr1 - WALL, "les remparts : 4 soldats au plus par mot");
  const hit = g.events.filter((e) => e.name === "hit").at(-1)!.data as { w?: number };
  assert.equal(hit.w, 1, "le client sait que les remparts ont arrêté des soldats");
  // Il tire sur ses assiégeants
  const total = () => around.slice(0, SIEGE_NEED).reduce((a, k) => a + s().cells[k]!.tr, 0);
  const t0 = total();
  g.advance(4100);
  assert.ok(total() < t0, "le château tire sur les cases qui l'assiègent");
  // Il tombe : le seigneur est éliminé, la partie se termine
  castle.tr = 2;
  for (const nk of around.slice(0, SIEGE_NEED)) Object.assign(s().cells[nk]!, { o: 0, tr: 9 });
  m.reroll(castle);
  t.onSubmit("p0", word(castle.s["fr-FR"]!, 10), true);
  assert.ok(s().out.includes(1), "le château du seigneur est tombé");
  assert.equal(g.state.phase, "over");
  assert.equal(g.state.res!.win, 0);
  assert.equal(g.state.res!.why, "kingdom");
}

// ---- Renfort, amélioration au 5e mot ----
{
  const { g, t, s, m } = setup(1);
  const mine = Object.entries(s().cells).find(([, x]) => x.o === 0 && x.k !== "B")![0];
  const cell = s().cells[mine]!;
  for (let i = 0; i < 5; i++) {
    m.reroll(cell);
    for (const x of Object.values(s().cells)) if (x !== cell) x.s["fr-FR"] = "ÆÆ";
    t.onSubmit("p0", word(cell.s["fr-FR"]!, 8), true);
  }
  assert.equal(g.view("p0").last, mine, "la jauge suit ma dernière case renforcée");
  assert.ok(g.view("p0").up, "une amélioration à choisir");
  const pick = g.view("p0").up!.o[1]!;
  t.onInput("p0", "up", 1);
  assert.equal(cell.b, pick);
  assert.equal(cell.lv, 1);
}

// ---- Tutoriel : la première partie attend (seul), puis plus jamais ----
{
  const records = new RecordBook(null);
  const { g, t, s } = setup(1, records, false);
  assert.equal(g.view("p0").tuto, 1, "première partie : tutoriel");
  const end0 = s().end;
  const caps = () => g.events.filter((e) => ["cap", "hit", "fort"].includes(e.name) && (e.data as { by: string }).by.startsWith("lord:")).length;
  g.advance(30_000);
  assert.equal(caps(), 0, "les seigneurs attendent pendant le tutoriel");
  assert.ok(s().end - end0 >= 29_000, "le temps de la partie ne file pas");
  t.onInput("p0", "tuto", 1);
  assert.equal(g.view("p0").tuto, undefined);
  assert.ok(records.knows("up0"));
  g.advance(60_000);
  assert.ok(caps() > 0, "les seigneurs jouent après le tutoriel");
  // La partie suivante : pas de tutoriel
  const again = setup(1, records, false);
  assert.equal(again.g.view("p0").tuto, undefined);
}
// Le tutoriel ne bloque pas plus de 3 minutes
{
  const { g, s } = setup(1, new RecordBook(null), false);
  g.advance(260_000);
  assert.ok(g.events.some((e) => (e.name === "cap" || e.name === "hit") && (e.data as { by: string }).by.startsWith("lord:")));
  assert.equal(s().hold, 180_000);
}

// ---- Le seigneur joue tout seul, la partie finit au temps ----
{
  const { g } = setup(1);
  g.advance(8 * 60_000 + 5000);
  assert.ok(g.events.filter((e) => e.name === "cap" && (e.data as { by: string }).by.startsWith("lord:")).length >= 5, "le seigneur a pris des cases");
  assert.ok(g.events.some((e) => e.name === "shot"), "avant-postes et châteaux tirent");
  assert.equal(g.state.phase, "over");
  assert.equal(g.state.res!.why, "time");
}

// ---- Préparation en solo : 3 seigneurs, dont celui choisi ; mon château tombe = défaite ----
{
  const g = new Fake();
  g.add("p0", "Solo");
  const t = new Table(g, { supply, records: new RecordBook(null), log: () => {} }, false);
  g.started = true;
  t.onStart();
  assert.equal(g.state.phase, "vote");
  assert.deepEqual(g.state.setup, { foes: 1, lord: "mix" });
  t.onInput("p0", "foes", 3);
  t.onInput("p0", "lord", "quill");
  t.onInput("p0", "foes", 9);
  t.onInput("p0", "ready", 1);
  g.advance(6000);
  t.onInput("p0", "tuto", 1);
  const s = g.state.conq as ConqState;
  assert.equal(g.state.phase, "play", "« c'est parti » lance la partie sans attendre les 30 s");
  assert.deepEqual(s.bots, [1, 2, 3]);
  assert.equal(s.R, 7, "3 seigneurs : île de rayon 7");
  assert.equal(s.lords[1], "quill", "le seigneur choisi");
  assert.equal(new Set(Object.values(s.lords)).size, 3, "trois seigneurs différents");
  assert.equal(s.pts.length, 4);
  g.advance(60_000);
  for (const b of [1, 2, 3]) assert.ok(g.events.some((e) => (e.data as { by?: string })?.by === `lord:${b}`), `le seigneur ${b} joue`);
  // Mon château tombe : défaite tout de suite, même si plusieurs seigneurs restent
  const mine = Object.entries(s.cells).find(([, c]) => c.k === "B" && c.o === 0)![0];
  const t1 = t.mode!;
  for (const nk of neighbours(mine)) if (s.cells[nk]) Object.assign(s.cells[nk]!, { o: 1, tr: 9 });
  s.cells[mine]!.tr = 1;
  t1.attack(mine, 1, 4, "lord:1");
  assert.equal(g.state.phase, "over");
  assert.equal(g.state.res!.win, 1);
  assert.equal(s.pl.p0!.t, 0, "le joueur ne passe pas chez le seigneur");
}

// ---- À plusieurs : pas de vote, équipes, île plus grande, châteaux plus solides ----
{
  const { g, s } = setup(4);
  assert.equal(g.state.phase, "play");
  assert.deepEqual(s().bots, []);
  assert.equal(s().R, 6);
  assert.deepEqual(Object.values(s().pl).map((p) => p.t).sort(), [0, 0, 1, 1]);
  assert.equal(s().cm![0], castleMax(2));
}

// ---- Records : jamais de pseudo privé ----
{
  const records = new RecordBook(null);
  records.add(50, "Rom");
  const { g, t, s } = setup(9, records);
  const sid = "p0";
  s().pl[sid]!.sc = 99_999;
  // Toutes les cases à l'équipe du joueur p0 : victoire « toute l'île »
  const team = s().pl[sid]!.t;
  const other = Object.entries(s().cells).find(([, c]) => c.o >= 0 && c.o !== team && c.k !== "B")![0];
  for (const c of Object.values(s().cells)) if (c.k !== "B") Object.assign(c, { o: team });
  for (const c of Object.values(s().cells)) if (c.k === "B" && c.o !== team) Object.assign(c, { k: "", o: team });
  Object.assign(s().cells[other]!, { o: -1, tr: 1 });
  t.onSubmit(sid, word(s().cells[other]!.s["fr-FR"]!, 10), true);
  assert.equal(g.state.phase, "over");
  assert.equal(g.state.res!.why, "all");
  assert.equal(records.top()[0]!.name, "???", "le pseudo privé n'apparaît pas");
}

console.log("ok - wordhold");
