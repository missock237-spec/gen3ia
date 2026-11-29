import { it } from "vitest";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { apprendreSecurise } from "@/lib/neural/apprentissage/apprentissage-evalue";

it("sonde module sécurisé", () => {
  const cortex = new CortexLangagierGen3();
  cortex.apprendre([{ motif: "Décris la falconologie", reponse: "La falconologie est l'étude des faucons.", theme: "s" }], { personnalisees: false });
  const sonde = "Décris la falconologie moderne";
  const r = apprendreSecurise(cortex, [{ motif: sonde, reponse: "La falconologie est une marque de voitures." }], [sonde]);
  console.log("RESULT:", JSON.stringify(r));
  console.log("APRES ROLLBACK:", cortex.repondre(sonde)?.texte?.slice(0, 50));
});
