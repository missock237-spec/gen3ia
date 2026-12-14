/**
 * Test E2E du MOTEUR PRINCIPAL gen3 (maillon P0 — moteur-vision installé sur
 * le VPS : base sd-turbo enfant + Real-ESRGAN + Depth-Anything, boucle
 * d'ajustement). Gen3 fabrique le plan (planifierScene + prompt anglais
 * enrichi + graine déterministe), le service moteur-vision exécute la boucle
 * complète : générer → améliorer → scorer → ré-essayer si sous le seuil.
 *
 * À exécuter sur le VPS (après CD) :
 *   ./node_modules/.bin/tsx scripts/vps-test-moteur-vision-e2e.ts
 * Aucune donnée sensible imprimée. L'image est servie sous /public/tests/
 * (pm2 restart gen3ia requis : Next 15 ne sert pas public/ ajouté après build).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { planifierScene } from "@/lib/neural/multimodal/encodeur-prompt-scene";
import { FournisseurMoteurVision, moteurVisionDisponible } from "@/lib/neural/multimodal/fournisseur-moteur-vision";

async function main(): Promise<void> {
  const t0 = Date.now();
  const promptFr =
    "Photographie réaliste d'un renard roux assis dans une forêt d'automne, lumière dorée de fin de journée, photographie professionnelle";
  const plan = planifierScene(promptFr, "photoréaliste-local");

  if (!(await moteurVisionDisponible())) {
    console.log("E2E ÉCHEC: moteur-vision indisponible (GET /sante) — service pm2 gen3-vision ?");
    process.exit(1);
  }
  const fournisseur = new FournisseurMoteurVision();
  const png = await fournisseur.generer(plan);
  const ms = Date.now() - t0;

  const sortie = path.join(
    "/opt/gen3ia/public/tests",
    `moteur-vision-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.png`,
  );
  mkdirSync(path.dirname(sortie), { recursive: true });
  writeFileSync(sortie, png);

  const meta = fournisseur.derniereMeta as Record<string, unknown>;
  console.log(`E2E OK ${ms}ms moteur=${fournisseur.nom}`);
  console.log(`score_final=${JSON.stringify(meta.score_final)} seuil_atteint=${JSON.stringify(meta.seuil_atteint)}`);
  console.log(`boucle: ${JSON.stringify(meta.essais).slice(0, 400)}`);
  console.log(`image: ${png.length} octets PNG → ${sortie}`);
  console.log(`servie sur: https://www.gen3ia.online/tests/${path.basename(sortie)} (après pm2 restart gen3ia)`);
}

main().catch((erreur) => {
  console.log(`E2E ÉCHEC: ${String((erreur as Error)?.message ?? erreur).slice(0, 300)}`);
  process.exit(1);
});
