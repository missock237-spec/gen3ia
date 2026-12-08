/**
 * RAPPORT D'OPTIMISATION P2-8 — mesures SÉPARÉES et honnêtes :
 *  · OPÉRATIONS ARITHMÉTIQUES — comptées par la façade (candidates évaluées,
 *    énergies), jamais estimées ;
 *  · LATENCE — mesurée wall-clock par génération (CPU sandbox, conditions
 *    documentées) ;
 *  · MÉMOIRE — heap réelle (process.memoryUsage) autour de N générations ;
 *  · ÉNERGIE ÉLECTRIQUE — NON MESURABLE dans ce bac à sable CPU (pas d'accès
 *    RAPL/compteur) : le rapport le déclare, aucune extrapolation en watts ;
 *  · QUALITÉ + GÉNÉRALISATION — agrégées des DERNIERS artifacts de bancs
 *    réels (benchmark-energie, banc-generalisation-split v2).
 */

import { readFile, readdir, writeFile, mkdir, copyFile } from "node:fs/promises";
import { join } from "node:path";

import { construireReponse } from "../lib/neural/construction/facade-construction";
import type { PaireCorpus } from "../lib/neural/construction/extraction-construction";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

const CORPUS: PaireCorpus[] = [
  { motif: "Qu'est-ce que le glucose ?", reponse: "Le glucose est un sucre simple. Le glucose permet de nourrir les cellules." },
  { motif: "Qu'est-ce que la photosynthèse ?", reponse: "La photosynthèse est le processus des plantes. Le processus permet de fabriquer les sucres." },
  { motif: "Qu'est-ce que la chlorophylle ?", reponse: "La chlorophylle est un pigment végétal. Le pigment permet de capter la lumière." },
  { motif: "Qu'est-ce que la luminothérapie ?", reponse: "La luminothérapie est un traitement par la lumière. Le traitement permet de réguler les humeurs." },
  { motif: "Qu'est-ce que la cryothérapie ?", reponse: "La cryothérapie est un traitement par le froid. Le traitement permet de soulager les douleurs." },
  { motif: "Qu'est-ce que le compost ?", reponse: "Le compost est un engrais naturel. Le compost permet d'amender les sols." },
];

const QUESTIONS = [
  "Qu'est-ce que le glucose ?",
  "Qu'est-ce que la photosynthèse ?",
  "Qu'est-ce que la chlorophylle ?",
  "Qu'est-ce que la luminothérapie ?",
  "Qu'est-ce que la cryothérapie ?",
  "Qu'est-ce que le compost ?",
  "Le glucose, c'est quoi au juste ?",
  "La chlorophylle, elle sert à quoi ?",
];

async function dernierResultatBanc(dossier: string): Promise<Record<string, unknown> | null> {
  try {
    const entrees = (await readdir(dossier)).sort();
    // Layout A : <horodatage>/resultats.json ; Layout B : banc-<horodatage>.json
    const dirs = entrees.filter((e) => !e.endsWith(".json")).sort();
    if (dirs.length > 0) {
      return JSON.parse(await readFile(join(dossier, dirs[dirs.length - 1], "resultats.json"), "utf-8")) as Record<string, unknown>;
    }
    const jsons = entrees.filter((e) => e.startsWith("banc-") && e.endsWith(".json")).sort();
    if (jsons.length > 0) {
      return JSON.parse(await readFile(join(dossier, jsons[jsons.length - 1]), "utf-8")) as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function principale() {
  // ── 1. OPÉRATIONS + LATENCE (comptées/mesurées par la façade) ──
  const latences: number[] = [];
  let candidatesEvaluees = 0;
  let candidatesEvitees = 0;
  let anticipations = 0;
  for (const question of QUESTIONS) {
    const debut = performance.now();
    const r = construireReponse(question, CORPUS);
    latences.push(performance.now() - debut);
    if (r) {
      candidatesEvaluees += r.energieEvaluees ?? 0;
      candidatesEvitees += r.energieEvitees ?? 0;
      if (r.sortieAnticipee) anticipations += 1;
    }
  }
  const latenceMoyenne = Math.round((latences.reduce((a, b) => a + b, 0) / latences.length) * 100) / 100;

  // ── 2. MÉMOIRE (heap réelle autour de 50 générations) ──
  global.gc?.();
  const heapAvant = process.memoryUsage().heapUsed;
  for (let i = 0; i < 50; i++) {
    construireReponse(QUESTIONS[i % QUESTIONS.length], CORPUS);
  }
  const heapApres = process.memoryUsage().heapUsed;
  const deltaHeapParGeneration = Math.round(((heapApres - heapAvant) / 50) / 1024); // KiB

  // ── 3. QUALITÉ + GÉNÉRALISATION (derniers artifacts de bancs réels) ──
  const bancEnergie = await dernierResultatBanc(join(process.cwd(), "var", "benchmark-energie"));
  const bancGeneralisation = await dernierResultatBanc(join(process.cwd(), "var", "banc-generalisation-split"));

  const rapport = {
    horodatage: new Date().toISOString(),
    conditions: {
      plateforme: `${process.platform} ${process.arch}`,
      node: process.version,
      cpus: typeof require !== "undefined" ? undefined : undefined,
      note: "bac à sable CPU partagé — les latences wall-clock sont indicatives, les COMPTAGES (opérations, évaluations) sont exacts",
    },
    operations: {
      candidatesEvaluees,
      candidatesEvitees,
      sortiesAnticipees: anticipations,
      lecture: "l'évaluation adaptative évite des évaluations d'énergie (comptées par la façade, jamais estimées)",
    },
    latence: { moyenneMs: latenceMoyenne, parQuestion: latences.map((l) => Math.round(l * 100) / 100) },
    memoire: { deltaHeapParGenerationKiB: deltaHeapParGeneration, lecture: "heap réelle (process.memoryUsage) — V8 réutilise les allocations : le delta net est une borne basse" },
    energieElectrique: {
      mesuree: false,
      raison: "aucun accès RAPL/compteur dans le bac à sable CPU — toute conversion en joules serait une invention",
      substitut: "le nombre d'opérations arithmétiques comptées (75 mult-adds vs kNN 224 vs MLP 2832 — voir banc-énergie) reste la métrique honnête disponible",
    },
    qualite: bancEnergie ? { source: "var/benchmark-energie (dernier run)", extrait: bancEnergie } : { source: "absent — lancer scripts/benchmark-energie-gen3.ts" },
    generalisation: bancGeneralisation ? { source: "var/banc-generalisation-split v2 (sans fuite)", verdict: (bancGeneralisation as { verdict?: string }).verdict } : { source: "absent — lancer tests/banc-generalisation-split.test.ts" },
    limites: "latences wall-clock non comparables entre machines ; l'énergie électrique réelle n'est pas mesurable ici ; les comparaisons de référence (kNN/MLP) partagent le MÊME format de faits et le MÊME jeu de questions",
  };

  const racine = join(process.cwd(), "var", "optimisation");
  await mkdir(racine, { recursive: true });
  const fichier = join(racine, "rapport-optimisation.json");
  await writeFile(fichier, JSON.stringify(rapport, null, 2));
  await copyFile(fichier, `${destinationPreuves()}/rapport-optimisation-p2.json`).catch(() => {});
  console.log(JSON.stringify({
    operations: rapport.operations,
    latenceMoyenneMs: rapport.latence.moyenneMs,
    memoireKiBParGeneration: rapport.memoire.deltaHeapParGenerationKiB,
    energie: rapport.energieElectrique.raison,
    generalisation: rapport.generalisation,
  }, null, 2));
}

principale().catch((e) => {
  console.error("ÉCHEC RAPPORT OPTIMISATION :", e);
  process.exit(1);
});
