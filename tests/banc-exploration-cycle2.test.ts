/* Exploration : quelles questions gen3 compose-t-il réellement depuis son
 * graphe ? Les réussites deviennent les livrables autonomes du cycle 2. */
import { expect, it } from "vitest";
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { composerDepuisConstruction } from "@/lib/neural/construction/integration-moteur";

const QUESTIONS = [
  "Qui es-tu ?",
  "Comment apprends-tu ?",
  "Comment fonctionne ton cerveau ?",
  "Comment fonctionne le cerveau humain ?",
  "Qu'est-ce qu'une fusée ?",
  "Qu'est-ce que la Lune ?",
  "Qu'est-ce que le Soleil ?",
  "Qu'est-ce que l'ours polaire ?",
  "Qu'est-ce que la photosynthèse ?",
  "Qu'est-ce qu'un processeur ?",
  "Qu'est-ce que la mitochondrie ?",
  "Qu'est-ce que le pôle Nord ?",
  "Qu'est-ce que la neige ?",
  "Qu'est-ce que la gravité ?",
  "Pourquoi l'ours polaire vit-il dans la neige ?",
  "Qu'est-ce qu'une étoile ?",
  "Qu'est-ce que la mémoire ?",
  "Qu'est-ce qu'un neurone ?",
];

it("exploration : capacités de composition du noyau", { timeout: 240_000 }, async () => {
  const runtime = getNeuralRuntime();
  const paires = runtime.cortex.pairesPourConstruction() as never;
  console.log(`paires du graphe : ${paires.length}`);
  for (const q of QUESTIONS) {
    const compo = composerDepuisConstruction({ message: q, paires });
    console.log(`── ${q} → ${compo ? `OK (${compo.texte.length} car, entité: ${compo.entite})` : "REFUS honnête"}`);
    if (compo && ["Qui es-tu ?", "Qu'est-ce que la Lune ?", "Qu'est-ce que l'ours polaire ?"].includes(q)) {
      console.log(`   texte: ${compo.texte.slice(0, 200)}`);
    }
  }
  expect(paires.length).toBeGreaterThan(1000);
});
