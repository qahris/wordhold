# Building a Word Bomb game mode: the Wordhold guide

This guide explains how Wordhold is built and why, so you can build your own Word Bomb game mode faster. It assumes you know some TypeScript and have read the [`@wordbombio/sdk`](https://www.npmjs.com/package/@wordbombio/sdk) README (its `AGENTS.md` has the full reference). Numbers below are the ones the SDK documented when this was written; check the package docs for the current values.

## Contents

1. [How a drawn game mode works](#1-how-a-drawn-game-mode-works)
2. [Architecture: the server decides, the client draws](#2-architecture-the-server-decides-the-client-draws)
3. [State, views and events](#3-state-views-and-events)
4. [Words, inputs and languages](#4-words-inputs-and-languages)
5. [Syllables by difficulty](#5-syllables-by-difficulty)
6. [Solo play: bots with personalities](#6-solo-play-bots-with-personalities)
7. [A tutorial without browser storage](#7-a-tutorial-without-browser-storage)
8. [The client sandbox](#8-the-client-sandbox)
9. [3D that runs on phones](#9-3d-that-runs-on-phones)
10. [Testing without Word Bomb](#10-testing-without-word-bomb)
11. [Balancing with a simulator](#11-balancing-with-a-simulator)
12. [Filming a trailer of a WebGL game](#12-filming-a-trailer-of-a-webgl-game)
13. [Deploying](#13-deploying)
14. [Checklist](#14-checklist)

---

## 1. How a drawn game mode works

Your application is a Word Bomb account with **Game mode** turned on. When a host picks *App mode → your application* in a room's settings:

- Your **process** (Node, anywhere: your PC, a Raspberry Pi, a container) receives the room through `bot.mode(...)`. It owns the rules and the data.
- Your **client** (a folder with `index.html` at its root) is uploaded by the SDK when the mode starts. Every player's browser downloads it and runs it in a sandboxed frame, with a global `wb` runtime to talk to your process.
- Word Bomb still checks words against its dictionaries: a player's `wb.submit(word)` reaches your process already judged (`valid: true/false`), in that player's language.

```ts
const bot = await WordBomb.connect();               // reads WORDBOMB_KEY from the environment
bot.mode({ client: "./client", syncMs: 100 }, (game) => {
  game.on("start", () => { /* a match begins */ });
  game.on("submit", ({ player, word, valid }) => { /* a word was typed */ });
  game.on("input", ({ player, name, data }) => { /* any other click or key you sent */ });
});
```

Wordhold's version of this is `startWordhold()` in `src/game/table.ts`: one `Table` object per room, which forwards every SDK event to plain methods (`onJoin`, `onSubmit`, `onInput`, `onStart`…). That indirection is what makes the rules testable without the network (section 10).

## 2. Architecture: the server decides, the client draws

**Everything that matters happens on the server.** The client never decides whether a tile is taken; it only shows what the state says and animates the events. This gives you:

- **No cheating**: inputs are untrusted. `Table.onInput` validates every value (`foes` must be 1 to 3, `lord` must be one of four strings…).
- **Resumable games**: if your process restarts mid-match, `game.resumed` is true and the state is still there. `Table.onStart` rebuilds the mode from `state.conq` instead of starting over.
- **One source of truth**: a player who joins late just reads the state.

The code is split in two layers:

- `Table` (`table.ts`) runs the match flow every mode needs: lobby → solo setup → intro countdown → play → results, plus high scores and the tutorial memory.
- `Conquest` (`conquest.ts`) holds the rules of this particular game. It only talks to the room through a small `ModeContext` (`say`, `used`, `use`, `finish`…). To make a different game, keep `Table` and write a new mode.

Timers come from the room: use `game.every(ms, fn)` and `game.after(ms, fn)`, never `setInterval`. They stop by themselves when the match ends, and the test double can fast-forward them.

## 3. State, views and events

The SDK gives you three channels to the players. Choosing the right one is the most important design decision.

| Channel | Who sees it | Use it for | Wordhold examples |
| --- | --- | --- | --- |
| `game.state` | everyone | anything that persists and is drawn every frame | the island, troops, points, clock, team members |
| `game.view(sid)` | one player | private, persistent data | the upgrade choice waiting for this player, "show the tutorial", my last reinforced tile |
| `game.emit(name, data, {to})` | everyone or some players | one-shot moments to animate | `cap` (a tile was taken), `hit`, `shot`, `up`, `nope` (your word was refused, and why) |

How the SDK sends them, and what it means for your design:

- **State and views are sent as patches**, about 10 times a second with `syncMs: 100`, under a bandwidth budget that grows with the number of rooms and players. Changing a value 50 times between two ticks costs the same as changing it once. Use **short keys** (`o`, `tr`, `k`, `b`, `lv`): every byte is multiplied by the number of players.
- **Size limits**: about 128 KB of state and 32 KB per view. Wordhold's biggest island (271 tiles, several languages) stays around 25 KB.
- **Events are not merged.** If the budget is spent, an event that waits more than about a second is dropped. Never emit per-frame events. Wordhold batches the outposts' shots into a single `shot` event every 4 seconds, with at most 30 targets.
- **Animate from events, settle from state.** When the client receives `cap`, it flies a glowing orb from a neighbouring tile and only reveals the new owner on impact. Meanwhile it ignores the state for that tile (`held` in `board.js`). If an event is lost, the state still shows the truth.
- **Tell players why a word failed.** `nope` carries a reason (`inv`, `used`, `far`, `siege`) and, for `siege`, how many tiles are held (`n/need`). The client turns it into a helpful message and moves the camera to the castle. That alone fixed most "how do I break the castle?" questions.

## 4. Words, inputs and languages

- **Words** arrive already checked: `submit` gives you `valid`, and the client also gets an instant `verdict` for its own word, so it can show "not a word" before your process answers. Keep your own list of **used words per language** (`ctx.used` / `ctx.use`) if words must not repeat.
- **Accents**: compare folded strings (`fold()` in `supply.ts`: NFD, strip combining marks, uppercase), so `ÉTÉ` matches the syllable `ETE`.
- **Inputs**: `wb.send(name, data)` sends up to 2 KB of JSON. A player can send at most 60 inputs a second, and 10 of them can be words. In Wordhold, inputs are the upgrade choice (`up`), the solo setup (`foes`, `lord`, `diff`, `ready`), "tutorial done" (`tuto`) and what you are typing, so teammates can see it (`type`, throttled to 10/s).
- **Several languages in one room**: each player plays in their own language. Every tile stores one syllable per language present (`cell.s["fr-FR"]`, `cell.s["en-US"]`), and a language that joins mid-game gets syllables generated for every tile (`Conquest.join`).
- **Digits are never part of a word**, so the 1, 2, 3 keys can choose an upgrade while the text field keeps focus.

## 5. Syllables by difficulty

Syllables come from the Words API (`bot.words.syllables`), which can return prompts solved by a given number of words. Wordhold maps difficulty to word counts (`TIER_COUNTS` in `supply.ts`): tier 1 has thousands of solutions, tier 5 only a few dozen. A tile's tier rises with its troops and buildings, so strong tiles are also harder to type.

Two rules made this robust:

- **Never wait for the network during play.** `Supply` keeps a reserve per language and tier, refills it in the background, and `take()` always answers at once (from a slightly harder tier, then from a built-in fallback list if the API is down).
- **Big maps need a big reserve.** A 271-tile island needs over 200 distinct syllables at the start. `Supply.stock()` fills the reserve during the setup and intro screens, with at most 6 calls per tier, well under the API's per-minute limit.

## 6. Solo play: bots with personalities

A game mode that needs two humans is often never played. Wordhold can be played alone against 1 to 3 rival lords. The player picks them in a setup screen; the server stores the choice in `state.setup` before building the island.

Each lord is a small table of numbers (`LORDS` in `conquest.ts`) read by one shared `aiMove()`:

| Lord | Speed | Reinforces | Sieges when possible | Bias |
| --- | --- | --- | --- | --- |
| Baron Brick | fast | rarely (8%) | 60% | attacks the weakest tiles |
| Lady Quill | slower | often (45%) | 45% | likes outposts, builds upgrades |
| The Ink King | normal | sometimes | 85% | rushes to surround castles |

Tips:

- **Make bots prefer the humans.** All lords get a small bonus for targeting human tiles and castles, so a 1-vs-3 game does not turn into bots fighting each other while the player waits.
- **Lose cleanly.** When the player's castle falls, the game ends right away. The player is not moved onto a bot's team.
- **Tune the difficulty with the bots' timing, not their strength alone.** "Normal" lords play every 8.5 s with small attacks, and the simulator showed beginners win about two games out of three. "Nightmare" plays every 3.4 s.

## 7. A tutorial without browser storage

The client runs in a sandbox with **no `localStorage` and no cookies**, so it cannot remember that a player has already seen the tutorial. The server can:

1. When a game starts, `Table.tutoFor()` checks the player's `userId` in the records file. If it is unknown, it sets `view.tuto = 1`.
2. The client shows 7 steps over the real game, moving the camera to each thing it explains (your castle, a tile you can take, an outpost, the enemy castle and its SIEGE badge).
3. When the player finishes or skips it, the client sends `tuto`. The server deletes `view.tuto` and remembers the account.

Solo games **pause** while the tutorial is open (the lords wait and the clock does not run), for 3 minutes at most. Team games never pause. The *?* button shows the same rules in a panel and can replay the tutorial without pausing anything.

## 8. The client sandbox

Rules that shaped the client (`client-src/`):

- **No outside servers or CDNs**: everything ships in the folder. Fonts are bundled as `woff2` files, three.js and the other libraries are bundled by esbuild (`tools/build-client.mjs`), and the 3D models are `.glb` files fetched from the folder itself.
- **Size**: at most 300 files and 10 MB, and 4 MB per file. Wordhold's client is about 2.8 MB: `app.js` 1.2 MB, models 0.5 MB, plus a 1 MB uncompressed fallback.
- **WebAssembly is allowed**, so models are compressed with meshopt. If the decoder fails anyway, the client loads `kaykit-plain.glb` (quantized but not meshopt-compressed).
- **Check WebGL 2 before loading the module**: a tiny inline script in `index.html` shows a message instead of a blank screen.
- **No navigation**: no outside links, and forms must call `preventDefault()`.
- **Text fields**: the runtime applies the player's Word Bomb key bindings (Space → `-` by default) in `<input type="text">`. Wordhold draws a mirror under a transparent input so it can highlight the syllable your word will hit: gold to attack, blue to reinforce.

## 9. 3D that runs on phones

Look: a "readable diorama". Toon shading in 3 flat bands (`MeshToonMaterial` with a 3-pixel gradient), ink outlines, bold team colours, and big syllable labels in the DOM.

What keeps it fast:

- **Instancing**: all grass tiles, territory plates and gold rings are `InstancedMesh`es (one draw call each, whatever the island size). Only buildings, trees and castles are separate models.
- **Outlines that work with instancing**: an inverted-hull shader (`outlineMaterial` in `core.js`) pushes vertices along their normals in screen space, so the line keeps the same width at any distance. It multiplies by `instanceMatrix` when `USE_INSTANCING` is defined, and the hull geometry gets smoothed normals so it does not crack on low-poly edges.
- **Recolouring textures in the shader**: the KayKit grass is yellowish, and a tint can only darken. An `onBeforeCompile` patch shifts green pixels toward the mock-up's green.
- **Quality tiers**: *high* adds shadows, bloom, vignette and SMAA (pmndrs `postprocessing`). *Low* removes them, lowers the pixel ratio and caps the frame rate at 30. Weak devices start on *low*, and the game drops to *low* by itself after 3 seconds under 40 fps.
- **DOM labels only move when the camera moves**: their positions are recomputed only when the camera changed (or shakes), not every frame. Their size follows the on-screen tile size through one CSS variable.
- **Juice that costs little**: a 90 ms hit-stop (slowing GSAP's global timeline), "trauma" screen shake (squared, so small hits barely move), particle bursts with three.quarks (skipped when too many are alive), and sounds generated in code with ZzFX (no audio files).

The camera turns the island so your castle is always on your side (bottom-left on landscape screens), comes closer on short phone screens, and supports drag, wheel and pinch.

## 10. Testing without Word Bomb

**Rules tests.** `test/fakearena.ts` implements the same small `Arena` interface as the real room, with a fake clock: `advance(ms)` runs every `every`/`after` timer in order. `test/wordhold.test.ts` plays entire games in milliseconds: taking a tile, the siege rule, walls, upgrades, the tutorial pause, solo setup with 3 lords, defeat when your castle falls, hidden names in the high scores. Run it in a loop to catch flaky timing:

```bash
for i in $(seq 10); do npm test | tail -1; done | sort | uniq -c
```

**Client preview.** `tools/preview/host.ts` is a fake `window.wb` that runs the **real** `Table` and rules in the browser (esbuild stubs out `node:fs`), with a word list instead of Word Bomb's dictionary. It is how every screenshot in this repository was taken, and you can iterate on the client with no key and no room. `wb.dev` exposes helpers: start a match, read the game, or let `auto.play(n)` type real words letter by letter in the real text field.

**Screenshots in CI or a headless box.** `tools/shot.py` serves `preview/` through Playwright's request routing (no web server needed) and uses SwiftShader for WebGL.

## 11. Balancing with a simulator

The first version of Wordhold was too short for strong players (2 to 3 minutes) and too long for beginners. `tools/tune.ts` plays hundreds of games between scripted players and prints durations and win rates:

```
seul débutant / normal     avg 8.0 min · p0 wins 8/12 · {"time":12}
seul excellent / normal    avg 4.4 min · p0 wins 12/12 · {"kingdom":11,…}
```

Lessons learned:

- **Model how long it takes a human to find a word**, not only how fast they type. Without that, the castle (a hard syllable) cost nothing. The simulator multiplies the delay by the tile's syllable tier.
- **Calibrate on reality.** We ran the same simulated players on the *old* rules and compared with what real players did, which gave a factor of about 2.5 between "simulated excellent" and the real best players. Targets were then set in simulated minutes.
- **Check the metric, not just the result.** A bug in the simulator (reading a player's team after their castle fell and they changed teams) once showed player 0 winning every game.
- **Every constant lives at the top of `conquest.ts`**: duration, siege rule, walls, castle strength by team size, bot speeds. Change one, run `npm run tune`, compare.

## 12. Filming a trailer of a WebGL game

Software WebGL in a headless browser renders about 20 fps, too slow to record in real time. The trick (`tools/video/film.py`) is to take control of time:

1. `page.clock.install()` and `pause_at()` fake `Date`, `performance.now`, timers and `requestAnimationFrame` for the whole page: game rules, GSAP and particles included.
2. A script (`director.js`) runs inside the page and plays the scenes: captions, a visible cursor clicking the setup screen, real words typed by the preview's autoplay, the camera moving to the castle.
3. Python loops `clock.run_for(33 ms)` and takes a JPEG screenshot each time, giving a perfect 30 fps whatever the render speed. `ffmpeg` then joins the frames.

To fix one scene without filming everything again, the director can resume at a later scene (`film.py frames/ 1 siege`), and the parts are joined with a hard cut.

## 13. Deploying

- The bot is a long-running Node process. `deploy/wordhold.service` runs it with systemd: restart on failure, `MemoryMax=220M`, a read-only file system except `data/`.
- `deploy/install.sh` (Debian/Ubuntu) installs Node 22 if needed, copies only what the server needs (no `client-src`, tools or tests), keeps `data/` and `.env` across updates, and runs `npm ci --omit=dev`.
- **Never commit your key.** `.env` is git-ignored, and `main.ts` refuses to start without one.
- If Word Bomb turns applications off, `connect()` throws `BOTS_DISABLED`. Wordhold waits 6 hours before trying again instead of hammering the server.
- The SDK uploads the client folder when the mode starts and keeps your 20 newest bundles, so unchanged restarts cost no upload. Avoid `watch: true` in production.

## 14. Checklist

- [ ] Rules run on the server; inputs are validated; timers use `game.every` / `game.after`.
- [ ] State uses short keys and stays small; one-shot moments are events; nothing is emitted every frame.
- [ ] Every refused word tells the player why.
- [ ] The game can be played alone.
- [ ] First-time players get a tutorial, remembered on the server.
- [ ] The client works offline from its own folder: no CDN, fonts bundled, under 10 MB, WebGL fallback message.
- [ ] Low-end devices get a lighter quality tier automatically.
- [ ] Rules tests run in milliseconds with a fake room; the client can be previewed without Word Bomb.
- [ ] Balance is checked with a simulator calibrated on real games.
- [ ] Private data (keys, account IDs) stays out of the repository.

Questions and improvements are welcome. Open an issue or a pull request.
