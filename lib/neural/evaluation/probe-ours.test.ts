import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { rendrePhotoreal, encoderPng } from "@/lib/neural/generation/photoreal";
it("probe plaine", () => {
  const r = rendrePhotoreal({ sujet: { type: "ours", label: "ours" }, cadre: "plaine", moment: "midi", meteo: "neige", graine: 20261205, largeur: 960, hauteur: 540 }, {});
  writeFileSync("/tmp/ours-plaine.png", encoderPng(r.pixels, r.largeur, r.hauteur));
  console.log(`[probe] calques=${r.meta.calques.join(",")}`);
});
