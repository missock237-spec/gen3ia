/**
 * ENFANT PHOTORÉALISTE — processus de génération isolé (constat 2026-12-13 :
 * le chargement ONNX dans le process pm2 dépassait max_memory_restart 3G →
 * l'app était tuée en pleine génération, stream coupé). Ce script tourne
 * HORS pm2 (spawné par le fournisseur) : les poids sd-turbo se chargent
 * librement (RAM + swap), l'app reste légère et réactive.
 *
 * Le moteur gen3 reste le pilote : plan (prompt enrichi, graines, pas) +
 * composants HF appelés comme outils (tokenizer, CLIP, UNet, VAE, scheduler).
 *
 * Usage : tsx scripts/photoreal-lot.mts "<prompt>" [nombre] [pas] [dossier]
 * Sortie : ligne finale PHOTOREAL_LOT {"dir":…,"files":[…]} sur stdout.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  FournisseurPhotorealLocal,
  dernierRapportQualite,
  dimensionsPhotoreal,
} from "../lib/neural/multimodal/fournisseur-photoreal";

async function main() {
  const prompt = process.argv[2] ?? "rendu photoréaliste";
  const nombre = Math.max(1, Math.min(10, parseInt(process.argv[3] ?? "1", 10) || 1));
  const pas = parseInt(process.argv[4] ?? "1", 10) || 1;
  const dossier = process.argv[5] ?? path.join(process.cwd(), "var", `photoreal-lot-${Date.now()}`);
  if (pas) process.env.GEN3_PHOTOREAL_PAS = String(pas);
  mkdirSync(dossier, { recursive: true });

  const t0 = Date.now();
  const pngs = await new FournisseurPhotorealLocal().genererLot({ prompt } as never, nombre);
  const files: string[] = [];
  for (let k = 0; k < pngs.length; k++) {
    const fichier = path.join(dossier, `img-${k}.png`);
    writeFileSync(fichier, pngs[k] as Buffer);
    files.push(fichier);
  }
  const octets = files.length;
  const rapport = dernierRapportQualite();
  console.log(
    `PHOTOREAL_LOT ${JSON.stringify({
      dir: dossier,
      files,
      secondes: Math.round((Date.now() - t0) / 1000),
      octets,
      dimensions: dimensionsPhotoreal(),
      qualite: rapport
        ? { score: rapport.score, verdict: rapport.verdict, diagnostic: rapport.diagnostic }
        : null,
    })}`,
  );
}

main().catch((e) => {
  console.error("PHOTOREAL_LOT_ECHEC:", e instanceof Error ? e.message : String(e));
  process.exit(1);
});
