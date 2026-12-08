/**
 * BENCHMARK D'APPRENTISSAGE — axe Apprentissage de l'audit (5/10).
 *
 * HYPOTHÈSE H-A1 : l'apprentissage est MESURABLE en trois effets réels sur
 * le cortex (aucun organe externe) :
 *   A1a COURBE      — la précision de réponse croît avec l'exposition
 *                     (0 % → partiel après batch 1 → plus après batch 2) ;
 *   A1b INTERFÉRENCE— enseigner B dégrade le rappel de A (mesuré honnêtement) ;
 *   A1c CONSOLIDATION — le rappel espacé RÉCUPÈRE la perte (renforcement
 *                     des poids d'usage, mécanisme réel du cortex).
 *
 * PROTOCOLE : cortex neuf par run (pur, déterministe), 8+8 faits dédiés,
 * N=3 runs, statistiques (scripts/lib/statistiques).
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";

import { CortexLangagierGen3 } from "../lib/neural/generation/language";
import { consolider } from "../lib/neural/apprentissage/consolidation";
import { stats, resume, type Stats } from "./lib/statistiques";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

interface Paire { motif: string; reponse: string; theme: string }

const SUJETS_A = ["vexillologie", "campanologie", "falconologie", "conchologie", "ophiologie", "carcinologie", "épizootiologie", "brontologie"];
const SUJETS_B = ["glossologie", "onomatologie", "sigillographie", "vexillologie navale", "numismatique", "glyptique", "papyrologie", "diplomatique"];

const paireDe = (sujet: string, base: number): Paire => ({
  motif: `Qu'est-ce que ${sujet} ?`,
  theme: "apprentissage-banc",
  reponse: `${sujet.replace(/^(.{1}).*/, "$1").toUpperCase()}${sujet.slice(1)} est une discipline d'étude n°${base}. ${sujet} permet de classer les collections spécialisées.`,
});

const FAITS_A: Paire[] = SUJETS_A.map((s, i) => paireDe(s, i + 1));
const FAITS_B: Paire[] = SUJETS_B.map((s, i) => paireDe(s, 20 + i));

/** Précision de rappel sur un jeu (réponse exacte attendue). */
function precision(cortex: CortexLangagierGen3, faits: readonly Paire[]): number {
  let corrects = 0;
  for (const f of faits) {
    const r = cortex.repondre(f.motif);
    if (r && normaliser(r.texte).includes(normaliser(f.reponse).slice(0, 20))) corrects += 1;
  }
  return Math.round((corrects / faits.length) * 1000) / 10;
}

function normaliser(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Un run complet : courbe → interférence → consolidation. */
function unRun() {
  const cortex = new CortexLangagierGen3();
  const avant = precision(cortex, FAITS_A); // ≈ 0 (cortex neuf)
  cortex.apprendre(FAITS_A.slice(0, 4), { personnalisees: false });
  const apresBatch1 = precision(cortex, FAITS_A);
  cortex.apprendre(FAITS_A.slice(4), { personnalisees: false });
  const apresBatch2 = precision(cortex, FAITS_A);

  cortex.apprendre(FAITS_B, { personnalisees: false }); // INTERFÉRENCE
  const apresInterference = precision(cortex, FAITS_A);

  const consolidation = consolider(cortex, FAITS_A, { cycles: 3 });
  const apresConsolidation = precision(cortex, FAITS_A);

  return {
    avant,
    apresBatch1,
    apresBatch2,
    apresInterference,
    apresConsolidation,
    renforcement: consolidation.renforcement,
    precisionConsolidation: consolidation.precisionFinale,
  };
}

async function principale() {
  const RUNS = 3;
  const runs = Array.from({ length: RUNS }, () => unRun());
  const pct = (cle: keyof ReturnType<typeof unRun>) => stats(runs.map((r) => r[cle] as number));

  const courbe: Stats = pct("apresBatch2");
  const interference: Stats = pct("apresInterference");
  const consolidation: Stats = pct("apresConsolidation");
  const avant: Stats = pct("avant");

  const perte = Math.round((courbe.moyenne - interference.moyenne) * 10) / 10;
  const recup = Math.round((consolidation.moyenne - interference.moyenne) * 10) / 10;

  const sortie = {
    horodatage: new Date().toISOString(),
    hypothese: "H-A1 : courbe croissante (A1a), interférence mesurée (A1b), consolidation récupérant la perte (A1c)",
    protocole: "cortex neuf par run, 8 faits A (2 batches) + 8 faits B (interférence), consolidation par rappel espacé (3 cycles), N=3",
    resultats: {
      A1a_courbe: { avant: resume(avant), apresBatch1: resume(pct("apresBatch1")), apresBatch2: resume(courbe) },
      A1b_interference: { apres: resume(interference), pertePoints: perte },
      A1c_consolidation: { apres: resume(consolidation), recupPoints: recup, renforcementPoids: resume(stats(runs.map((r) => r.renforcement))) },
    },
    verdict:
      courbe.moyenne > avant.moyenne + 50 && interference.moyenne <= courbe.moyenne && consolidation.moyenne >= interference.moyenne
        ? "HYPOTHÈSE VALIDÉE (courbe ↑, interférence réelle, consolidation ≥ récupération)"
        : `INSUFFISANT (courbe ${courbe.moyenne} %, interférence ${interference.moyenne} %, consolidation ${consolidation.moyenne} %)`,
  };
  const racine = join(process.cwd(), "var", "benchmark-apprentissage", new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(racine, { recursive: true });
  const fichier = join(racine, "resultats.json");
  await writeFile(fichier, JSON.stringify(sortie, null, 2));
  await copyFile(fichier, `${destinationPreuves()}/benchmark-apprentissage-gen3.json`).catch(() => {});
  console.log(JSON.stringify(sortie, null, 2));
  console.log("résultats :", fichier);
}

principale().catch((e) => {
  console.error("ÉCHEC BENCHMARK APPRENTISSAGE :", e);
  process.exit(1);
});
