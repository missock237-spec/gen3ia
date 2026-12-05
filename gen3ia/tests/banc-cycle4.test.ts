import { expect, it } from "vitest";
import { readFileSync, statSync, existsSync } from "node:fs";
import { main } from "@/scripts/cycle4-natif";

/** BANC CYCLE 4 — AUTONOMIE TOTALE (zéro API) verrouillée au dépôt.
 *  Toute régression (création via API, garde-réseau permissif, qualité
 *  native sous les seuils, leçons non composées) fait échouer ce banc. */
const D = "/home/z/my-project/download/cycle4-natif";
const PY = "/home/z/my-project/gen3ia/scripts/organes-natifs-gen3.py";

it("cycle 4 : images, voix et film 100 % natifs, zéro API, qualité mesurée", { timeout: 900_000 }, async () => {
  const j = await main();

  // preuve mécanique zéro-API 1 : le garde-réseau lève sur tout socket
  expect(j.gardeReseau).toContain("VERROUILLÉ");

  // preuve mécanique zéro-API 2 : aucun import réseau dans l'organe natif,
  // et le verrou est bien installé à l'import
  const srcPy = readFileSync(PY, "utf8");
  expect(srcPy).toContain("_socket.socket = _refus");
  // aucun module réseau importé par l'organe natif (requests/urllib/http interdits)
  expect(srcPy).not.toMatch(/import\s+(requests|urllib|http\.client|websocket|aiohttp)/);
  expect(srcPy).not.toMatch(/from\s+(requests|urllib|http\.client|websocket|aiohttp)/);

  // preuve mécanique zéro-API 3 : l'orchestrateur n'appelle aucun service
  const srcTs = readFileSync("/home/z/my-project/gen3ia/scripts/cycle4-natif.ts", "utf8");
  expect(srcTs).not.toMatch(/fetch\(|z-ai|elevenlabs|eleven_labs|https?:\/\//);
  expect(srcTs).toMatch(/execFileSync\("python3"/);

  // images natives : 3 scènes, seuils de réalisme par type de scène
  expect(j.images.length).toBe(3);
  const seuils: Record<string, number> = { "phare-mer": 75, "ours-neige": 70, "observatoire-etoiles": 50 };
  for (const im of j.images) {
    expect(statSync(im.fichier).size).toBeGreaterThan(60_000);
    expect(im.metriques.entropie).toBeGreaterThan(3.4);
    expect(im.metriques.plage_dynamique).toBeGreaterThan(20);
    expect(im.metriques.score_realisme).toBeGreaterThan(seuils[im.scene]);
  }

  // voix native : script 100 % noyau, F0 dans la plage vocale, prosodie vivante
  expect(j.voix).not.toBeNull();
  expect(statSync(j.voix!.fichier).size).toBeGreaterThan(100_000);
  expect(existsSync(j.voix!.mp3)).toBe(true);
  expect(j.voix!.script.length).toBeGreaterThan(80);
  expect(j.voix!.metriques.f0_moyenne_hz).toBeGreaterThan(100);
  expect(j.voix!.metriques.f0_moyenne_hz).toBeLessThan(250);
  expect(j.voix!.metriques.prosodie_std).toBeGreaterThan(0.15);
  expect(j.voix!.metriques.duree_s).toBeGreaterThan(2);

  // film natif : 150 frames rendues localement, mouvement continu et lisse
  expect(j.film).not.toBeNull();
  expect(statSync(j.film!.fichier).size).toBeGreaterThan(800_000);
  expect(j.film!.frames).toBe(150);
  expect(j.film!.metriques.mouvement_moyen).toBeGreaterThan(0.0005);
  expect(j.film!.metriques.mouvement_moyen).toBeLessThan(0.25);
  expect(j.film!.metriques.lissite).toBeLessThan(0.05);

  // kit commercial : licence + 3 fiches
  expect(j.kit.length).toBe(4);
  expect(readFileSync(`${D}/kit-commercial/LICENCE.txt`, "utf8")).toContain("Zéro API");

  // auto-apprentissage : les 4 leçons composées après apprentissage
  expect(j.lecons.filter((l) => l.apres).length).toBe(4);
  expect(existsSync(`${D}/journal-gen3-cycle4.json`)).toBe(true);
});
