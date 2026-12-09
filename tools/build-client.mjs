// Construit l'écran du jeu : client-src/ → client/ (app.js regroupé et minifié, page, style, logo).
// Avec --preview : construit aussi preview/ (le même écran + un faux runtime Word Bomb pour tester).
import { build } from "esbuild";
import { cp, mkdir, readFile, writeFile, readdir } from "node:fs/promises";

await build({
  entryPoints: ["client-src/main.js"],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2020",
  outfile: "client/app.js",
  legalComments: "eof",
  logLevel: "warning",
});
await cp("client-src/index.html", "client/index.html");
await cp("client-src/style.css", "client/style.css");
await cp("assets/logo/wordhold-logo.svg", "client/logo.svg");

if (process.argv.includes("--preview")) {
  // Le serveur de jeu tourne dans le navigateur : ses accès disque sont remplacés par du vide
  const stub = { name: "stub-node", setup(b) {
    b.onResolve({ filter: /^node:/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const existsSync=()=>false,readFileSync=()=>'',mkdir=async()=>{},rename=async()=>{},writeFile=async()=>{},dirname=(p)=>p;", loader: "js" }));
  } };
  await build({ entryPoints: ["tools/preview/host.ts"], bundle: true, format: "iife", target: "es2020", outfile: "preview/host.js", plugins: [stub], logLevel: "warning" });
  await mkdir("preview", { recursive: true });
  for (const f of await readdir("client")) if (f !== "index.html") await cp(`client/${f}`, `preview/${f}`, { recursive: true });
  const html = await readFile("client/index.html", "utf8");
  await writeFile("preview/index.html", html.replace("<script>", '<script src="host.js"></script>\n<script>'));
}
const size = (await readFile("client/app.js")).length;
console.log(`client construit : app.js ${(size / 1024).toFixed(0)} Ko`);
