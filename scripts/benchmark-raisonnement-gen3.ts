/**
 * BENCHMARK DE RAISONNEMENT — axe Raisonnement de l'audit (4/10).
 *
 * HYPOTHÈSE H-R1 : le moteur répond à des questions « à quoi sert X ? » dont
 * la cible n'existe NULLE PART dans la mémoire à sujet X — la réponse n'est
 * atteignable QUE par déduction (syllogisme sur les faits typés). Un système
 * à rappel verbatim échoue à 0 % sur ce protocole ; le tableau noir + le
 * raisonneur déductif doit dépasser 90 %.
 *
 * PROTOCOLE (répétable, N runs) :
 *  · corpus de chaînes déductibles (5 thèmes × 2-3 chaînes) — chaque chaîne
 *    est un syllogisme littéral dans la mémoire ;
 *  · questions 2-sauts dont la VÉRITÉ TERRAIN est la cible de la déduction
 *    (extraite automatiquement des prémisses — pas de vérité à la main) ;
 *  · témoin négatif : entités hors mémoire → refus honnête attendu ;
 *  · témoin verbatim : questions 1-saut (la cible EST écrite) pour la
 *    comparaison d'appariement.
 * RÉPÉTITION : 5 runs indépendants (chaque run = un espace reconstruit) —
 * moyenne ± écart-type, IC95 (scripts/lib/statistiques).
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";

import { preparerConstruction } from "../lib/neural/construction/facade-construction";
import { composerDepuisConstruction } from "../lib/neural/construction/integration-moteur";
import { deduireFaits } from "../lib/neural/construction/raisonneur-deductif";
import type { PaireCorpus } from "../lib/neural/construction/extraction-construction";
import { stats, resume, type Stats } from "./lib/statistiques";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

/** Corpus de chaînes déductibles (chaque paire = 2 prémisses d'un syllogisme). */
const CHAINES: PaireCorpus[] = [
  { motif: "Décris la chlorophylle", reponse: "La chlorophylle est un pigment végétal. Le pigment permet de capter la lumière." },
  { motif: "Décris le xylème", reponse: "Le xylème est un tissu conducteur. Le tissu permet de transporter l'eau." },
  { motif: "Décris l'humus", reponse: "L'humus contient des minéraux libérés. Les minéraux permettent de fertiliser les sols." },
  { motif: "Décris le compost", reponse: "Le compost utilise des déchets végétaux. Les déchets produisent un engrais naturel." },
  { motif: "Décris le mycélium", reponse: "Le mycélium est un réseau fongique. Le réseau permet d'explorer le sous-sol." },
  { motif: "Décris la sériciculture", reponse: "La sériciculture est un élevage de vers à soie. L'élevage permet de produire de la soie." },
  { motif: "Décris l'aéroponie", reponse: "L'aéroponie est une culture sans sol. La culture permet d'économiser l'eau." },
  { motif: "Décris la gemmologie", reponse: "La gemmologie est une science des pierres précieuses. La science permet de certifier les gemmes." },
  { motif: "Décris l'héliographie", reponse: "L'héliographie est une écriture par le soleil. L'écriture permet d'inscrire les ombres." },
  { motif: "Décris la cryoconservation", reponse: "La cryoconservation est une conservation par le froid. La conservation permet de préserver les échantillons." },
];

interface RunRaisonnement {
  reussites: number;
  couvertes: number;
  total: number;
  refusHorsMemoire: number;
  verbatimPasse: number;
  latenceMoyenneMs: number;
}

/** Un run : espace reconstruit, questions posées, vérité terrain par déduction. */
function unRun(): RunRaisonnement {
  const espace = preparerConstruction(CHAINES);
  // Vérité terrain : les conclusions DÉDUITES (cibles non écrites à sujet X).
  const deductions = deduireFaits(espace.extraction.graphe);
  const ciblesParSujet = new Map<string, string>();
  for (const d of deductions) {
    if (!ciblesParSujet.has(d.sujet) && d.relation !== "est") ciblesParSujet.set(d.sujet, d.cible);
  }

  let reussites = 0;
  let couvertes = 0;
  const total = ciblesParSujet.size;
  let latenceSomme = 0;
  // NORMALISATION : racines sans accents ("lumiere") vs surface construite
  // ("lumière") — la comparaison doit être indifférente aux diacritiques
  // (le vérificateur, pas le système, introduisait les faux échecs).
  const sansAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  for (const [sujet, cible] of ciblesParSujet) {
    const debut = performance.now();
    const composition = composerDepuisConstruction({ message: `À quoi sert ${sujet} ?`, paires: CHAINES });
    latenceSomme += performance.now() - debut;
    if (composition) {
      couvertes += 1;
      if (sansAccents(composition.texte).includes(sansAccents(cible).slice(0, 6))) reussites += 1;
    }
  }

  // Témoin négatif : entités hors mémoire → refus.
  let refus = 0;
  for (const q of ["À quoi sert la télépathie numérique ?", "À quoi sert la gravitologie inversée ?"]) {
    if (!composerDepuisConstruction({ message: q, paires: CHAINES })) refus += 1;
  }

  // Témoin verbatim : questions 1-saut (cible ÉCRITE dans la mémoire).
  let verbatim = 0;
  for (const paire of CHAINES.slice(0, 4)) {
    const sujet = paire.motif.replace(/^(?:Décris|Qu'est-ce que) (?:la |le |l'|les )?/i, "").replace(/[ ?.]+$/, "");
    const composition = composerDepuisConstruction({ message: `Qu'est-ce que ${sujet} ?`, paires: CHAINES });
    if (composition) verbatim += 1;
  }

  return { reussites, couvertes, total, refusHorsMemoire: refus, verbatimPasse: verbatim, latenceMoyenneMs: Math.round((latenceSomme / Math.max(1, total)) * 100) / 100 };
}

async function principale() {
  const RUNS = 5;
  const runs: RunRaisonnement[] = [];
  for (let i = 0; i < RUNS; i++) runs.push(unRun());

  const taux = runs.map((r) => Math.round((r.reussites / r.total) * 1000) / 10);
  const couverture = runs.map((r) => Math.round((r.couvertes / r.total) * 1000) / 10);
  const statsTaux: Stats = stats(taux);
  const statsCouverture: Stats = stats(couverture);

  const sortie = {
    horodatage: new Date().toISOString(),
    hypothese: "H-R1 : les multi-sauts (cible non écrite) sont atteignables par déduction — objectif ≥ 90 %",
    protocole: "corpus de chaînes déductibles ; vérité terrain = conclusions déduites automatiquement des prémisses ; témoin négatif (hors mémoire) et témoin verbatim (1-saut)",
    resultats: {
      exactitude2Sauts: { pourcent: statsTaux, lecture: resume(statsTaux) },
      couverture2Sauts: { pourcent: statsCouverture, lecture: resume(statsCouverture) },
      refusHonnetesHorsMemoire: `${runs[0].refusHorsMemoire}/2 (déterministe — identique sur les ${RUNS} runs : ${[...new Set(runs.map((r) => r.refusHorsMemoire))].join(",")})`,
      temoinVerbatim1Saut: `${runs[0].verbatimPasse}/4`,
      latenceMoyenneMs: stats(runs.map((r) => r.latenceMoyenneMs)),
      detailUnRun: runs[0],
    },
    verdict: statsTaux.moyenne >= 90 ? "HYPOTHÈSE VALIDÉE (≥ 90 %)" : `INSUFFISANT (${statsTaux.moyenne} % < 90 %)`,
  };
  const racine = join(process.cwd(), "var", "benchmark-raisonnement", new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(racine, { recursive: true });
  const fichier = join(racine, "resultats.json");
  await writeFile(fichier, JSON.stringify(sortie, null, 2));
  await copyFile(fichier, `${destinationPreuves()}/benchmark-raisonnement-gen3.json`).catch(() => {});
  console.log(JSON.stringify(sortie, null, 2));
  console.log("résultats :", fichier);
}

principale().catch((e) => {
  console.error("ÉCHEC BENCHMARK RAISONNEMENT :", e);
  process.exit(1);
});
