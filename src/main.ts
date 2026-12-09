/**
 * Wordhold : le bot Word Bomb qui fait tourner ce mode de jeu, et rien d'autre.
 * Les hôtes le choisissent dans les réglages de leur salle (mode App). Il ne s'assoit dans
 * aucune salle et ne parle pas : il fait tourner les parties et envoie l'écran (client/).
 */
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { WordBomb, WordBombError } from "@wordbombio/sdk";
import { Supply } from "./game/supply.js";
import { RecordBook, startWordhold } from "./game/table.js";

const log = (m: string) => console.log(`${new Date().toLocaleString("fr-FR", { timeZone: process.env.BOT_TIMEZONE ?? "Europe/Paris" })} ${m}`);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const key = (process.env.WORDBOMB_KEY ?? "").trim();
if (!key) {
  log("Il manque la clé du bot : colle-la dans .env (WORDBOMB_KEY=...) puis relance.");
  process.exit(1);
}
const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL("../data", import.meta.url));
/** Comptes dont le pseudo ne s'affiche jamais dans les records (séparés par des virgules). */
const privateIds = new Set((process.env.PRIVATE_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean));
/** Bots coupés par Word Bomb : on ne réessaie pas plus d'une fois toutes les 6 heures. */
const offWaitMs = Math.max(1, Number(process.env.BOTS_OFF_RETRY_HOURS ?? 6)) * 3_600_000;

async function connect(): Promise<WordBomb> {
  for (;;) {
    try {
      return await WordBomb.connect({ key, target: (process.env.WORDBOMB_TARGET as "prod") ?? "prod", language: process.env.WORDBOMB_LANGUAGE ?? "fr-FR" });
    } catch (e) {
      if (!(e instanceof WordBombError) || e.code !== "BOTS_DISABLED") throw e;
      log(`Les applications sont coupées par Word Bomb : nouvel essai dans ${Math.round(offWaitMs / 3_600_000)} h.`);
      await sleep(offWaitMs);
    }
  }
}

const bot = await connect();
if (!bot.capabilities.mode) {
  log("Cette application n'a pas le Game mode activé : active-le sur sa page Settings (onglet Applications), puis relance.");
  process.exit(1);
}
const records = new RecordBook(join(dataDir, "records.json"));
const supply = new Supply(bot.words, async () => [], (m) => log(`syllabes : ${m}`));
startWordhold(bot as never, fileURLToPath(new URL("../client", import.meta.url)), {
  supply,
  records,
  log,
  hidden: (userId) => privateIds.has(userId),
});
log("Wordhold est prêt : les hôtes peuvent le choisir dans les réglages de leur salle (mode App).");

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(0));
