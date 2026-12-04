import { expect, it } from "vitest";
import { getNeuralRuntime } from "@/lib/neural/runtime";

it("diag noyau reconstruit", { timeout: 120_000 }, async () => {
  const runtime = getNeuralRuntime();
  const paires = runtime.cortex.pairesPourConstruction();
  console.log("paires:", paires.length, "vocab:", runtime.cortex.tailleVocabulaire());
  for (const q of ["Comment fonctionne le cerveau humain ?", "Qu'est-ce qu'un phare ?", "Qu'est-ce que le photoréalisme ?", "Qu'est-ce qu'un mouvement de caméra ?", "Comment construit-on un site web ?", "Qu'est-ce que l'ours polaire ?"]) {
    const c = (await import("@/lib/neural/runtime")).composerDepuisConstruction({ message: q, paires });
    console.log(`── ${q} → ${c ? `[${c.texte.length} car] ${c.texte}` : "REFUS"}`);
  }
  expect(paires.length).toBeGreaterThan(30);
});
