/**
 * Syllabes pour Wordhold, par langue et par difficulté (« palier »).
 * Elles viennent de l'API Words de Word Bomb (bot.words.syllables) et sont gardées en réserve,
 * réapprovisionnées en tâche de fond : un mode n'attend jamais. Si la réserve est vide (API
 * indisponible, quota du jour atteint), une petite liste de secours prend le relais.
 * Palier 1 = très facile (des milliers de mots), palier 5 = très dur (quelques dizaines).
 * Des syllabes « maudites » peuvent être ajoutées par le bot (Wordhold n'en utilise pas).
 */

export type Tier = 1 | 2 | 3 | 4 | 5;

/** Nombre de mots qui résolvent la syllabe, par palier. */
export const TIER_COUNTS: Record<Tier, [number, number]> = {
  1: [3000, 0],
  2: [800, 3000],
  3: [200, 800],
  4: [60, 200],
  5: [15, 60],
};

export interface SyllableSource {
  syllables(q: { language: string; kind: "contains"; count: [number, number]; n: number; length?: [number, number] }): Promise<Array<{ syllable: string; count: number }>>;
  /** Un mot au hasard (Mot mystère). */
  pick?(q: { language?: string; length?: [number, number]; common?: boolean; plain?: boolean; wordle?: boolean; category?: string }): Promise<string | null>;
  /** Les catégories de mots d'une langue. */
  info?(language?: string): Promise<{ categories: Array<{ id: string; size: number }> }>;
}

/** Secours, si l'API ne répond pas : syllabes très courantes. */
const FALLBACK: Record<string, string[]> = {
  fr: ["AN", "ON", "EN", "RE", "TE", "ER", "LE", "ES", "OU", "IN", "CH", "TR", "AI", "IS", "IT", "ME", "NE", "SE", "RA", "TI", "AR", "IE", "ENT", "ION", "QUE"],
  en: ["ER", "IN", "ON", "AN", "RE", "ST", "TE", "ES", "AT", "EN", "OR", "TI", "AR", "LE", "ING", "ION", "ED", "AL", "RA", "IT"],
  es: ["AR", "EN", "OS", "AS", "ER", "RA", "TE", "DO", "CI", "ES", "AN", "IO", "OR", "RE", "TA", "CA", "LA", "NO", "ON", "AD"],
  pt: ["AR", "OS", "AS", "EN", "RA", "DO", "ER", "TE", "ES", "CO", "RE", "AN", "OR", "DE", "TA", "CA", "AO", "ME", "IR", "SE"],
  de: ["EN", "ER", "CH", "EI", "IN", "TE", "UN", "ST", "IE", "GE", "RE", "AN", "DE", "SCH", "BE", "UNG", "AU", "LE", "NE", "ES"],
  it: ["RE", "AR", "ER", "TO", "TA", "NE", "AN", "RI", "ON", "CO", "IN", "AT", "TE", "RA", "NO", "ZI", "LA", "DI", "TI", "SA"],
};
const fallbackFor = (lang: string) => FALLBACK[lang.slice(0, 2).toLowerCase()] ?? ["A", "E", "I", "O"];

/** Mot et syllabe comparés sans accents et en majuscules. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "").toUpperCase();
}
export function contains(word: string, syllable: string): boolean {
  return !!syllable && (word.toUpperCase().includes(syllable.toUpperCase()) || fold(word).includes(fold(syllable)));
}

export class Supply {
  private readonly pools = new Map<string, string[]>();
  private readonly filling = new Set<string>();
  private readonly cursedCache = new Map<string, { at: number; list: string[] }>();
  private failures = 0;
  private pausedUntil = 0;

  constructor(
    private readonly source: SyllableSource,
    private readonly cursedOf: (language: string) => Promise<string[]> = async () => [],
    private readonly log: (m: string) => void = () => {},
  ) {}

  private key(lang: string, tier: Tier): string {
    return `${lang}|${tier}`;
  }

  /** Remplit les réserves d'une langue (au début d'une partie). */
  async prepare(languages: Iterable<string>, tiers: Tier[] = [1, 2, 3, 4]): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const l of new Set(languages)) {
      for (const t of tiers) jobs.push(this.refill(l, t));
      jobs.push(this.loadCursed(l));
    }
    await Promise.all(jobs);
  }

  /**
   * Remplit les réserves jusqu'à `min` syllabes par palier (une grande île en demande beaucoup
   * d'un coup). Au plus 6 appels par palier et par langue.
   */
  async stock(languages: Iterable<string>, need: Partial<Record<Tier, number>>): Promise<void> {
    for (const l of new Set(languages))
      for (const [t, min] of Object.entries(need) as unknown as Array<[Tier, number]>) {
        const tier = Number(t) as Tier;
        for (let i = 0; i < 6 && (this.pools.get(this.key(l, tier))?.length ?? 0) < min; i++) await this.refill(l, tier);
      }
  }
  /** Syllabes en réserve (pour les tests). */
  size(lang: string, tier: Tier): number {
    return this.pools.get(this.key(lang, tier))?.length ?? 0;
  }

  private async refill(lang: string, tier: Tier): Promise<void> {
    const k = this.key(lang, tier);
    if (this.filling.has(k) || Date.now() < this.pausedUntil) return;
    this.filling.add(k);
    try {
      const rolls = await this.source.syllables({ language: lang, kind: "contains", count: TIER_COUNTS[tier], n: 32, length: tier >= 4 ? [2, 4] : [2, 3] });
      const pool = this.pools.get(k) ?? [];
      for (const r of rolls) if (/^\p{L}{1,4}$/u.test(r.syllable) && !pool.includes(r.syllable.toUpperCase())) pool.push(r.syllable.toUpperCase());
      shuffle(pool);
      this.pools.set(k, pool);
      this.failures = 0;
    } catch (e) {
      this.failures += 1;
      // L'API refuse (quota, panne) : on souffle un peu au lieu d'insister
      if (this.failures >= 3) this.pausedUntil = Date.now() + 5 * 60_000;
      this.log(`syllabes ${lang} palier ${tier} : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.filling.delete(k);
    }
  }

  private async loadCursed(lang: string): Promise<void> {
    const c = this.cursedCache.get(lang);
    if (c && Date.now() - c.at < 30 * 60_000) return;
    const list = await this.cursedOf(lang).catch(() => []);
    this.cursedCache.set(lang, { at: Date.now(), list: list.map((s) => s.toUpperCase()) });
  }

  /** Une syllabe tout de suite (jamais d'attente), en évitant celles de `avoid`. */
  take(lang: string, tier: Tier, avoid: Set<string> = new Set()): string {
    for (let t = tier; t >= 1; t--) {
      const k = this.key(lang, t as Tier);
      const pool = this.pools.get(k) ?? [];
      if (pool.length < 10) void this.refill(lang, t as Tier);
      const i = pool.findIndex((s) => !avoid.has(s));
      if (i >= 0) {
        const [s] = pool.splice(i, 1);
        return s!;
      }
    }
    // Réserve vide (grande île) : une syllabe un peu plus dure plutôt qu'un doublon
    for (let t = tier + 1; t <= 5; t++) {
      const pool = this.pools.get(this.key(lang, t as Tier)) ?? [];
      const i = pool.findIndex((s) => !avoid.has(s));
      if (i >= 0) return pool.splice(i, 1)[0]!;
    }
    const fb = fallbackFor(lang).filter((s) => !avoid.has(s));
    const list = fb.length ? fb : fallbackFor(lang);
    return list[Math.floor(Math.random() * list.length)]!;
  }

  /** Un mot de `len` lettres pour le Mot mystère (sans accent ni tiret), ou null. */
  async secret(lang: string, len = 5): Promise<string | null> {
    if (!this.source.pick) return null;
    for (const q of [{ wordle: true }, { common: true }, {}]) {
      try {
        const w = await this.source.pick({ language: lang, length: [len, len], plain: true, ...q });
        if (w && [...fold(w)].length === len && /^\p{L}+$/u.test(fold(w))) return fold(w);
      } catch {}
    }
    return null;
  }

  private cats = new Map<string, { at: number; list: Array<{ id: string; size: number }> }>();
  /** Les catégories de mots assez grandes d'une langue (gardées 6 h). */
  async categories(lang: string): Promise<Array<{ id: string; size: number }>> {
    const c = this.cats.get(lang);
    if (c && Date.now() - c.at < 6 * 3_600_000) return c.list;
    if (!this.source.info) return [];
    try {
      const list = (await this.source.info(lang)).categories.filter((x) => x.size >= 150);
      this.cats.set(lang, { at: Date.now(), list });
      return list;
    } catch {
      return [];
    }
  }

  /** Une syllabe maudite pour cette langue, ou null s'il n'en a pas. */
  cursed(lang: string, avoid: Set<string> = new Set()): string | null {
    const list = (this.cursedCache.get(lang)?.list ?? []).filter((s) => !avoid.has(s));
    if (!list.length) {
      void this.loadCursed(lang);
      return null;
    }
    return list[Math.floor(Math.random() * list.length)]!;
  }
}

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
