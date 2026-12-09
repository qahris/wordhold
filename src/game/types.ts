/**
 * Types partagés de Wordhold.
 * L'état public (State) est vu par tout le monde ; la vue (View) est privée à chaque joueur.
 * Les clés sont courtes : l'état part aux joueurs dix fois par seconde (en différences).
 */
import type { Supply } from "./supply.js";

export type Diff = "normal" | "dur" | "cauchemar";
export const DIFFS: Diff[] = ["normal", "dur", "cauchemar"];

/** Le minimum d'une partie Word Bomb, vu par le jeu (testable avec un faux). */
export interface ArenaPlayer {
  readonly sid: string;
  readonly userId: string;
  readonly name: string;
  readonly language: string;
  readonly spectating: boolean;
}
export interface Arena {
  readonly key: string;
  readonly started: boolean;
  readonly players: ReadonlyMap<string, ArenaPlayer>;
  state: State;
  view(sid: string, next?: View): View;
  emit(name: string, data?: unknown, opts?: { to?: string | string[] }): boolean;
  end(ranking: string[]): Promise<void>;
  now(): number;
  after(ms: number, fn: () => unknown): () => void;
  every(ms: number, fn: () => unknown): () => void;
  readonly signal: AbortSignal;
}

/** Une annonce (clé de texte traduite dans le jeu) et ses valeurs. */
export interface Line {
  k: string;
  v?: Record<string, string | number>;
  at: number;
}

export interface Result {
  /** Classement des sessions, meilleur d'abord. */
  rank: string[];
  pts: Record<string, number>;
  /** Titres de fin de partie (clé de texte → session). */
  titles: Array<{ k: string; sid: string; v?: number }>;
  /** Équipe gagnante. */
  win: number;
  /** Comment elle a gagné : château, toute l'île, ou aux points à la fin du temps. */
  why: "kingdom" | "all" | "time";
  team?: number;
  secs: number;
  record?: boolean;
}

export interface Best {
  score: number;
  name: string;
  at: number;
}

export interface State {
  v: number;
  phase: "lobby" | "vote" | "intro" | "play" | "over";
  diff: Diff;
  dvotes: Record<string, Diff>;
  /** Préparation en solo : nombre de seigneurs et seigneur choisi (« mix » = au hasard). */
  setup?: { foes: number; lord: string };
  /** Ce que chacun est en train de taper (affiché à son équipe). */
  ty: Record<string, string>;
  say: Line | null;
  /** Fin du vote ou de l'intro (horloge partagée). */
  go: number;
  t0: number;
  res: Result | null;
  /** Les 5 meilleurs scores. */
  rec: Best[];
  conq?: unknown;
}

export interface View {
  words?: number;
  best?: string;
  /** Amélioration à choisir (case, options, niveau actuel, bâtiment actuel, limite). */
  up?: { c: string; o: string[]; lv: number; b: string; until: number };
  /** Première partie : le tutoriel s'affiche. */
  tuto?: number;
  /** La dernière case que j'ai renforcée (pour la jauge d'amélioration). */
  last?: string;
}

export interface ModeContext {
  game: Arena;
  supply: Supply;
  diff: Diff;
  log(m: string): void;
  say(k: string, v?: Record<string, string | number>): void;
  used(lang: string, word: string): boolean;
  use(lang: string, word: string): void;
  finish(res: Omit<Result, "secs">): void;
  /** Seul : combien de seigneurs et lesquels (le reste au hasard). */
  setup?: { foes: number; lords: string[] };
}

export const seated = (g: Arena) => [...g.players.values()].filter((p) => !p.spectating);
export const langOf = (g: Arena, sid: string) => g.players.get(sid)?.language ?? "en-US";
export const rnd = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
