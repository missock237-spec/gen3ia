/**
 * ESSAI RÉEL du fournisseur photoréaliste local (hors Next, poids locaux).
 * À exécuter DEPUIS LA RACINE du repo (la résolution de onnxruntime-node via
 * createRequire(import.meta.url) doit rester dans l'arborescence du repo).
 * Usage : npx tsx scripts/essai-photoreal.mts ["prompt fr"] [pas] [sortie.png]
 */
import { writeFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { FournisseurPhotorealLocal, modelesPhotorealPresents, traduirePromptFrEn } from "../lib/neural/multimodal/fournisseur-photoreal";

async function main() {
  const prompt = process.argv[2] ?? "un homme souriant";
  if (process.argv[3]) process.env.GEN3_PHOTOREAL_PAS = String(process.argv[3]);
  const sortie = process.argv[4] ?? path.join(process.cwd(), "var", "rendu-photoreal.png");
  mkdirSync(path.dirname(sortie), { recursive: true });

  console.log("poids présents :", modelesPhotorealPresents());
  console.log("prompt EN :", traduirePromptFrEn(prompt));
  const t0 = Date.now();
  const png = await new FournisseurPhotorealLocal().generer({ prompt } as never);
  writeFileSync(sortie, png);
  const octets = statSync(sortie).size;
  const mem = process.memoryUsage();
  console.log(`PNG ${octets} octets → ${sortie}`);
  console.log(`durée ${(Math.round((Date.now() - t0) / 100) / 10)}s — RSS ${(mem.rss / 1e6) | 0} Mo`);
  if (octets < 20_000) {
    console.error("PHOTOREAL_SUSPECT : PNG trop petit pour un rendu réel");
    process.exit(2);
  }
}

main().catch((e) => { console.error("ECHEC:", e instanceof Error ? e.message : e); process.exit(1); });
