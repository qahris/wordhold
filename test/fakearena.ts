import type { Arena, ArenaPlayer, State, View } from "../src/game/types.js";

export class Fake implements Arena {
  key = "TEST";
  started = false;
  players = new Map<string, ArenaPlayer>();
  state = {} as State;
  views = new Map<string, View>();
  events: Array<{ name: string; data: unknown; to?: unknown }> = [];
  ended: string[] | null = null;
  clock = 1_000_000;
  timers: Array<{ at: number; fn: () => unknown; every?: number; dead?: boolean }> = [];
  signal = new AbortController().signal;
  view(sid: string, next?: View) {
    if (next) this.views.set(sid, next);
    if (!this.views.has(sid)) this.views.set(sid, {});
    return this.views.get(sid)!;
  }
  emit(name: string, data?: unknown, opts?: { to?: string | string[] }) {
    this.events.push({ name, data, to: opts?.to });
    return true;
  }
  async end(r: string[]) {
    this.ended = r;
  }
  now() {
    return this.clock;
  }
  after(ms: number, fn: () => unknown) {
    const t = { at: this.clock + ms, fn };
    this.timers.push(t);
    return () => void ((t as { dead?: boolean }).dead = true);
  }
  every(ms: number, fn: () => unknown) {
    const t = { at: this.clock + ms, fn, every: ms };
    this.timers.push(t);
    return () => void ((t as { dead?: boolean }).dead = true);
  }
  advance(ms: number) {
    const target = this.clock + ms;
    for (;;) {
      const due = this.timers.filter((t) => !t.dead && t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.clock = due.at;
      if (due.every) due.at += due.every;
      else due.dead = true;
      due.fn();
    }
    this.clock = target;
  }
  add(sid: string, name: string, language = "fr-FR") {
    this.players.set(sid, { sid, userId: `u${sid}`, name, language, spectating: false });
  }
}

