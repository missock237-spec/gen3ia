import { expect, it } from "vitest";
import { readFileSync, statSync, existsSync } from "node:fs";
import { main } from "@/scripts/cycle3-multimodal";

/** BANC CYCLE 3 — capacités multimodales réelles de gen3, verrouillées au
 *  dépôt : toute régression (image, voix fr, film, sites, entraînement,
 *  originalité, leçons) fait échouer ce banc. */
const D = "/home/z/my-project/download/cycle3-multimodal";

it("cycle 3 : photoréalisme, voix naturelle, film, sites web + entraînement progressif", { timeout: 900_000 }, async () => {
  const j = await main();

  // images photoréalistes : 3 fichiers lourds, 3 graines distinctes (originalité)
  expect(j.productions.filter((p) => p.livrable.startsWith("Image photoréaliste")).length).toBe(3);
  for (const p of j.productions.filter((p) => p.livrable.startsWith("Image photoréaliste")))
    expect(statSync(p.fichier).size).toBeGreaterThan(80_000);
  const graines = j.originalite.map((o) => o.graine);
  expect(new Set(graines).size).toBe(3);
  expect(j.originalite[1].distanceLexicale).toBeGreaterThan(0);

  // voix naturelle française : script 100 % noyau, rendu organe
  const voix = j.productions.find((p) => p.livrable === "Voix naturelle française");
  expect(voix, "voix française produite").toBeDefined();
  expect(statSync(voix!.fichier).size).toBeGreaterThan(5000);
  expect(voix!.composition!.length).toBeGreaterThan(90);

  // film cinématographique : organe vidéo neuronal (1080p, audio)
  const film = j.productions.find((p) => p.livrable === "Film cinématographique");
  expect(film, "film produit").toBeDefined();
  expect(statSync(film!.fichier).size).toBeGreaterThan(100_000);
  expect(film!.brief).toMatch(/Cinematic/);

  // sites web : 3 pages valides et responsives, sans placeholder
  expect(j.web.length).toBe(3);
  for (const s of j.web) {
    const html = readFileSync(s.fichier, "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('name="viewport"');
    expect(html).not.toMatch(/XXX|TODO|undefined|NaN/);
    expect(s.sections).toBeGreaterThanOrEqual(3);
  }

  // entraînement progressif réel : lots créés, appris, mesurés
  expect(j.entrainement.lots.length).toBeGreaterThan(0);
  expect(j.entrainement.totalRun).toBeGreaterThan(2000);
  expect(j.entrainement.cible).toBe(10_000_000_000);
  expect(j.entrainement.plafondMateriel.length).toBeGreaterThan(40);

  // auto-apprentissage : les 4 leçons composées après apprentissage
  expect(j.autoApprentissage.filter((a) => a.apres).length).toBe(4);
  expect(existsSync(`${D}/journal-gen3-cycle3.json`)).toBe(true);
});
