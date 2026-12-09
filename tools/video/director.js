// Scénario de la vidéo de présentation (anglais). Tourne dans l'aperçu, sous une horloge pilotée.
(() => {
  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const css = document.createElement("style");
  css.textContent = `
    #say { display: none !important; }
    #vcap { position: fixed; left: 50%; top: 108px; z-index: 60; transform: translateX(-50%) translateY(-10px); opacity: 0; transition: opacity .35s, transform .35s;
      padding: 12px 26px; border-radius: 18px; background: #1E1A2E; border: 4px solid #FFC531; box-shadow: 0 6px 0 rgba(0,0,0,.35); text-align: center; max-width: 80vw; }
    #vcap.on { opacity: 1; transform: translateX(-50%); }
    #vcap b { display: block; font: 800 30px/1.1 "Baloo 2", sans-serif; color: #FFF6E5; }
    #vcap b em { font-style: normal; color: #FFC531; }
    #vcap span { display: block; margin-top: 4px; font: 900 16px/1.25 Nunito, sans-serif; color: #C9C2D8; }
    #vcard { position: fixed; inset: 0; z-index: 70; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px;
      background: radial-gradient(circle at 50% 45%, #7CCFE6, #3FA9D6 60%, #2B7FB0); transition: opacity .5s; }
    #vcard img { width: 360px; }
    #vcard p { margin: 0; font: 900 24px Nunito, sans-serif; color: #fff; text-shadow: 0 3px 0 #1E1A2E; letter-spacing: 2px; text-transform: uppercase; }
    #vcard .play { padding: 12px 26px; border-radius: 18px; background: #FFF6E5; border: 4px solid #1E1A2E; box-shadow: 0 6px 0 #1E1A2E; font: 800 26px "Baloo 2", sans-serif; color: #1E1A2E; letter-spacing: 0; text-transform: none; text-shadow: none; }
    #vcard .play em { font-style: normal; color: #D99A00; }
    #vcard small { font: 900 18px Nunito, sans-serif; color: #EAF6FF; text-shadow: 0 2px 0 #1E1A2E; }
    #vcursor { position: fixed; z-index: 80; width: 34px; height: 34px; left: 0; top: 0; pointer-events: none; transition: transform .45s cubic-bezier(.3,.8,.3,1); }
  `;
  document.head.appendChild(css);
  const cap = document.createElement("div");
  cap.id = "vcap";
  document.body.appendChild(cap);
  const say = async (title, sub = "", hold = 0) => {
    cap.classList.remove("on");
    await sleep(250);
    cap.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ""}`;
    cap.classList.add("on");
    if (hold) await sleep(hold);
  };
  const hide = () => cap.classList.remove("on");
  const card = (html) => {
    const c = document.createElement("div");
    c.id = "vcard";
    c.innerHTML = html;
    document.body.appendChild(c);
    return c;
  };
  // Un curseur visible pour les clics de l'écran de préparation
  const cur = document.createElement("div");
  cur.id = "vcursor";
  cur.innerHTML = `<svg viewBox="0 0 24 24" width="34" height="34"><path d="M3 2l7 19 3-8 8-3z" fill="#fff" stroke="#1E1A2E" stroke-width="2" stroke-linejoin="round"/></svg>`;
  cur.style.opacity = "0";
  document.body.appendChild(cur);
  const click = async (sel) => {
    const el = $(sel);
    const r = el.getBoundingClientRect();
    cur.style.opacity = "1";
    cur.style.transform = `translate(${r.left + r.width * 0.55}px, ${r.top + r.height * 0.6}px)`;
    await sleep(550);
    cur.animate([{ transform: cur.style.transform + " scale(1)" }, { transform: cur.style.transform + " scale(.8)" }, { transform: cur.style.transform + " scale(1)" }], { duration: 200 });
    el.click();
    await sleep(350);
  };
  const W = () => window.__wordhold;
  const S = () => wb.dev.game.state.conq;
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const ring = (k) => {
    const [q, r] = k.split(",").map(Number);
    return DIRS.map(([a, b]) => `${q + a},${r + b}`);
  };

  window.__director = async (from = "") => {
    window.__rec = !from;
    if (from === "siege") {
      // Reprise au siège : on joue vite la première partie sans filmer
      wb.dev.start();
      await sleep(300);
      wb.send("lord", "ink");
      wb.send("ready", 1);
      while (wb.state?.phase !== "play") await sleep(100);
      await wb.dev.auto.play(5, "near", 60, 300);
      const t0 = S().pl.me.t;
      const m0 = Object.keys(S().cells).find((k) => S().cells[k].k === "B" && S().cells[k].o === t0);
      W().board.focus(m0, 1.35, 0.1);
      await sleep(1500);
      window.__rec = true;
      return siege();
    }
    // 1. Titre
    const title = card(`<img src="logo.svg" alt=""><p>Conquer the island, one syllable at a time</p><small>A new game mode for Word Bomb</small>`);
    await sleep(3200);
    title.style.opacity = "0";
    await sleep(500);
    title.remove();

    // 2. Préparation
    wb.dev.start();
    await sleep(600);
    say("Play solo against <em>rival lords</em>", "Pick up to 3 opponents, each with its own style");
    await sleep(900);
    await click('#vote [data-n="2"]');
    await sleep(300);
    await click('#vote [data-n="1"]');
    await click('#vote [data-l="ink"]');
    await click('#vote [data-d="normal"]');
    await sleep(500);
    await click("#vote .go");
    cur.style.opacity = "0";
    hide();
    while (wb.state?.phase !== "play") await sleep(100);
    await sleep(600);

    // 3. Prendre des cases
    const team = S().pl.me.t;
    const mine = Object.keys(S().cells).find((k) => S().cells[k].k === "B" && S().cells[k].o === team);
    W().board.focus(mine, 1.35, 0.1);
    await say("Type a word with a <em>gold-ringed</em> syllable", "Your soldiers march in and take the tile");
    await wb.dev.auto.play(2, "near", 11, 700);
    await say("Longer words send <em>more soldiers</em>", "Word length − 3, up to 8 per word");
    await wb.dev.auto.play(2, "near", 13, 700);

    // 4. Améliorer
    await say("Reinforce a tile 5 times", "Then build a <em>tower</em>, <em>barracks</em>, <em>mine</em> or <em>wall</em>");
    for (const c of Object.values(S().cells)) if (c.o === team && c.k !== "B") c.w = 4;
    for (let i = 0; i < 4 && !wb.dev.game.view("me").up; i++) await wb.dev.auto.play(1, "fort", 12, 500);
    await sleep(900);
    if (wb.dev.game.view("me").up) wb.send("up", 0);
    await sleep(1500);

    return siege();
  };
  async function siege() {
    const team = S().pl.me.t;
    // 5. Le siège : le château est cadré sous le sous-titre
    const foe = Object.keys(S().cells).find((k) => S().cells[k].k === "B" && S().cells[k].o !== team);
    W().board.focus(foe, 1.45, -0.35);
    await say("To break a castle, <em>surround it</em> first", "Hold 3 of the 6 tiles touching it");
    await sleep(900);
    const around = ring(foe).filter((k) => S().cells[k]);
    for (const k of around.slice(3, 6)) {
      const prev = S().cells[k].o;
      Object.assign(S().cells[k], { o: team, tr: 9, b: "", lv: 0 });
      wb.dev.game.emit("cap", { by: "me", c: [k], t: team, p: prev });
      await sleep(650);
    }
    S().cells[foe].tr = 11;
    await sleep(500);
    await say("Then type <em>its</em> syllable", "Its walls let only 4 soldiers through per word");
    await wb.dev.auto.play(3, "castle", 12, 900);
    hide();
    await sleep(2600);

    // 6. Victoire
    await say("3 ways to win", "Destroy the castles · take the whole island · most points after 8 min");
    await sleep(3800);
    hide();

    // 7. Fin
    const end = card(`<img src="logo.svg" alt=""><p class="play">Room settings → <em>App</em> → <em>Wordhold</em></p><small>Solo or teams of up to 16 · tutorial on your first game</small>`);
    end.style.opacity = "0";
    await sleep(50);
    end.style.opacity = "1";
    await sleep(4200);
    window.__done = true;
  }
})();
