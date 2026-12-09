# Filme le scénario image par image : l'horloge de la page avance de 1/30 s entre deux captures.
# Usage : python3 tools/video/film.py sortie_dossier [pas]   (pas > 1 : une image sur N, pour un essai rapide)
import sys, pathlib, mimetypes
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parents[2] / "preview"
OUT = pathlib.Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
STRIDE = int(sys.argv[2]) if len(sys.argv) > 2 else 1
FROM = sys.argv[3] if len(sys.argv) > 3 else ""
W, H = 1280, 720
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": W, "height": H})
    pg.on("pageerror", lambda e: print("pageerror", e))
    def handle(route):
        path = route.request.url.split("wordhold.test/")[1].split("?")[0] or "index.html"
        f = ROOT / path
        if not f.exists(): return route.fulfill(status=404, body="")
        ct = {"glb": "model/gltf-binary", "woff2": "font/woff2", "js": "text/javascript", "svg": "image/svg+xml"}.get(f.suffix[1:], mimetypes.guess_type(str(f))[0] or "application/octet-stream")
        route.fulfill(status=200, body=f.read_bytes(), headers={"content-type": ct})
    pg.route("http://wordhold.test/**", handle)
    pg.clock.install(time=1_800_000_000_000)
    pg.goto("http://wordhold.test/index.html?n=1&lang=en-US&tuto=0&auto=0&vol=0&name=You")
    pg.clock.pause_at(1_800_000_001_000)
    import time; t0 = time.time()
    for _ in range(400):
        pg.clock.run_for(50)
        if pg.evaluate("!document.getElementById('loading') && !!window.__wordhold"): break
    print('chargé en', round(time.time() - t0), 's', flush=True)
    pg.evaluate("document.querySelector('#quality').textContent==='SD' && document.querySelector('#quality').click()")
    pg.add_script_tag(path=str(pathlib.Path(__file__).with_name("director.js")))
    pg.clock.run_for(500)
    pg.evaluate("(f) => { window.__director(f).catch((e) => { window.__err = String(e); window.__done = true; }); }", FROM)
    i = 0; n = 0
    # Avant le moment à filmer (reprise) : on avance vite, sans capture
    while not pg.evaluate("!!window.__rec || !!window.__done"):
        pg.clock.run_for(250)
    while i < 3000:
        pg.clock.run_for(34 if i % 3 == 2 else 33)
        if i % STRIDE == 0:
            pg.screenshot(path=str(OUT / f"{n:05d}.jpg"), type="jpeg", quality=92)
            n += 1
        i += 1
        if i % 30 == 0:
            if pg.evaluate("!!window.__done"): break
            if i % 300 == 0: print(f"{i // 30} s", flush=True)
    print("erreur :", pg.evaluate("window.__err || 'aucune'"))
    print("images", n, "durée", i / 30)
    b.close()
