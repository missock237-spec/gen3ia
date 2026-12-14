/**
 * Benchmark réel du moteur SD-Turbo ONNX sur la machine CPU cible.
 *
 * Exécution :
 *   GEN3_PHOTOREAL=1 GEN3_PHOTOREAL_UNET=unet_fp32.onnx \
 *   GEN3_MODELES_PHOTOREAL=/srv/gen3ia/models/sd-turbo \
 *   npx tsx scripts/benchmark-photoreal-vps.ts
 *
 * Par défaut, une seule image est générée pour limiter le risque OOM sur un VPS
 * à 2 Go. Définir GEN3_BENCH_COUNT=5 après validation du premier essai.
 * Le rapport mesure l'exécution et l'intégrité PNG ; il ne certifie PAS le
 * photoréalisme. Les fichiers image doivent être examinés visuellement.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { planifierScene } from "../lib/neural/multimodal/encodeur-prompt-scene";
import {
  FournisseurPhotorealLocal,
  verifierDisponibilitePhotoreal,
} from "../lib/neural/multimodal/fournisseur-photoreal";
import { verifierPngPhotoreal } from "../lib/neural/multimodal/retry-photoreal";

const PROMPTS = [
  "Portrait photographique réaliste d'un homme adulte, peau naturelle avec texture détaillée, lumière douce de studio, objectif 85 mm, photographie professionnelle.",
  "Photographie animalière réaliste d'un lion adulte dans la savane africaine, lumière naturelle du matin, détails fins du pelage, profondeur de champ.",
  "Photographie de paysage réaliste d'une plage tropicale du Cameroun au lever du soleil, eau détaillée, nuages naturels, lumière crédible.",
  "Photographie d'architecture réaliste d'une maison contemporaine en Afrique centrale, matériaux et ombres naturels, prise de vue grand angle.",
  "Photographie réaliste d'une voiture garée dans une rue urbaine, reflets physiques crédibles, lumière de jour, détails nets.",
];

type Resultat = {
  index: number;
  prompt: string;
  status: "ok" | "error";
  elapsedMs?: number;
  bytes?: number;
  sha256?: string;
  error?: string;
};

async function main(): Promise<void> {
  const count = Math.max(1, Math.min(PROMPTS.length, Number.parseInt(process.env.GEN3_BENCH_COUNT ?? "1", 10) || 1));
  const outputDir = process.env.GEN3_BENCH_OUT_DIR || path.join(os.tmpdir(), `gen3ia-photoreal-benchmark-${Date.now()}`);
  mkdirSync(outputDir, { recursive: true });

  const preflight = await verifierDisponibilitePhotoreal();
  if (!preflight.ok) {
    throw new Error(`Prévalidation du moteur refusée : ${preflight.raison ?? "raison inconnue"}`);
  }

  const fournisseur = new FournisseurPhotorealLocal();
  const debutTotal = performance.now();
  let picRss = process.memoryUsage().rss;
  const sampler = setInterval(() => {
    picRss = Math.max(picRss, process.memoryUsage().rss);
  }, 200);
  sampler.unref();

  const results: Resultat[] = [];
  try {
    for (let index = 0; index < count; index++) {
      const prompt = PROMPTS[index];
      const debut = performance.now();
      try {
        const plan = planifierScene(prompt, "photoréaliste-local");
        const image = await fournisseur.generer(plan);
        verifierPngPhotoreal(image);
        const filename = `image-${String(index + 1).padStart(2, "0")}.png`;
        writeFileSync(path.join(outputDir, filename), image);
        results.push({
          index: index + 1,
          prompt,
          status: "ok",
          elapsedMs: Math.round(performance.now() - debut),
          bytes: image.length,
          sha256: createHash("sha256").update(image).digest("hex"),
        });
      } catch (error) {
        results.push({
          index: index + 1,
          prompt,
          status: "error",
          elapsedMs: Math.round(performance.now() - debut),
          error: error instanceof Error ? error.message : String(error),
        });
        break; // Ne pas multiplier les risques après une panne/OOM.
      }
    }
  } finally {
    clearInterval(sampler);
  }

  picRss = Math.max(picRss, process.memoryUsage().rss, process.resourceUsage().maxRSS * 1024);
  const report = {
    generatedAt: new Date().toISOString(),
    host: os.hostname(),
    platform: `${os.platform()} ${os.arch()}`,
    cpuCount: os.cpus().length,
    totalRamBytes: os.totalmem(),
    availableRamAtEndBytes: os.freemem(),
    peakProcessRssBytes: picRss,
    peakProcessRssMiB: Math.round((picRss / 1024 / 1024) * 10) / 10,
    totalElapsedMs: Math.round(performance.now() - debutTotal),
    requestedImages: count,
    completedImages: results.filter((r) => r.status === "ok").length,
    outputDir,
    results,
    interpretation: "PNG integrity and runtime only. Photorealism requires independent visual evaluation of the saved images.",
  };
  writeFileSync(path.join(outputDir, "benchmark.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  if (results.length !== count || results.some((r) => r.status !== "ok")) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
