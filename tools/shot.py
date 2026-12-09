# Captures de l'aperçu local (preview/) dans Chromium sans écran. Usage : python3 tools/shot.py "?n=1&diff=normal" 6000 sortie [script]
import asyncio, sys, pathlib, mimetypes
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent / "preview"
query, wait, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
steps = sys.argv[4] if len(sys.argv) > 4 else ""
W, H = (int(x) for x in (sys.argv[5] if len(sys.argv) > 5 else "1440x810").split("x"))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        pg = await b.new_page(viewport={"width": W, "height": H})
        errors = []
        pg.on("console", lambda m: m.type in ("error", "warning") and errors.append(f"{m.type}: {m.text[:300]}"))
        pg.on("pageerror", lambda e: errors.append(f"pageerror: {str(e)[:400]}"))
        async def handle(route):
            path = route.request.url.split("wordhold.test/")[1].split("?")[0] or "index.html"
            f = ROOT / path
            if not f.exists(): return await route.fulfill(status=404, body="")
            ct = {"glb": "model/gltf-binary", "woff2": "font/woff2", "js": "text/javascript", "svg": "image/svg+xml"}.get(f.suffix[1:], mimetypes.guess_type(str(f))[0] or "application/octet-stream")
            await route.fulfill(status=200, body=f.read_bytes(), headers={"content-type": ct})
        await pg.route("http://wordhold.test/**", handle)
        await pg.goto("http://wordhold.test/index.html" + query)
        await pg.wait_for_timeout(wait)
        if steps:
            await pg.evaluate(steps)
            await pg.wait_for_timeout(int(sys.argv[6]) if len(sys.argv) > 6 else 1500)
        await pg.screenshot(path=out)
        for e in errors[:15]: print(e)
        await b.close()
asyncio.run(main())
