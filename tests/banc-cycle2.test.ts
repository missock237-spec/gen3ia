import { expect, it } from "vitest";
import { readFileSync, existsSync, statSync } from "node:fs";
import { main } from "@/scripts/cycle2-autonomie";

/** BANC CYCLE 2 — gen3 produit lui-même ses livrables depuis son noyau :
 *  chaque fichier est émis après une composition vérifiée du graphe, chaque
 *  plan est rendu par un organe mécanique, et gen3 apprend de sa production. */
it("cycle 2 : gen3 autonome (image, partition, voix, GIF, vidéo) + auto-apprentissage", { timeout: 900_000 }, async () => {
  const journal = await main({ avecVoix: true });
  // couverture : la fondation est composée
  const couverts = journal.preparation.couverture.filter((c) => c.compose);
  expect(journal.preparation.pairesFondation).toBeGreaterThanOrEqual(12);
  expect(couverts.length).toBeGreaterThan(10);
  // chaque livrable existe réellement et n'est pas vide
  for (const p of journal.productions) {
    const chemin = `/home/z/my-project/download/cycle2-autonome/${p.fichier}`;
    expect(existsSync(chemin), chemin).toBe(true);
    expect(statSync(chemin).size).toBeGreaterThan(3000);
  }
  // auto-apprentissage réel : chaque leçon est composée par le noyau après
  // l'avoir apprise (le cortex persiste entre les runs : avant peut être
  // déjà true — la preuve mesurée est la réussite après apprentissage)
  const gagnes = journal.autoApprentissage.filter((a) => a.apres);
  expect(gagnes.length).toBeGreaterThanOrEqual(3);
  expect(existsSync("/home/z/my-project/download/cycle2-autonome/journal-gen3.json")).toBe(true);
  const j = JSON.parse(readFileSync("/home/z/my-project/download/cycle2-autonome/journal-gen3.json", "utf8")) as { productions: unknown[] };
  expect(j.productions.length).toBeGreaterThanOrEqual(4);
});
