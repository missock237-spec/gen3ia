/**
 * VISUEL NEURONAL INTERNE de gen3 — composition calculée depuis l'état SYNAPTIQUE
 * réel du cerveau entraîné (it.151 + it.152), moteur local gen3-snn-visuel.
 *
 *   npx tsx scripts/visuel-neural-interne.ts
 *
 * Aucun appel réseau : la scène est dérivée de capturerSnapshot(reseau) et du
 * prompt issu du brief de mémoire interne (brief-image-audio-gen3.json).
 * Sortie : download/gen3-media-photo/visuel-neural-interne-gen3-it153.png
 */
import { writeFileSync } from "node:fs";

import { genererVisuelNeuralBrut } from "../lib/neural/media-service";

async function principal(): Promise<void> {
  const brief = JSON.parse(
    readFileSyncSafe("/home/z/my-project/download/gen3-media-photo/brief-gen3-it153.json"),
  ) as { image: { prompt: string } };

  const t0 = performance.now();
  const visuel = await genererVisuelNeuralBrut({
    prompt: brief.image.prompt,
    ratio: "1:1",
  });
  const dureeMs = Number((performance.now() - t0).toFixed(1));

  const chemin = "/home/z/my-project/download/gen3-media-photo/visuel-neural-interne-gen3-it153.png";
  writeFileSync(chemin, visuel.image);
  writeFileSync(
    "/home/z/my-project/download/gen3-media-photo/visuel-neural-interne-meta-it153.json",
    JSON.stringify({ moteur: visuel.meta.moteur, largeur: visuel.width, hauteur: visuel.height,
                     mime: visuel.mime, duree_ms: dureeMs, prompt: visuel.meta.prompt }, null, 1),
    "utf8",
  );
  console.log(`Visuel interne: ${chemin} (${visuel.width}x${visuel.height}, ${visuel.meta.moteur}, ${dureeMs} ms)`);
}

function readFileSyncSafe(chemin: string): string {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  return readFileSync(chemin, "utf8");
}

void principal();
