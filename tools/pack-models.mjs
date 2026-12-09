// Regroupe les modèles KayKit utilisés par Wordhold dans client/kaykit.glb (meshopt) et
// client/kaykit-plain.glb (non compressé, si le décodeur WebAssembly est refusé).
// Les modèles source : KayKit Medieval Hexagon Pack (Kay Lousberg, CC0), dossier KAYKIT_DIR.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, meshopt, weld, quantize, unpartition, mergeDocuments } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import path from "node:path";
const base = path.join(process.env.KAYKIT_DIR ?? "kaykit", "addons/kaykit_medieval_hexagon_pack/Assets/gltf");
const out = process.env.OUT_DIR ?? "client";
const pick = {
  hex_grass: "tiles/base/hex_grass",
  trees_A_medium: "decoration/nature/trees_A_medium", trees_B_large: "decoration/nature/trees_B_large", trees_A_small: "decoration/nature/trees_A_small",
  rock_A: "decoration/nature/rock_single_A", rock_C: "decoration/nature/rock_single_C",
  cloud_big: "decoration/nature/cloud_big", cloud_small: "decoration/nature/cloud_small",
  outpost: "buildings/yellow/building_tower_B_yellow", ruins: "buildings/neutral/building_destroyed",
  wall: "buildings/neutral/wall_straight", crate: "decoration/props/crate_A_big", tent: "decoration/props/tent",
};
for (const c of ["red", "blue", "green", "yellow"]) {
  Object.assign(pick, {
    [`castle_${c}`]: `buildings/${c}/building_castle_${c}`, [`tower_${c}`]: `buildings/${c}/building_tower_A_${c}`,
    [`barracks_${c}`]: `buildings/${c}/building_barracks_${c}`, [`mine_${c}`]: `buildings/${c}/building_mine_${c}`,
    [`home_${c}`]: `buildings/${c}/building_home_A_${c}`, [`flag_${c}`]: `decoration/props/flag_${c}`,
  });
}
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
async function build(compress) {
  let doc = null;
  for (const [name, rel] of Object.entries(pick)) {
    const d = await io.read(path.join(base, rel + ".gltf"));
    const scene = d.getRoot().getDefaultScene() ?? d.getRoot().listScenes()[0];
    const root = d.createNode(name);
    for (const n of scene.listChildren()) { scene.removeChild(n); root.addChild(n); }
    scene.addChild(root);
    if (!doc) doc = d;
    else {
      const map = mergeDocuments(doc, d);
      const s2 = map.get(scene);
      const main = doc.getRoot().listScenes()[0];
      for (const n of s2.listChildren()) { s2.removeChild(n); main.addChild(n); }
      s2.dispose();
    }
  }
  await doc.transform(unpartition(), dedup(), prune(), weld(), quantize(), ...(compress ? [meshopt({ encoder: MeshoptEncoder, level: "medium" })] : []));
  await io.write(path.join(out, compress ? "kaykit.glb" : "kaykit-plain.glb"), doc);
}
await build(true);
await build(false);
console.log("ok", Object.keys(pick).length, "modèles");
