/**
 * WORDHOLD : une île d'hexagones, chaque case porte une syllabe (dans la langue de chacun) et des TROUPES.
 *
 * Attaquer : un mot qui contient la syllabe d'une case voisine de ton territoire y envoie des troupes
 * (longueur du mot − 3, entre 2 et 8). Plus de troupes que la case : elle est prise. Sinon les défenseurs
 * tombent et la syllabe devient plus facile.
 * Renforcer : un mot avec la syllabe d'une de tes cases y ajoute des troupes. Tous les 5 mots résolus
 * sur une case, le joueur qui a résolu le 5e CHOISIT son amélioration (tour, caserne, mine, rempart).
 * Avant-postes blancs : neutres, bien gardés, ils tirent sur les cases prises autour d'eux et se
 * reconstruisent. Pris, ils deviennent une tour.
 * Châteaux : on ne peut attaquer un château qu'en l'ASSIÉGEANT (3 de ses 6 cases voisines à soi).
 * Ses remparts arrêtent tout au-delà de 4 soldats par mot, il tire sur ses assiégeants et se
 * reconstruit tout seul. Détruit, son équipe rejoint ses vainqueurs.
 * Victoire : dernier château debout, ou toute l'île, ou le plus de points à la fin du temps.
 * Seul, on affronte 1 à 3 seigneurs rivaux (des bots), chacun avec sa façon de jouer.
 */
import type { Tier } from "./supply.js";
import { contains } from "./supply.js";
import { clamp, langOf, rnd, seated, type Diff, type ModeContext } from "./types.js";

/** "" case simple, B château, O avant-poste blanc, g case dorée. */
export type CellKind = "" | "B" | "O" | "g";
export type Building = "" | "tour" | "caserne" | "mine" | "rempart";
export const BUILDINGS: Building[] = ["tour", "caserne", "mine", "rempart"];
export interface Cell {
  /** Équipe propriétaire, -1 = neutre. */
  o: number;
  /** Troupes qui la défendent. */
  tr: number;
  k: CellKind;
  /** Bâtiment, niveau (0 à 4), mots résolus vers la prochaine amélioration (0 à 4). */
  b: Building;
  lv: number;
  w: number;
  s: Record<string, string>;
}
export interface ConqPlayer {
  t: number;
  sc: number;
  cap: number;
  steal: number;
  fort: number;
  /** Coups portés aux châteaux. */
  siege: number;
}
export interface ConqState {
  R: number;
  cells: Record<string, Cell>;
  /** Points de chaque équipe. */
  pts: number[];
  /** Équipes dont le château est tombé. */
  out: number[];
  pl: Record<string, ConqPlayer>;
  end: number;
  /** Points doublés jusqu'à. */
  x2: number;
  /** Équipes tenues par des seigneurs (bots) et quel seigneur pour chacune. */
  bots: number[];
  lords: Record<string, LordId>;
  /** Partie en pause pour le tutoriel (seul contre les seigneurs). */
  hold?: number;
  /** Soldats maximum du château de chaque équipe (plus l'équipe est nombreuse, plus il est solide). */
  cm?: number[];
}

export const DURATION = 8 * 60_000;
export const UP_EVERY = 5;
const MAX_LV = 4;
const UP_MS = 15_000;
/** Cases voisines qu'il faut tenir pour attaquer un château. */
export const SIEGE_NEED = 3;
/** Soldats maximum qu'un mot fait passer par-dessus les remparts d'un château. */
export const WALL = 4;
/** Château : 20 soldats plus 20 par joueur de l'équipe (40 seul, 60 à deux), il démarre 10 en dessous. */
export const castleMax = (players: number) => 20 + 20 * Math.max(1, players);
/** Le tutoriel ne bloque jamais une partie plus de 3 minutes. */
const HOLD_MAX = 180_000;
const DIRS: Array<[number, number]> = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export const key = (q: number, r: number) => `${q},${r}`;
const parse = (k: string) => k.split(",").map(Number) as [number, number];
export const neighbours = (k: string) => {
  const [q, r] = parse(k);
  return DIRS.map(([dq, dr]) => key(q + dq, r + dr));
};
/** Rayon de l'île selon le nombre de joueurs. */
export const radiusFor = (n: number) => (n <= 2 ? 5 : n <= 4 ? 6 : n <= 7 ? 7 : n <= 11 ? 8 : 9);
export const AI_SPEED: Record<Diff, number> = { normal: 8500, dur: 5000, cauchemar: 3400 };
/** Les seigneurs rivaux : chacun joue à sa façon. */
export type LordId = "brick" | "quill" | "ink";
export const LORDS: Record<LordId, { speed: number; fort: number; siege: number; near: number; post: number }> = {
  // Baron Brick attaque sans arrêt, renforce peu
  brick: { speed: 0.85, fort: 0.08, siege: 0.6, near: 4, post: 0 },
  // Lady Quill construit et défend, prend volontiers les avant-postes
  quill: { speed: 1.1, fort: 0.45, siege: 0.45, near: 2, post: 8 },
  // The Ink King, équilibré, encercle les châteaux dès qu'il peut
  ink: { speed: 1, fort: 0.22, siege: 0.85, near: 12, post: 2 },
};
export const LORD_IDS = Object.keys(LORDS) as LordId[];
const AI_FORCE: Record<Diff, [number, number]> = { normal: [2, 4], dur: [3, 6], cauchemar: [4, 7] };

/** Soldats d'un mot : longueur − 3, entre 2 et 8. */
export const forceOf = (word: string) => clamp([...word].length - 3, 2, 8);

/** Troupes maximum d'une case. */
export function maxTroops(c: Cell, s?: ConqState): number {
  if (c.k === "B") return s?.cm?.[c.o] ?? castleMax(1);
  if (c.k === "O") return 18;
  return 12 + 5 * c.lv + (c.b === "rempart" ? 8 * c.lv : 0);
}
/** Difficulté de la syllabe : plus il y a de soldats et de niveaux, plus elle est dure. */
export function tierOf(c: Cell): Tier {
  if (c.k === "B") return c.tr >= 30 ? 4 : 3;
  const base = c.k === "O" ? 2 : 1;
  return clamp(base + Math.floor(c.tr / 6) + Math.floor(c.lv / 1.5), 1, 5) as Tier;
}

export class Conquest {
  readonly tiers: Tier[] = [1, 2, 3, 4, 5];
  private ended = false;
  private lastFall: number | undefined;
  /** Améliorations en attente : case → joueur qui choisit, options, limite. */
  private pending = new Map<string, { sid: string; opts: Building[]; until: number }>();

  constructor(private readonly ctx: ModeContext) {}

  private get g() {
    return this.ctx.game;
  }
  get s(): ConqState {
    return this.g.state.conq as ConqState;
  }
  private languages(): string[] {
    return [...new Set(seated(this.g).map((p) => p.language))];
  }

  private syllable(lang: string, tier: Tier): string {
    const avoid = new Set<string>();
    for (const c of Object.values(this.s.cells)) if (c.s[lang]) avoid.add(c.s[lang]!);
    return this.ctx.supply.take(lang, tier, avoid);
  }
  /** Nouvelle syllabe, à la difficulté qui va avec les troupes et le niveau de la case. */
  reroll(c: Cell): void {
    const tier = tierOf(c);
    for (const l of this.languages()) c.s[l] = this.syllable(l, tier);
  }

  start(): void {
    const g = this.g;
    if (!g.state.conq || !(this.s.R > 0)) {
      const humans = seated(g);
      const n = humans.length;
      // Seul : 1 à 3 seigneurs, l'île grandit avec eux
      const foes = n <= 1 ? clamp(this.ctx.setup?.foes ?? 1, 1, 3) : 0;
      const R = foes ? 4 + foes : radiusFor(n);
      const teams = foes ? foes + 1 : n < 6 ? 2 : n < 12 ? 3 : 4;
      const bots = Array.from({ length: foes }, (_, i) => i + 1);
      const lords: Record<string, LordId> = {};
      const pick = this.ctx.setup?.lords ?? [];
      const free = shuffle(LORD_IDS.filter((l) => !pick.includes(l)));
      // Le même seigneur deux fois : impossible (le choix du joueur passe en premier)
      bots.forEach((t, i) => (lords[t] = LORD_IDS.includes(pick[i] as LordId) ? (pick[i] as LordId) : free.shift() ?? "brick"));
      g.state.conq = { R, cells: {}, pts: Array(teams).fill(0), out: [], pl: {}, end: g.now() + DURATION, x2: 0, bots, lords } satisfies ConqState;
      const s = this.s;
      // Les châteaux : un pas à l'intérieur des coins, pour qu'ils aient leurs 6 voisines
      const corners: Array<[number, number]> = (teams === 2 ? [[-R, 0], [R, 0]] : teams === 3 ? [[R, -R], [0, R], [-R, 0]] : [[R, -R], [R, 0], [-R, R], [-R, 0]]).map(
        ([q, r]) => [Math.sign(q!) * (Math.abs(q!) - 1), Math.sign(r!) * (Math.abs(r!) - 1)] as [number, number],
      );
      for (let q = -R; q <= R; q++)
        for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) {
          const k = key(q, r);
          // Le centre de l'île, loin de tous les châteaux, est mieux gardé
          const far = corners.every(([bq, br]) => dist(k, key(bq, br)) >= R);
          s.cells[k] = { o: -1, tr: 3 + Math.floor(Math.random() * 4) + (far ? 3 : 0), k: "", b: "", lv: 0, w: 0, s: {} };
        }
      corners.forEach(([q, r], t) => {
        Object.assign(s.cells[key(q, r)]!, { o: t, tr: 0, k: "B" });
        for (const nk of neighbours(key(q, r))) if (s.cells[nk]) Object.assign(s.cells[nk]!, { o: t, tr: 6 });
      });
      // Avant-postes blancs : loin des châteaux, bien gardés
      const far = Object.entries(s.cells).filter(([k, c]) => c.o === -1 && corners.every(([q, r]) => dist(k, key(q, r)) >= 3));
      shuffle(far);
      for (const [, c] of far.slice(0, Math.round(R * 1.6))) Object.assign(c, { k: "O", tr: 12 + Math.floor(Math.random() * 6) });
      for (const c of Object.values(s.cells)) this.reroll(c);
      for (const p of humans) this.join(p.sid);
      // Les châteaux, selon la taille des équipes
      s.cm = s.pts.map((_, t) => castleMax(bots.includes(t) ? 1 : Object.values(s.pl).filter((p) => p.t === t).length));
      for (const [qq, rr] of corners) {
        const c = s.cells[key(qq, rr)]!;
        c.tr = s.cm[c.o]! - 10;
        this.reroll(c);
      }
      this.moveGold();
      this.ctx.say(foes ? "conq.introSolo" : "conq.intro");
    }
    g.every(1000, () => this.tick());
    g.every(4000, () => this.defend());
    g.every(30_000, () => this.moveGold());
    g.every(45_000, () => this.event());
    // Chaque seigneur joue à son rythme (un peu plus lentement quand ils sont plusieurs)
    const crowd = 1 + 0.15 * Math.max(0, this.s.bots.length - 1);
    for (const t of this.s.bots) g.every(Math.round(AI_SPEED[this.ctx.diff] * LORDS[this.s.lords[t] ?? "brick"].speed * crowd), () => this.aiMove(t));
  }

  join(sid: string): void {
    const s = this.s;
    const p = this.g.players.get(sid);
    if (!s || !p || p.spectating || s.pl[sid]) return;
    // L'équipe encore en vie la moins nombreuse (jamais celle d'un seigneur)
    const counts = s.pts.map((_, t) => (s.bots.includes(t) || s.out.includes(t) ? Infinity : Object.values(s.pl).filter((x) => x.t === t).length));
    const t = counts.indexOf(Math.min(...counts));
    s.pl[sid] = { t, sc: 0, cap: 0, steal: 0, fort: 0, siege: 0 };
    // Une langue qui arrive en cours de partie : ses syllabes pour chaque case
    for (const c of Object.values(s.cells)) if (!c.s[p.language]) c.s[p.language] = this.syllable(p.language, tierOf(c));
  }

  leave(sid: string): void {
    if (this.s) delete this.s.pl[sid];
  }

  /**
   * Seul contre les seigneurs, la partie attend qu'un joueur qui découvre le jeu ait lu le tutoriel
   * (3 minutes au plus). À plusieurs, rien ne s'arrête.
   */
  held(): boolean {
    const s = this.s;
    if (!s.bots.length || (s.hold ?? 0) >= HOLD_MAX) return false;
    return Object.keys(s.pl).some((sid) => this.g.players.has(sid) && this.g.view(sid).tuto);
  }

  private tick(): void {
    if (this.ended) return;
    const s = this.s;
    const now = this.g.now();
    if (this.held()) {
      s.hold = (s.hold ?? 0) + 1000;
      s.end += 1000;
      return;
    }
    const mult = now < s.x2 ? 2 : 1;
    for (const [k, c] of Object.entries(s.cells)) {
      if (c.o < 0) continue;
      if (c.k === "B") {
        // Un château se reconstruit : un soldat toutes les 3 s s'il est tranquille, toutes les 4 s s'il est assiégé
        const free = this.besiegedBy(k).every((n) => n < 1);
        if (Math.random() < (free ? 1 / 3 : 1 / 4)) c.tr = Math.min(maxTroops(c, s), c.tr + 1);
        continue;
      }
      s.pts[c.o] = (s.pts[c.o] ?? 0) + (1 + (c.k === "g" ? 4 : 0) + (c.b === "mine" ? 2 * c.lv : 0) + Math.floor(c.lv / 2)) * mult;
    }
    // Améliorations pas choisies à temps : la première option
    for (const [k, u] of this.pending) if (now >= u.until) this.upgrade(u.sid, k, 0);
    if (now >= s.end) this.over("time");
  }

  /** Toutes les 4 s : les tours, les avant-postes et les châteaux tirent, les casernes recrutent. */
  private defend(): void {
    if (this.ended || this.held()) return;
    const s = this.s;
    const hits: string[] = [];
    const from: string[] = [];
    for (const [k, c] of Object.entries(s.cells)) {
      if (c.b === "caserne" && c.o >= 0) c.tr = Math.min(maxTroops(c), c.tr + c.lv);
      // Un avant-poste pas encore pris se relève
      if (c.k === "O" && c.o < 0 && c.tr < maxTroops(c)) c.tr += 1;
      const shooter = c.k === "B" && c.o >= 0 ? 3 : c.k === "O" ? 1 : c.b === "tour" && c.o >= 0 ? c.lv : 0;
      if (!shooter) continue;
      const foes = neighbours(k).filter((nk) => {
        const n = s.cells[nk];
        return n && n.o >= 0 && n.o !== c.o && n.k !== "B";
      });
      if (!foes.length) continue;
      const nk = rnd(foes);
      const n = s.cells[nk]!;
      n.tr -= shooter;
      hits.push(nk);
      from.push(k);
      if (n.tr <= 0) {
        // Plus de défenseurs : la case redevient libre (le bâtiment est rasé)
        Object.assign(n, { o: -1, tr: 0, b: "", lv: 0, w: 0 });
      }
      this.reroll(n);
    }
    if (hits.length) this.g.emit("shot", { c: hits.slice(0, 30), f: from.slice(0, 30) });
  }

  private moveGold(): void {
    if (this.held()) return;
    const s = this.s;
    for (const c of Object.values(s.cells)) if (c.k === "g") c.k = "";
    const options = Object.values(s.cells).filter((c) => c.k === "" && !c.b);
    if (options.length) rnd(options).k = "g";
  }

  private event(): void {
    if (this.ended || this.held()) return;
    const s = this.s;
    const now = this.g.now();
    const pick = rnd(["storm", "x2", "quake"]);
    if (pick === "storm") {
      // Les avant-postes se réveillent : ils tirent tous deux fois
      this.defend();
      this.defend();
      this.ctx.say("conq.storm");
    } else if (pick === "x2") {
      s.x2 = now + 20_000;
      this.ctx.say("conq.x2");
    } else {
      for (const c of Object.values(s.cells)) if (c.k !== "B" && c.o >= 0) c.tr = Math.max(1, c.tr - 2);
      this.ctx.say("conq.quake");
    }
    this.g.emit("ev", { k: pick });
  }

  /** Pour chaque équipe : combien de cases voisines du château k elle tient. */
  besiegedBy(k: string): number[] {
    const s = this.s;
    const owner = s.cells[k]?.o ?? -1;
    const n = s.pts.map(() => 0);
    for (const nk of neighbours(k)) {
      const c = s.cells[nk];
      if (c && c.o >= 0 && c.o !== owner) n[c.o] = (n[c.o] ?? 0) + 1;
    }
    return n;
  }
  /** L'équipe t peut-elle frapper ce château ? (Elle doit en tenir 3 voisines.) */
  canSiege(k: string, t: number): boolean {
    return (this.besiegedBy(k)[t] ?? 0) >= SIEGE_NEED;
  }

  /** Les cases que l'équipe t peut attaquer : voisines de son territoire, pas à elle. */
  reachable(t: number): string[] {
    const s = this.s;
    const out = new Set<string>();
    for (const [k, c] of Object.entries(s.cells)) {
      if (c.o !== t) continue;
      for (const nk of neighbours(k)) {
        const n = s.cells[nk];
        if (n && n.o !== t) out.add(nk);
      }
    }
    return [...out];
  }

  /** Une attaque de `force` soldats sur la case k. Renvoie ce qui s'est passé. */
  attack(k: string, t: number, force: number, by: string): { taken: boolean; stole: boolean; dmg: number; fell?: number } {
    const s = this.s;
    const c = s.cells[k]!;
    const prev = c.o;
    // Les remparts d'un château arrêtent ce qui dépasse
    const wall = c.k === "B" && force > WALL;
    if (c.k === "B") force = Math.min(force, WALL);
    if (force <= c.tr) {
      c.tr -= force;
      this.reroll(c);
      this.g.emit("hit", { by, c: k, d: force, t, ...(wall ? { w: 1 } : {}) });
      return { taken: false, stole: false, dmg: force };
    }
    const left = Math.max(1, force - c.tr);
    const was = c.k;
    c.o = t;
    c.tr = left;
    c.w = 0;
    if (was === "O") Object.assign(c, { k: "", b: "tour", lv: 1 });
    else if (c.b) c.lv = Math.max(1, c.lv - 1);
    let fell: number | undefined;
    if (was === "B") {
      c.k = "";
      fell = prev;
      this.fall(prev, t);
    }
    this.reroll(c);
    this.g.emit("cap", { by, c: [k], t, f: fell, p: prev, ...(was === "O" ? { post: 1 } : {}) });
    this.checkWin();
    return { taken: true, stole: prev >= 0, dmg: force, fell };
  }

  /** Un château est tombé : l'équipe est éliminée, ses joueurs rejoignent ses vainqueurs, ses cases deviennent libres. */
  private fall(team: number, by: number): void {
    const s = this.s;
    if (!s.out.includes(team)) s.out.push(team);
    for (const c of Object.values(s.cells)) if (c.o === team) Object.assign(c, { o: -1, tr: Math.min(c.tr, 2), b: "", lv: 0, w: 0 });
    // Contre les seigneurs, un joueur dont le château tombe a perdu (il ne rejoint pas un bot)
    if (!s.bots.length) for (const p of Object.values(s.pl)) if (p.t === team) p.t = by;
    this.lastFall = by;
    this.ctx.say("conq.fall", { t: team, b: by });
  }

  private checkWin(): void {
    if (this.ended) return;
    const s = this.s;
    const alive = s.pts.map((_, t) => t).filter((t) => !s.out.includes(t));
    if (alive.length === 1) return this.over("kingdom", alive[0]);
    // Plus aucun joueur debout contre les seigneurs : c'est perdu
    if (s.bots.length && alive.every((t) => s.bots.includes(t))) return this.over("kingdom", this.lastFall ?? alive[0]);
    const owners = new Set(Object.values(s.cells).map((c) => c.o));
    if (owners.size === 1 && !owners.has(-1)) this.over("all", [...owners][0]);
  }

  submit(sid: string, word: string, valid: boolean): void {
    const g = this.g;
    const s = this.s;
    const p = s.pl[sid];
    if (!p || this.ended) return;
    if (!valid || !word) return void g.emit("nope", { w: word, r: "inv" }, { to: sid });
    const lang = langOf(g, sid);
    if (this.ctx.used(lang, word)) return void g.emit("nope", { w: word, r: "used" }, { to: sid });
    const len = [...word].length;
    const force = forceOf(word);
    // Attaque : les cases voisines dont la syllabe est dans le mot (les plus précieuses d'abord)
    const value = (k: string) => {
      const c = s.cells[k]!;
      return (c.k === "B" ? 80 : c.k === "O" ? 50 : c.k === "g" ? 40 : 0) + (c.o >= 0 ? 20 : 0) - c.tr;
    };
    const matching = this.reachable(p.t).filter((k) => contains(word, s.cells[k]!.s[lang] ?? ""));
    // Un château pas encore assiégé : on dit au joueur ce qu'il lui manque
    const locked = matching.filter((k) => s.cells[k]!.k === "B" && !this.canSiege(k, p.t));
    const targets = matching.filter((k) => !locked.includes(k)).sort((a, b) => value(b) - value(a));
    let pts = 0;
    let done = 0;
    for (const k of targets.slice(0, 2)) {
      const kind = s.cells[k]!.k;
      // La deuxième case touchée par le même mot reçoit moitié moins
      const r = this.attack(k, p.t, done ? Math.max(1, Math.floor(force / 2)) : force, sid);
      done += 1;
      pts += 4 + r.dmg;
      if (kind === "B") (p.siege += 1), (pts += 10);
      if (r.taken) {
        p.cap += 1;
        pts += 10 + (kind === "O" ? 40 : kind === "g" ? 30 : kind === "B" ? 150 : 0);
        if (r.stole) (p.steal += 1), (pts += 15);
      }
      if (this.ended) break;
    }
    // Renfort : une de mes cases dont la syllabe est dans le mot (au front d'abord)
    if (!done && !locked.length) {
      const front = new Set(this.reachable(p.t).flatMap((k) => neighbours(k)));
      const mine = Object.entries(s.cells)
        .filter(([, c]) => c.o === p.t && contains(word, c.s[lang] ?? ""))
        .sort((a, b) => Number(front.has(b[0])) - Number(front.has(a[0])));
      const hit = mine[0];
      if (hit) {
        const [k, c] = hit;
        c.tr = Math.min(maxTroops(c), c.tr + Math.ceil(force * 0.75));
        done = 1;
        p.fort += 1;
        pts += 3 + Math.floor(force / 2);
        if (c.k !== "B" && c.lv < MAX_LV && !this.pending.has(k)) {
          c.w += 1;
          if (c.w >= UP_EVERY) this.offer(sid, k, c);
        }
        this.reroll(c);
        g.view(sid).last = k;
        g.emit("fort", { by: sid, c: k, t: p.t });
      }
    }
    if (!done && locked.length) {
      const k = locked[0]!;
      return void g.emit("nope", { w: word, r: "siege", c: k, n: this.besiegedBy(k)[p.t] ?? 0, need: SIEGE_NEED }, { to: sid });
    }
    if (!done) return void g.emit("nope", { w: word, r: "far" }, { to: sid });
    this.ctx.use(lang, word);
    p.sc += pts;
    const v = g.view(sid);
    v.words = (v.words ?? 0) + 1;
    if (!v.best || len > [...v.best].length) v.best = word;
  }

  /** 5 mots résolus sur une case : le joueur choisit son amélioration. */
  private offer(sid: string, k: string, c: Cell): void {
    c.w = 0;
    const others = BUILDINGS.filter((b) => b !== c.b);
    shuffle(others);
    const opts: Building[] = c.b ? [c.b, ...others.slice(0, 2)] : others.slice(0, 3);
    this.pending.set(k, { sid, opts, until: this.g.now() + UP_MS });
    const v = this.g.view(sid);
    v.up = { c: k, o: opts, lv: c.lv, b: c.b, until: this.g.now() + UP_MS };
  }

  /** Choix d'une amélioration (même bâtiment : un niveau de plus ; autre : niveau 1). */
  upgrade(sid: string, k: string, i: number): void {
    const u = this.pending.get(k);
    const c = this.s.cells[k];
    if (!u || !c || u.sid !== sid) return;
    this.pending.delete(k);
    const v = this.g.players.has(sid) ? this.g.view(sid) : null;
    if (v?.up?.c === k) delete v.up;
    if (c.o !== this.s.pl[sid]?.t) return;
    const b = u.opts[Math.max(0, Math.min(u.opts.length - 1, i))]!;
    c.lv = b === c.b ? Math.min(MAX_LV, c.lv + 1) : Math.max(1, Math.min(MAX_LV, c.lv + 1));
    c.b = b;
    c.tr = Math.min(maxTroops(c), c.tr + 3);
    this.reroll(c);
    this.s.pl[sid]!.sc += 20;
    this.g.emit("up", { by: sid, c: k, b, lv: c.lv });
  }

  input(sid: string, name: string, data: unknown): void {
    if (name !== "up" || typeof data !== "number") return;
    const v = this.g.view(sid);
    if (v.up) this.upgrade(sid, v.up.c, data);
  }

  /** Le tour d'un seigneur (équipe t), selon sa personnalité. */
  private aiMove(t: number): void {
    const s = this.s;
    if (this.ended || s.out.includes(t) || this.held()) return;
    const lord = LORDS[s.lords[t] ?? "brick"];
    const by = `lord:${t}`;
    const [a, b] = AI_FORCE[this.ctx.diff];
    const force = a + Math.floor(Math.random() * (b - a + 1));
    const castles = Object.entries(s.cells).filter(([, c]) => c.k === "B" && c.o >= 0 && c.o !== t).map(([k]) => k);
    // Les seigneurs visent d'abord les joueurs
    const humanTeams = new Set(Object.values(s.pl).map((p) => p.t));
    const nearCastle = new Set(castles.flatMap((k) => neighbours(k)));
    const nearHuman = new Set(castles.filter((k) => humanTeams.has(s.cells[k]!.o)).flatMap((k) => neighbours(k)));
    const targets = this.reachable(t).filter((k) => s.cells[k]!.k !== "B" || this.canSiege(k, t));
    if (!targets.length) return;
    const siege = targets.find((k) => s.cells[k]!.k === "B");
    if (siege && Math.random() < lord.siege) return void this.attack(siege, t, force, by);
    const cost = (k: string) => {
      const c = s.cells[k]!;
      return (c.tr < force ? 0 : 50) + c.tr + Math.random() * 3 - (nearCastle.has(k) ? lord.near : 0) - (nearHuman.has(k) ? 3 : 0) - (c.k === "O" ? lord.post : 0) - (humanTeams.has(c.o) ? 2 : 0);
    };
    targets.sort((x, y) => cost(x) - cost(y));
    const k = targets[0]!;
    if (Math.random() < lord.fort) {
      // Renfort de son front (Lady Quill surtout), avec améliorations
      const mine = Object.entries(s.cells).filter(([mk, c]) => c.o === t && c.k !== "B" && neighbours(mk).some((nk) => s.cells[nk] && s.cells[nk]!.o !== t));
      const pick = mine.length ? rnd(mine) : null;
      if (pick) {
        const [mk, c] = pick;
        c.tr = Math.min(maxTroops(c), c.tr + force);
        if (c.lv < MAX_LV && ++c.w >= UP_EVERY) Object.assign(c, { w: 0, b: c.b || rnd(BUILDINGS), lv: c.lv + 1 });
        this.reroll(c);
        this.g.emit("fort", { by, c: mk, t });
        return;
      }
    }
    this.attack(k, t, force, by);
  }

  private over(why: "time" | "kingdom" | "all", forced?: number): void {
    if (this.ended) return;
    this.ended = true;
    const s = this.s;
    const order = s.pts.map((p, t) => ({ p, t, alive: !s.out.includes(t) })).sort((a, b) => Number(b.alive) - Number(a.alive) || b.p - a.p);
    const winner = forced ?? order[0]!.t;
    const teamRank = new Map(order.map((x, i) => [x.t, x.t === winner ? -1 : i]));
    const pts: Record<string, number> = {};
    for (const [sid, p] of Object.entries(s.pl)) pts[sid] = p.sc + (p.t === winner ? 300 : 0);
    const rank = Object.keys(s.pl).sort((a, b) => teamRank.get(s.pl[a]!.t)! - teamRank.get(s.pl[b]!.t)! || pts[b]! - pts[a]!);
    const titles: Array<{ k: string; sid: string; v?: number }> = [];
    const stats = [["t.cap", (p: ConqPlayer) => p.cap], ["t.steal", (p: ConqPlayer) => p.steal], ["t.fort", (p: ConqPlayer) => p.fort], ["t.siege", (p: ConqPlayer) => p.siege]] as const;
    for (const [k, f] of stats) {
      const e = Object.entries(s.pl).sort((a, b) => f(b[1]) - f(a[1]))[0];
      if (e && f(e[1]) > 0) titles.push({ k, sid: e[0], v: f(e[1]) });
    }
    const humans = new Set(Object.values(s.pl).map((p) => p.t));
    this.ctx.say(s.bots.length ? (humans.has(winner) ? "conq.ailose" : "conq.aiwin") : why === "time" ? "conq.end" : why === "all" ? "conq.allwin" : "conq.kingwin", { t: winner });
    this.ctx.finish({ rank, pts, titles, win: winner, why, team: s.pts[winner] });
  }
}

/** Distance (en cases) entre deux hexagones. */
export function dist(a: string, b: string): number {
  const [q1, r1] = parse(a);
  const [q2, r2] = parse(b);
  return (Math.abs(q1 - q2) + Math.abs(r1 - r2) + Math.abs(q1 + r1 - q2 - r2)) / 2;
}

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
