/**
 * VALIDATION RÉELLE du fournisseur Hugging Face (SDK, provider auto).
 * Usage : tsx scripts/valide-hf-sdk.mts <HF_TOKEN> [taille]
 * Le jeton vient de la ligne de commande — jamais inscrit dans le dépôt.
 */
import { writeFileSync } from "node:fs";
import { FournisseurHuggingFace } from "@/lib/neural/multimodal/fournisseur-huggingface";
import { planifierScene } from "@/lib/neural/multimodal/encodeur-prompt-scene";

const jeton = process.argv[2] ?? "";
if (!jeton.startsWith("hf_")) {
  console.error("usage : tsx scripts/valide-hf-sdk.mts <HF_TOKEN> [taille]");
  process.exit(1);
}
process.env.HF_TOKEN = jeton;

const plan = planifierScene(
  "un chat roux assis sur un canapé gris, lumière naturelle de salon",
  "photoréaliste-réseau",
);

const t0 = Date.now();
try {
  const image = await new FournisseurHuggingFace().generer(plan, "validation-sandbox");
  const duree = (Date.now() - t0) / 1000;
  const sortie = "/tmp/hf-sdk-validation.png";
  writeFileSync(sortie, image);
  const png = image[0] === 0x89;
  console.log(`OK en ${duree.toFixed(0)} s : ${image.length.toLocaleString("fr-FR")} octets, signature ${png ? "PNG ✓" : "NON PNG ✗"} → ${sortie}`);
} catch (erreur) {
  console.error(`ÉCHEC après ${((Date.now() - t0) / 1000).toFixed(0)} s :`, erreur instanceof Error ? erreur.message : erreur);
  process.exit(1);
}
