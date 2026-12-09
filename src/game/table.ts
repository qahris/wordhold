/**
 * Une salle qui joue à Wordhold : accueil, préparation en solo (adversaires, difficulté), intro,
 * partie, fin et records. Les règles sont dans conquest.ts ; l'écran (le client) est dans client/.
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Conquest, radiusFor } from "./conquest.js";
import type { Supply } from "./supply.js";
import { DIFFS, rnd, seated, type Arena, type Best, type Diff, type ModeContext, type Result, type State } from "./types.js";

const INTRO_MS = 4000;
/** Préparation en solo (adversaires, difficulté) : 30 s au plus, « C'est parti » la termine. */
const VOTE_MS = 30_000;
const LORD_CHOICES = ["mix", "brick", "quill", "ink"];
/** Combien de joueurs on retient comme « a déjà vu le tutoriel ». */
const TUTO_KEEP = 20_000;

/** Records et joueurs qui ont déjà fait le tutoriel (le jeu ne peut rien garder dans le navigateur). */
export class RecordBook {
  data: { best: Best[]; tuto: string[] } = { best: [], tuto: [] };
  private tutoSet = new Set<string>();
  private saving = Promise.resolve();
  constructor(private readonly file: string | null) {
    if (file && existsSync(file)) {
      try {
        Object.assign(this.data, JSON.parse(readFileSync(file, "utf8")));
      } catch {}
    }
    this.tutoSet = new Set(this.data.tuto);
  }
  top(): Best[] {
    return this.data.best.slice(0, 5);
  }
  /** Enregistre le meilleur joueur de la partie ; renvoie true si c'est un record. */
  add(score: number, name: string): boolean {
    const d = this.data;
    const record = !d.best.length || score > d.best[0]!.score;
    d.best.push({ score, name, at: Date.now() });
    d.best = d.best.sort((a, b) => b.score - a.score).slice(0, 20);
    this.save();
    return record;
  }
  knows(userId: string): boolean {
    return this.tutoSet.has(userId);
  }
  learned(userId: string): void {
    if (!userId || this.tutoSet.has(userId)) return;
    this.tutoSet.add(userId);
    this.data.tuto.push(userId);
    if (this.data.tuto.length > TUTO_KEEP) this.data.tuto.splice(0, this.data.tuto.length - TUTO_KEEP);
    this.tutoSet = new Set(this.data.tuto);
    this.save();
  }
  private save(): void {
    const file = this.file;
    if (!file) return;
    const body = JSON.stringify(this.data);
    this.saving = this.saving
      .then(async () => {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, body);
        await rename(`${file}.tmp`, file);
      })
      .catch(() => {});
  }
}

export interface TableDeps {
  supply: Supply;
  records: RecordBook;
  log(m: string): void;
  /** Un compte dont le pseudo ne doit jamais s'afficher dans les records. */
  hidden?(userId: string): boolean;
}

export class Table {
  mode: Conquest | null = null;
  private usedWords = new Map<string, Set<string>>();
  private typingAt = new Map<string, number>();

  constructor(
    readonly game: Arena,
    private readonly deps: TableDeps,
    resumed: boolean,
  ) {
    const g = game;
    if (!resumed || !g.started || !g.state || (g.state as Partial<State>).v !== 2) {
      g.state = { v: 2, phase: "lobby", diff: "normal", dvotes: {}, ty: {}, say: null, go: 0, t0: 0, res: null, rec: deps.records.top() };
    }
  }

  private ctx(diff: Diff): ModeContext {
    const su = this.game.state.setup;
    return {
      setup: su ? { foes: su.foes, lords: su.lord === "mix" ? [] : [su.lord] } : undefined,
      game: this.game,
      supply: this.deps.supply,
      diff,
      log: this.deps.log,
      say: (k, v) => {
        this.game.state.say = { k, ...(v ? { v } : {}), at: this.game.now() };
      },
      used: (lang, word) => this.usedWords.get(lang)?.has(word.toUpperCase()) ?? false,
      use: (lang, word) => {
        const set = this.usedWords.get(lang) ?? new Set<string>();
        set.add(word.toUpperCase());
        this.usedWords.set(lang, set);
      },
      finish: (res) => this.finish(res),
    };
  }

  static tally<T extends string>(votes: Record<string, T>, valid: readonly T[], fallback: T): T {
    const count = new Map<T, number>();
    for (const v of Object.values(votes)) if (valid.includes(v)) count.set(v, (count.get(v) ?? 0) + 1);
    if (!count.size) return fallback;
    const max = Math.max(...count.values());
    return rnd([...count.entries()].filter(([, n]) => n === max).map(([v]) => v));
  }

  /** Un joueur qui n'a jamais fait le tutoriel le voit à sa première partie. */
  private tutoFor(sid: string): void {
    const p = this.game.players.get(sid);
    if (!p || p.spectating) return;
    const v = this.game.view(sid);
    if (!this.deps.records.knows(p.userId)) v.tuto = 1;
  }

  onJoin(sid: string): void {
    const ph = this.game.state.phase;
    if (ph === "play" || ph === "intro") {
      this.mode?.join(sid);
      this.tutoFor(sid);
    }
  }

  onLeave(sid: string): void {
    const st = this.game.state;
    delete st.dvotes[sid];
    delete st.ty[sid];
    this.mode?.leave(sid);
  }

  onChange(sid: string): void {
    const p = this.game.players.get(sid);
    if (!p) return;
    if (p.spectating) this.mode?.leave(sid);
    else this.onJoin(sid);
  }

  onInput(sid: string, name: string, data: unknown): void {
    const st = this.game.state;
    if (name === "diff" && typeof data === "string" && (DIFFS as string[]).includes(data) && (st.phase === "vote" || st.phase === "lobby")) {
      st.dvotes[sid] = data as Diff;
      return;
    }
    // Préparation en solo : nombre de seigneurs, lequel, et « c'est parti »
    if (st.phase === "vote" && st.setup) {
      if (name === "foes" && typeof data === "number" && data >= 1 && data <= 3) return void (st.setup.foes = Math.round(data));
      if (name === "lord" && typeof data === "string" && LORD_CHOICES.includes(data)) return void (st.setup.lord = data);
      if (name === "ready") {
        if (st.go - this.game.now() > 1200) {
          st.go = this.game.now() + 800;
          this.game.after(800, () => this.launch());
        }
        return;
      }
    }
    if (name === "tuto") {
      // Tutoriel lu (ou passé) : on ne le remontre plus à ce compte
      const p = this.game.players.get(sid);
      delete this.game.view(sid).tuto;
      if (p) this.deps.records.learned(p.userId);
      return;
    }
    if (name === "type") {
      // Ce qu'il tape, montré à son équipe (10 fois par seconde au plus)
      const now = Date.now();
      if (now - (this.typingAt.get(sid) ?? 0) < 90) return;
      this.typingAt.set(sid, now);
      const t = typeof data === "string" ? data.slice(0, 24) : "";
      if (t) st.ty[sid] = t;
      else delete st.ty[sid];
      return;
    }
    if (st.phase === "play") this.mode?.input(sid, name, data);
  }

  onSubmit(sid: string, word: string, valid: boolean): void {
    const st = this.game.state;
    delete st.ty[sid];
    if (st.phase !== "play" || !this.mode) return void this.game.emit("nope", { w: word, r: "wait" }, { to: sid });
    try {
      this.mode.submit(sid, word, valid);
    } catch (e) {
      this.deps.log(`partie ${this.game.key} : ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  onStart(): void {
    const g = this.game;
    const st = g.state;
    // Reprise en pleine partie (le bot a redémarré) : on reprend là où on en était
    if ((st.phase === "play" || st.phase === "intro") && st.conq) {
      this.mode = new Conquest(this.ctx(st.diff));
      if (st.phase === "intro") g.after(Math.max(0, st.go - g.now()), () => this.play());
      else this.mode.start();
      return;
    }
    if (st.phase === "vote") {
      g.after(Math.max(0, st.go - g.now()), () => this.launch());
      return;
    }
    Object.assign(st, { res: null, ty: {}, conq: undefined, setup: undefined });
    const humans = seated(g);
    // Une grande île : beaucoup de syllabes d'un coup (pendant le vote et l'intro)
    const cells = 3 * radiusFor(humans.length) * (radiusFor(humans.length) + 1) + 1;
    void this.deps.supply.stock(humans.map((p) => p.language), { 1: Math.ceil(cells * 0.8), 2: Math.ceil(cells * 0.35), 3: 24, 4: 12 }).catch(() => {});
    // À plusieurs, la difficulté ne sert à rien (pas de seigneurs) : on lance tout de suite
    if (humans.length > 1) return this.launch();
    Object.assign(st, { phase: "vote", go: g.now() + VOTE_MS, setup: { foes: 1, lord: "mix" } });
    st.say = { k: "vote.say", at: g.now() };
    g.after(VOTE_MS, () => this.launch());
  }

  private launch(): void {
    const g = this.game;
    const st = g.state;
    if (st.phase !== "vote" && st.phase !== "lobby") return;
    const humans = seated(g);
    const diff = Table.tally(st.dvotes, DIFFS, "normal");
    this.mode = new Conquest(this.ctx(diff));
    this.usedWords.clear();
    Object.assign(st, { phase: "intro", diff, res: null, go: g.now() + INTRO_MS, t0: 0, ty: {}, conq: undefined });
    st.say = { k: "conq.pre", at: g.now() };
    for (const p of humans) this.tutoFor(p.sid);
    void this.deps.supply.prepare(humans.map((p) => p.language), this.mode.tiers).catch(() => {});
    g.after(INTRO_MS, () => this.play());
    this.deps.log(`partie ${g.key} : ${diff}, ${humans.length} joueur(s)`);
  }

  private play(): void {
    const st = this.game.state;
    if (!this.mode || st.phase !== "intro") return;
    st.phase = "play";
    st.t0 = this.game.now();
    this.mode.start();
  }

  onStop(): void {
    const st = this.game.state;
    if (st.phase !== "over") st.phase = "lobby";
    this.mode = null;
    st.ty = {};
    st.rec = this.deps.records.top();
  }

  private finish(r: Omit<Result, "secs">): void {
    const g = this.game;
    const st = g.state;
    if (st.phase === "over") return;
    const res: Result = { ...r, secs: Math.round((g.now() - st.t0) / 1000) };
    const best = res.rank[0];
    const p = best ? g.players.get(best) : undefined;
    // Les records restent affichés à tout le monde : jamais de pseudo privé dedans
    if (p) res.record = this.deps.records.add(res.pts[best!] ?? 0, this.deps.hidden?.(p.userId) ? "???" : p.name);
    st.res = res;
    st.phase = "over";
    st.rec = this.deps.records.top();
    this.deps.log(`partie ${g.key} terminée (${res.why}) en ${res.secs} s`);
    const ranking = res.rank.filter((sid) => g.players.has(sid)).slice(0, 64);
    const signal = g.signal;
    const end = (tries: number) => {
      g.end(ranking).catch(() => {
        if (!signal.aborted && tries < 5) setTimeout(() => end(tries + 1), 3000);
      });
    };
    // Quelques secondes pour voir le dernier coup avant l'écran de Word Bomb
    setTimeout(() => end(0), 2500);
  }
}

type Handler = (game: never) => unknown;
/** Branche le jeu sur bot.mode. */
export function startWordhold(
  bot: { mode(def: { client: string | URL; watch?: boolean; syncMs?: number }, handler: Handler): void },
  client: string,
  deps: TableDeps,
): Map<string, Table> {
  const tables = new Map<string, Table>();
  bot.mode({ client, watch: false, syncMs: 100 }, ((game: Arena & { key: string; resumed: boolean; on: (e: string, fn: (p: never) => unknown) => () => void }) => {
    const t = new Table(game, deps, game.resumed);
    tables.set(game.key, t);
    game.on("join", (({ player }: { player: { sid: string } }) => t.onJoin(player.sid)) as never);
    game.on("leave", (({ player }: { player: { sid: string } }) => t.onLeave(player.sid)) as never);
    game.on("change", (({ player }: { player: { sid: string } }) => t.onChange(player.sid)) as never);
    game.on("input", (({ player, name, data }: { player: { sid: string }; name: string; data: unknown }) => t.onInput(player.sid, name, data)) as never);
    game.on("submit", (({ player, word, valid }: { player: { sid: string }; word: string; valid: boolean }) => t.onSubmit(player.sid, word, valid)) as never);
    game.on("start", (() => t.onStart()) as never);
    game.on("stop", (() => t.onStop()) as never);
    game.on("close", (() => tables.delete(game.key)) as never);
  }) as Handler);
  return tables;
}
