import { expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { main } from "@/scripts/entrainement-agnes";

/** BANC — boucle propriétaire : AGNES génère des données de qualité,
 *  gen3 est entraîné à chaque lot, l'amélioration est mesurée. */
it("AGNES → gen3 : les lots sont générés, entraînés, mesurés", { timeout: 900_000 }, async () => {
  await main({ lots: 10, parLot: 12 });
  expect(existsSync("data/entrainement-agnes/manifeste.json")).toBe(true);
  const m = JSON.parse(readFileSync("data/entrainement-agnes/manifeste.json", "utf8")) as {
    totalPairesEntrainees: number;
    lots: Array<{ genere: number; apres: number; avant: number }>;
    audio: string;
  };
  expect(m.totalPairesEntrainees).toBeGreaterThan(40);
  const lotsActifs = m.lots.filter((l) => l.genere > 0);
  expect(lotsActifs.length).toBeGreaterThan(4);
}, );
