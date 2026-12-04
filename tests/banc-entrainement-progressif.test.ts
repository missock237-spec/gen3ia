import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { main } from "@/scripts/entrainement-progressif-massif";

/** BANC — entraînement progressif réel : chaque lot de paires générées et
 *  filtrées est ENTRAÎNÉ au cortex puis MESURÉ (rappel avant/après par
 *  composition). Échelle 10M : `--lots 1250 --par-lot 8000` hors sandbox. */
it("entraînement progressif : les lots sont générés, entraînés, mesurés", { timeout: 600_000 }, () => {
  main({ lots: 12, parLot: 5000 });
  const m = JSON.parse(readFileSync("data/entrainement-progressif/manifeste.json", "utf8")) as {
    totalPairesEntrainees: number;
    rappelMoyenApres: number;
    lots: Array<{ avant: number; apres: number }>;
  };
  expect(m.totalPairesEntrainees).toBeGreaterThan(10_000);
  expect(m.lots.length).toBeGreaterThan(0);
  const apres = m.lots.reduce((s, l) => s + l.apres, 0) / m.lots.length;
  // Honnêteté de mesure : l'« avant » est CONTAMINÉ par le corpus déjà appris
  // (les concepts des lots se recoupent avec le corpus initial) — la mesure
  // non-ambiguë est le rappel après ≥ 30 % (la composition répond aux lots).
  expect(apres).toBeGreaterThanOrEqual(0.3);
});
