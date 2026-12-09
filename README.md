<p align="center"><img src="docs/img/banner.png" alt="Wordhold" width="720"></p>

# Wordhold

**A 3D hex-conquest game mode for [Word Bomb](https://wordbomb.io), and a complete, working example of how to build your own Word Bomb game mode with the official SDK.**

Every tile of a hex island holds a syllable. Type a word that contains the syllable of a tile next to your territory, and your soldiers march in to take it. Surround the enemy castle, break its walls, and conquer the island.

<p align="center">
  <img src="docs/img/setup.png" width="32%" alt="Solo setup: pick your opponents">
  <img src="docs/img/tutorial.png" width="32%" alt="First-game tutorial">
  <img src="docs/img/siege.png" width="32%" alt="Sieging the enemy castle">
</p>

🎬 [Watch the 49-second presentation video](docs/media/wordhold-presentation.mp4)

## Why this repository exists

Word Bomb lets anyone ship a whole game mode: hosts pick **App mode** in their room settings, your process runs the rules, and your own web client draws the game in every player's browser. This repository is a full, real game built that way. Read it, copy from it, or fork it as a starting point.

What you will find here:

| Topic | Where |
| --- | --- |
| A server-authoritative game loop on top of `bot.mode` (state, private views, events, inputs) | `src/game/table.ts`, `src/game/conquest.ts` |
| Keeping state small and diff-friendly under the SDK's bandwidth limits | `src/game/types.ts`, [the guide](docs/GUIDE.md#3-state-views-and-events) |
| Syllables from the Words API, by difficulty tier, with a reserve that never blocks | `src/game/supply.ts` |
| Solo play against bots with personalities (no human opponent needed) | `aiMove()` in `src/game/conquest.ts` |
| A first-game tutorial remembered on the server (the client sandbox has no storage) | `src/game/table.ts`, `client-src/tuto.js` |
| A 3D client in three.js that stays light on phones: instancing, toon shading, ink outlines, quality tiers | `client-src/` |
| Testing the client **without Word Bomb**: a fake `wb` runtime that runs the real rules in the browser | `tools/preview/` |
| Unit tests with a fake game room, and a balancing simulator | `test/`, `tools/tune.ts` |
| Filming a frame-perfect trailer of a WebGL game with a controlled clock | `tools/video/` |
| Deploying as a systemd service on a small Linux box (512 MB is enough) | `deploy/` |

👉 **Start with [docs/GUIDE.md](docs/GUIDE.md)**: it walks through every decision, the SDK constraints that matter, and the mistakes worth avoiding.

## The game

- **Take tiles.** Gold-ringed tiles touch your territory. Type a word containing their syllable: it sends *length − 3* soldiers (2 to 8). Beat the tile's defenders to take it; otherwise you kill some and its syllable gets easier.
- **Build.** A word with one of *your* tiles' syllables reinforces it. After 5 reinforcements on the same tile, choose a tower (shoots), barracks (recruits), mine (points) or wall (more defenders).
- **Outposts.** Neutral white towers guard the map, shoot your tiles and rebuild themselves. Take one and it becomes your tower.
- **Castles.** You can only hit a castle once you **besiege** it (hold 3 of its 6 neighbours). Its walls let at most 4 soldiers through per word, it shoots back and it rebuilds.
- **Win** by destroying the enemy castles, taking the whole island, or having the most points after 8 minutes.
- **Solo**: play against 1 to 3 rival lords, each with its own style. *Baron Brick* never stops attacking, *Lady Quill* builds and defends, and *The Ink King* goes for your castle. Choose Normal, Hard or Nightmare. **Teams**: up to 16 players.

## Quick start

Requirements: Node.js 22+, a Word Bomb account at level 20+ (to create an application).

```bash
git clone https://github.com/qahris/wordhold.git
cd wordhold
npm install
cp .env.example .env        # then paste your application key into WORDBOMB_KEY
npm test                    # rules tests
npm start                   # the game mode is live: pick App mode → your app in a room
```

On [wordbomb.io/bots](https://wordbomb.io/bots), create an application, turn on **Game mode** in its Settings, and set **Minimum to start** to 1 on its Game mode page.

### Work on the client without Word Bomb

```bash
pip install wordfreq && python3 tools/preview/make-words.py   # word lists for the preview (once)
node tools/build-client.mjs --preview                         # builds client/ and preview/
npx serve preview                                             # open http://localhost:3000/?lang=en-US
```

Preview URL options: `n` (players), `lang` (`en-US` or `fr-FR`), `tuto=0` (skip the tutorial), `diff`, `auto=0` (don't start a game). In the browser console, `wb.dev.auto.play(3)` types real words for you.

### Other commands

| Command | What it does |
| --- | --- |
| `npm run build:client` | Bundles `client-src/` into `client/` (the folder players download) |
| `npm run tune -- 12` | Simulates games between scripted players of different skill and prints durations and win rates |
| `npm run check` | TypeScript check |
| `python3 tools/shot.py "?lang=en-US" 8000 out.png` | Screenshot of the preview in headless Chromium |
| `python3 tools/video/film.py frames/` | Films the scripted trailer frame by frame (see the guide) |
| `sudo bash deploy/install.sh` | Installs or updates the service on Debian/Ubuntu |

## Project layout

```
src/                 the bot (Node + TypeScript, runs with tsx)
  main.ts            connects with the SDK key and starts the game mode
  game/table.ts      lobby, solo setup, intro, end of game, records, tutorial memory
  game/conquest.ts   the rules, the bots and every balancing constant
  game/supply.ts     syllables from the Words API, by difficulty tier
client-src/          the game screen (three.js), bundled with esbuild
client/              the built screen that players download (do not edit by hand)
tools/               preview harness, simulator, screenshots, trailer, model packer
test/                rules tests with a fake game room
deploy/              systemd unit and install script
docs/                the guide, screenshots and trailer
```

Code comments are in French (the game was first made for a French Word Bomb community). The UI ships in English and French.

## License

Code: MIT (see `LICENSE`). 3D models: CC0 (KayKit). Fonts: SIL OFL. See [CREDITS.md](CREDITS.md).

Wordhold is a fan-made game mode, not affiliated with Word Bomb.
