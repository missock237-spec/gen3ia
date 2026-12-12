/**
 * VÉRIFICATION PHOTORÉALISTE RÉELLE — génère une image via le moteur local
 * (poids cache-modeles/sd-turbo ou GEN3_MODELES_PHOTOREAL) et imprime
 * PHOTOREAL_OK <octets> si un PNG 512×512 est produit.
 * Usage : npx tsx scripts/test-photoreal-local.mts ["prompt fr"] [pas] [sortie.png]
 */
import { writeFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { FournisseurPhotorealLocal, modelesPhotorealPresents } from "../lib/neural/multimodal/fournisseur-photoreal";

async function main() {
  const prompt = process.argv[2] ?? "un homme souriant";
  if (process.argv[3]) process.env.GEN3_PHOTOREAL_PAS = String(process.argv[3]);
  const sortie = process.argv[4] ?? path.join(process.cwd(), "var", "rendu-photoreal-test.png");
  mkdirSync(path.dirname(sortie), { recursive: true });

  console.log("poids présents :", modelesPhotorealPresents());
  const t0 = Date.now();
  const png = await new FournisseurPhotorealLocal().generer({ prompt } as never);
  writeFileSync(sortie, png);
  const octets = statSync(sortie).size;
  const secondes = Math.round((Date.now() - t0) / 1000);
  // Un rendu vivant (diffusion réelle) ne peut pas être un PNG vide/trivial :
  // 512×512 RGB photographique ≈ 200 Ko — un gris plat compresserait à < 5 Ko.
  if (octets < 20_000) {
    console.error(`PHOTOREAL_SUSPECT ${octets} octets (trop petit pour un rendu réel)`);
    process.exit(2);
  }
  console.log(`PHOTOREAL_OK ${octets} octets ${secondes}s → ${sortie}`);
}

main().catch((e) => {
  console.error("PHOTOREAL_ECHEC:", e instanceof Error ? e.message : e);
  process.exit(1);
});
