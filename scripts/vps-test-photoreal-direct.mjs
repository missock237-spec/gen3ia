/**
 * Test DIRECT des ressources gratuites Hugging Face (Inference Providers).
 * À exécuter sur le VPS : node scripts/vps-test-photoreal-direct.mjs
 * (HF_TOKEN chargé depuis .env.production — JAMAIS imprimé).
 *
 * Valide : token accepté, crédits gratuits disponibles, FLUX.1-schnell
 * répond une image PNG réelle. Échec honnête avec statut HTTP sinon.
 */
import { InferenceClient } from "@huggingface/inference";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const t0 = Date.now();
const prompt =
  "Portrait photographique réaliste d'un homme adulte souriant, peau naturelle avec texture détaillée, lumière douce de studio, objectif 85 mm, photographie professionnelle";

try {
  const client = new InferenceClient(process.env.HF_TOKEN ?? "");
  const blob = await client.textToImage({
    model: process.env.GEN3_HF_MODELE || "black-forest-labs/FLUX.1-schnell",
    inputs: prompt,
    parameters: {
      width: 512,
      height: 512,
      num_inference_steps: 4,
      guidance_scale: 3.5,
      seed: 20261214,
    },
    ...(process.env.GEN3_HF_PROVIDER ? { provider: process.env.GEN3_HF_PROVIDER } : {}),
  });
  const buf = Buffer.from(await blob.arrayBuffer());
  const ms = Date.now() - t0;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8;
  if (!png && !jpeg) {
    console.log(`HF-DIRECT ÉCHEC ${ms}ms — réponse sans signature image (${buf.length} octets) : ${buf.toString("utf8", 0, 200).replace(/\n/g, " ")}`);
    process.exit(1);
  }
  console.log(`HF-DIRECT OK ${ms}ms ${buf.length} octets signature=${png ? "PNG" : "JPEG"}`);
  const ext = png ? "png" : "jpg";
  const sortie = process.env.GEN3_TEST_OUT || path.join("/opt/gen3ia/public/tests", `photoreal-hf-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.${ext}`);
  mkdirSync(path.dirname(sortie), { recursive: true });
  writeFileSync(sortie, buf);
  console.log(`sauvé: ${sortie}`);
} catch (erreur) {
  const ms = Date.now() - t0;
  const e = erreur ?? {};
  const statut = e.statusCode ?? (/(?:HTTP|status)\s*(\d{3})/i.exec(e?.message ?? "")?.[1] ?? "?");
  console.log(`HF-DIRECT ÉCHEC ${ms}ms nom=${e?.name ?? "?"} status=${statut} message=${String(e?.message ?? e).slice(0, 220)}`);
  process.exit(1);
}
