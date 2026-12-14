/**
 * Test E2E du photoréalisme gratuit piloté par gen3 (maillon P1b — HF Spaces
 * sans token). Gen3 fabrique le plan via planifierScene (cadrage, éclairage,
 * éléments) puis le fournisseur traduit FR→EN, ajoute le vocabulaire
 * objectif/lumière et la graine déterministe ; l'espace FLUX.1-schnell
 * ZeroGPU n'exécute que ce plan. (Le module professeur-media importe
 * « server-only » et reste réservé au runtime Next — on le contourne ici.)
 *
 * À exécuter sur le VPS (env .env.production sourcée) :
 *   ./node_modules/.bin/tsx scripts/vps-test-photoreal-e2e.ts
 * Aucune donnée sensible imprimée. L'image est servie sous /public/tests/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { planifierScene } from "@/lib/neural/multimodal/encodeur-prompt-scene";
import {
  FournisseurHfSpacesGratuit,
  espaceFluxDefaut,
} from "@/lib/neural/multimodal/fournisseur-hf-spaces";
import { graineDeterministe, promptPhotorealAnglais } from "@/lib/neural/multimodal/enrichissement-prompt";

async function main(): Promise<void> {
  const t0 = Date.now();
  const promptFr =
    "Portrait photographique réaliste d'une femme adulte souriant dans un marché africain coloré, lumière naturelle du matin, photographie professionnelle";
  const plan = planifierScene(promptFr, "photoréaliste-réseau");
  const fournisseur = new FournisseurHfSpacesGratuit();
  const png = await fournisseur.generer(plan);
  const ms = Date.now() - t0;

  const sortie = path.join(
    "/opt/gen3ia/public/tests",
    `photoreal-gen3-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.png`,
  );
  mkdirSync(path.dirname(sortie), { recursive: true });
  writeFileSync(sortie, png);

  console.log(`E2E OK ${ms}ms moteur=${fournisseur.nom} espace=${espaceFluxDefaut()}`);
  console.log(`prompt gen3 (FR→EN piloté): ${promptPhotorealAnglais(plan).slice(0, 220)}`);
  console.log(`graine déterministe: ${graineDeterministe(promptFr)} cadrage=${plan.cadrage}`);
  console.log(`image: ${png.length} octets PNG → ${sortie}`);
  console.log(`servie sur: https://www.gen3ia.online/tests/${path.basename(sortie)}`);
}

main().catch((erreur) => {
  console.log(`E2E ÉCHEC: ${String((erreur as Error)?.message ?? erreur).slice(0, 300)}`);
  process.exit(1);
});
