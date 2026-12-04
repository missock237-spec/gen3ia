import { expect, it } from "vitest";
import { getNeuralRuntime, composerDepuisConstruction, racinesDe } from "@/lib/neural/runtime";

it("diag leçon image v2", { timeout: 120_000 }, async () => {
  const runtime = getNeuralRuntime();
  const q = "Comment as-tu produit tes images photoréalistes le 2026-12-04T20:02:04 ?";
  console.log("racines:", JSON.stringify(racinesDe(q)));
  for (const r of racinesDe(q)) {
    const v = runtime.cortex.voisins(r).filter((f) => f.relation !== "cooccur");
    if (v.length) console.log(`  voisins(${r}):`, JSON.stringify(v.slice(0, 2).map((f) => `${f.sujet}-${f.relation}-${f.cible}`)));
  }
  const c = composerDepuisConstruction({ message: q, paires: runtime.cortex.pairesPourConstruction() });
  console.log("compo:", c ? `${c.texte.length} car — ${c.texte}` : "REFUS");
  expect(true).toBe(true);
});
