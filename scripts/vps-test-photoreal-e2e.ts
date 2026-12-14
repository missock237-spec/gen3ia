/**
 * Test E2E de la cascade photoréaliste pilotée par gen3 :
 * P1 Hugging Face (crédits gratuits, exécutant) → P2 sd-turbo local CPU
 * → P3 composition structurelle. Gen3 garde le pilotage complet :
 * traduction FR→EN, vocabulaire d'objectif/lumière, negative_prompt,
 * graine déterministe, pas/guidance par cadrage.
 *
 * À exécuter sur le VPS : .env.production sourcé, puis
 *   ./node_modules/.bin/tsx scripts/vps-test-photoreal-e2e.ts
 * (aucune donnée sensible imprimée — le token reste dans l'environnement).
 */
import { genererVisuelNeuralEtPersister } from "@/lib/neural/media-service";

async function main(): Promise<void> {
  const t0 = Date.now();
  const media = await genererVisuelNeuralEtPersister({
    userId: "e2e-photoreal-test",
    prompt:
      "Portrait photographique réaliste d'une femme adulte dans un marché africain coloré, lumière naturelle du matin, photographie professionnelle",
    ratio: "1:1",
  });
  const ms = Date.now() - t0;
  const meta = (media.meta ?? {}) as Record<string, unknown>;
  console.log(`E2E OK ${ms}ms moteur=${String(meta.moteur ?? "?")} realisme=${String(meta.realisme ?? "?")} stockage=${media.storage} mime=${media.mime} taille=${media.meta && "taille" in media.meta ? String((media.meta as Record<string, unknown>).taille) : "?"}`);
  console.log(`meta: ${JSON.stringify(meta).slice(0, 320)}`);
  console.log(`url: ${media.url.slice(0, 140)}`);
  const attenduPhotoreal = String(meta.realisme ?? "").includes("photoréaliste");
  console.log(`cascade photoréaliste effective: ${attenduPhotoreal ? "OUI" : "NON (structurel)"}`);
  if (!attenduPhotoreal) process.exit(2);
}

main().catch((erreur) => {
  console.log(`E2E ÉCHEC: ${String((erreur as Error)?.message ?? erreur).slice(0, 300)}`);
  process.exit(1);
});
