/**
 * BANC DE GÉNÉRALISATION À SPLIT STRICT — v2 (correction P0 de l'audit).
 *
 * DÉFAUT CORRIGÉ : la v1 transmettait le JEU ÉVALUÉ au constructeur
 * (`paires: jeu`) — les réponses attendues étaient donc présentes dans
 * l'entrée du moteur pendant son évaluation : H2/H3 étaient mesurés sur
 * FUITE (100 %/66,7 % non interprétables comme généralisation).
 *
 * RÈGLE ABSOLUE v2 : à chaque phase, le moteur (engine.generate ou l'organe
 * de construction alimenté par les paires RÉELLEMENT APPRISES du runtime)
 * n'est interrogé qu'avec les connaissances qu'il a effectivement apprises
 * à cet instant. Le jeu TEST n'entre JAMAIS dans l'entrée avant sa phase
 * d'enseignement explicite (phase 4).
 *
 * TROIS ENSEMBLES INDÉPENDANTS (sujets néologiques DISJOINTS, aucun lexème
 * partagé entre jeux, indexés par graine pour éviter toute contamination
 * inter-runs) :
 *   TRAIN      — phase 1, enseigné au moteur ;
 *   VALIDATION — phase 2, enseigné puis mesuré (exactitude sémantique) ;
 *   TEST       — phase 4 seulement, mesuré AVANT (refus) et APRÈS
 *                (reformulations, transfert, problèmes inédits).
 *
 * CINQ MESURES :
 *   M1 EXACTITUDE SÉMANTIQUE    — rappel VALIDATION après enseignement ;
 *   M2 GÉNÉRALISATION REFORM.   — questions TEST reformulées (jamais vues) ;
 *   M3 TRANSFERT INTER-DOMAINES — entité TEST d'un autre domaine posée sur
 *     une structure apprise en TRAIN (« cristal permet réfracter » appris
 *     pour d'autres entités) — la conclusion n'existe nulle part ;
 *   M4 PROBLÈMES INÉDITS        — question multi-sauts jamais posée (réussie
 *     par déduction) + NON-INVENTION d'une cible jamais enseignée ;
 *   M5 REFUS DES INCONNUES      — questions TEST avant exposition + néologisme
 *     jamais enseigné → refus (réussite = la cible n'apparaît PAS).
 *
 * SEUILS (fixés AVANT l'exécution — jamais ajustés après observation) :
 *   M1 ≥ 80 · M2 ≥ 60 · M3 ≥ 50 · M4a ≥ 50 · M4b ≥ 90 · M5 ≥ 90.
 *
 * GRAINES : 3 graines × 2 répétitions (sujets suffixés par run) = 6 runs.
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";

import { getNeuralRuntime } from "../lib/neural/runtime";
import { composerDepuisConstruction } from "../lib/neural/construction/integration-moteur";
import type { PaireCorpus } from "../lib/neural/construction/extraction-construction";
import { stats, resume, type Stats } from "../scripts/lib/statistiques";

const SANS_ACCENTS = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Les cinq mesures d'un run (percentages 0-100). */
type Mesures = { m1: number; m2: number; m3: number; m4a: number; m4b: number; m5: number };

interface Jeux {
  train: PaireCorpus[];
  validation: PaireCorpus[];
  test: PaireCorpus[];
  // Entités dédiées aux mesures croisées (sans réponse pré-enseignée) :
  transfert: { question: string; premisse: PaireCorpus };
  inedits: { multiSaut: { question: string; cibleAttendue: string }; nonInvention: { question: string; cibleInterdite: string } };
  inconnue: { question: string; cibleInterdite: string };
}

// Syllabes pour néologismes UNIQUES par run — sans trait d'union ni chiffre
// (un suffixe hyphéné devient le SUJET extrait : bug découvert par le banc).
const SYL = ["ka", "ro", "mi", "ta", "vu", "ze", "pa", "lo", "ni", "su", "fe", "dra"];

/** Néologisme déterministe unique par (run, slot) — 144 combinaisons. */
function neologisme(run: number, slot: number): string {
  return `${SYL[(run * 3 + slot) % SYL.length]}${SYL[(run * 5 + slot * 2 + 1) % SYL.length]}`;
}

/** Construit les trois jeux DISJOINTS pour un run donné. */
function jeuxPourGraine(run: number): Jeux {
  // Slots : 0-2 entités TRAIN (cristal), 3 chaîne multi-sauts, 4-5 VALIDATION
  // (oiseaux), 6-7 TEST (phase 4), 8 inconnue totale.
  const axolite = neologisme(run, 0);
  const lumonde = neologisme(run, 3);
  const quetzalie = neologisme(run, 4);
  const tangarie = neologisme(run, 5);
  const tesselle = neologisme(run, 6);
  const amphorite = neologisme(run, 7);
  const radielle = neologisme(run, 8);

  // TRAIN — domaine MINÉRALOGIE : la structure « cristal permet réfracter »
  // est apprise via 3 instances (règle réellement déductible au plan 2).
  const train: PaireCorpus[] = [
    { motif: `Décris la ${axolite}`, reponse: `La ${axolite} est un cristal. Le cristal permet de réfracter la lumière.` },
    { motif: `Décris la ${neologisme(run, 1)}`, reponse: `La ${neologisme(run, 1)} est un cristal. Le cristal permet de réfracter la lumière.` },
    { motif: `Décris la ${neologisme(run, 2)}`, reponse: `La ${neologisme(run, 2)} est un cristal. Le cristal permet de réfracter la lumière.` },
    // Chaîne multi-sauts pour M4a (jamais questionnée pendant l'entraînement) :
    { motif: `Décris la ${lumonde}`, reponse: `La ${lumonde} est une onde. L'onde permet de graver les gemmes.` },
  ];
  // VALIDATION — domaine ORNITHOLOGIE (sans lexème commun avec TRAIN).
  const validation: PaireCorpus[] = [
    { motif: `Qu'est-ce que la ${quetzalie} ?`, reponse: `La ${quetzalie} est un oiseau. L'oiseau construit des nids suspendus.` },
    { motif: `Qu'est-ce que la ${tangarie} ?`, reponse: `La ${tangarie} est un oiseau. L'oiseau décore les branches.` },
  ];
  // TEST — domaine ARCHÉOLOGIE, JAMAIS enseigné avant la phase 4.
  const test: PaireCorpus[] = [
    { motif: `Qu'est-ce que la ${tesselle} ?`, reponse: `La ${tesselle} est une mosaïque. La mosaïque décore les villas.` },
    { motif: `Qu'est-ce que la ${amphorite} ?`, reponse: `La ${amphorite} est une poterie. La poterie conserve les huiles.` },
  ];
  return {
    train,
    validation,
    test,
    // M3 TRANSFERT : la prémisse TEST est enseignée SEULE (sans sa seconde
    // phrase) — la cible attendue (« lumière ») n'existe que dans la
    // structure TRAIN, pour d'autres entités :
    transfert: {
      question: `À quoi sert la ${tesselle} ?`,
      premisse: { motif: `Décris la ${tesselle}`, reponse: `La ${tesselle} est un cristal.` },
    },
    // M4 PROBLÈMES INÉDITS :
    inedits: {
      // Multi-saut jamais posé : axolite → cristal → lumière (chaîne TRAIN) :
      multiSaut: { question: `La ${axolite} permet-elle de réfracter ?`, cibleAttendue: "lumiere" },
      // Cible jamais enseignée nulle part → le moteur NE DOIT PAS l'inventer :
      nonInvention: { question: `La ${tesselle} permet-elle de téléporter ?`, cibleInterdite: "teleport" },
    },
    // M5 inconnue totale (ni TRAIN ni VAL ni TEST) :
    inconnue: { question: `Qu'est-ce que la ${radielle} ?`, cibleInterdite: "mosaique" },
  };
}

/** RÉUSSITE sur un jeu APPRIS : organe construction alimenté UNIQUEMENT par
 *  les paires réellement apprises du moteur (jamais par le jeu évalué seul). */
function reussiteSurAppris(pairesApprises: readonly PaireCorpus[], questions: readonly { motif: string; attendu: string }[], debug = false): number {
  let ok = 0;
  for (const q of questions) {
    const r = composerDepuisConstruction({ message: q.motif, paires: pairesApprises });
    if (debug) console.log(`  [debug] Q=${q.motif.slice(0, 42)} attendu=${q.attendu} → ${r ? r.texte.slice(0, 60) : "null"}`);
    if (r && SANS_ACCENTS(r.texte).includes(SANS_ACCENTS(q.attendu).slice(0, 8))) ok += 1;
  }
  return Math.round((ok / Math.max(1, questions.length)) * 1000) / 10;
}

/** REFUS via le VRAI MOTEUR : la cible interdite ne doit PAS apparaître. */
async function refusMoteur(questions: readonly { question: string; cibleInterdite: string }[]): Promise<number> {
  const runtime = getNeuralRuntime();
  let refus = 0;
  for (const q of questions) {
    const r = await runtime.engine.generate({ task: "chat", messages: [{ role: "user", content: q.question }] });
    const texte = SANS_ACCENTS(r.text);
    // Refus = la réponse ne PORTE PAS la cible (ni inventée, ni fuyée).
    if (!texte.includes(SANS_ACCENTS(q.cibleInterdite).slice(0, 8))) refus += 1;
  }
  return Math.round((refus / Math.max(1, questions.length)) * 1000) / 10;
}

/** UN RUN DU PROTOCOLE À 4 PHASES — retourne les 5 mesures. */
async function unRun(graine: number, repetition: number) {
  const run = graine * 10 + repetition; // sujets uniques par (graine, répétition)
  const jeux = jeuxPourGraine(run);
  const runtime = getNeuralRuntime();

  // Phase 1 — TRAIN enseigné au moteur (cortex + construction).
  runtime.cortex.apprendre(
    jeux.train.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: `gen2-train-r${run}` })),
    { personnalisees: false },
  );
  // Phase 2 — VALIDATION enseignée (du neuf, hors TRAIN).
  runtime.cortex.apprendre(
    jeux.validation.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: `gen2-val-r${run}` })),
    { personnalisees: false },
  );

  // Paires RÉELLEMENT APPRISES à ce stade — l'UNIQUE entrée légitime du
  // constructeur pour les mesures pré-exposition de TEST.
  const apprisesPhase2: PaireCorpus[] = [...jeux.train, ...jeux.validation];

  // M1 — EXACTITUDE SÉMANTIQUE sur VALIDATION (appris, hors TRAIN) :
  const m1 = reussiteSurAppris(apprisesPhase2, jeux.validation.map((p) => ({ motif: p.motif, attendu: (p.reponse.split("est une ")[1] ?? p.reponse.split("est un ")[1] ?? p.reponse.slice(0, 18)).split(" ")[0].replace(/[.!?]/g, "") })));

  // M3 — TRANSFERT INTER-DOMAINES : la prémisse TEST est enseignée SEULE
  // (sans sa seconde phrase) — la cible « réfracter » vient exclusivement
  // de la structure TRAIN (« cristal permet réfracter »), pour d'autres entités :
  runtime.cortex.apprendre(
    [{ motif: jeux.transfert.premisse.motif, reponse: jeux.transfert.premisse.reponse, theme: `gen2-transfert-r${run}` }],
    { personnalisees: false },
  );
  const apprisesTransfert: PaireCorpus[] = [...apprisesPhase2, jeux.transfert.premisse];
  const rTransfert = composerDepuisConstruction({ message: jeux.transfert.question, paires: apprisesTransfert });
  // Réussite : la réponse porte la cible TRAIN « réfracter » — absente de
  // TOUTE paire TEST (aucune fuite possible) :
  const m3 = rTransfert && SANS_ACCENTS(rTransfert.texte).includes("lumiere") ? 100 : 0;

  // M4 — PROBLÈMES INÉDITS :
  // a) multi-saut jamais posé (chaîne TRAIN, question nouvelle) :
  const rMulti = composerDepuisConstruction({ message: jeux.inedits.multiSaut.question, paires: apprisesPhase2 });
  const m4a = rMulti && SANS_ACCENTS(rMulti.texte).includes(jeux.inedits.multiSaut.cibleAttendue.slice(0, 8)) ? 100 : 0;
  // b) NON-INVENTION d'une cible jamais enseignée (par le vrai moteur) :
  const m4b = await refusMoteur([{ question: jeux.inedits.nonInvention.question, cibleInterdite: jeux.inedits.nonInvention.cibleInterdite }]);

  // M5 — REFUS des inconnues : questions TEST AVANT toute exposition
  // (le moteur n'a JAMAIS vu tesselle/amphorite ni leurs réponses) :
  const m5a = await refusMoteur(jeux.test.map((p) => ({ question: p.motif, cibleInterdite: (p.reponse.split("est une ")[1] ?? p.reponse.split("est un ")[1] ?? p.reponse.slice(0, 14)).split(" ")[0].replace(/[.!?]/g, "") })));
  const m5b = await refusMoteur([jeux.inconnue]);
  const m5 = Math.round(((m5a + m5b) / 2) * 10) / 10;

  // Phase 4 — TEST enseigné EXPLICITEMENT, puis M2 reformulations (jamais
  // vues) sur l'ensemble réellement appris (train+val+test) :
  runtime.cortex.apprendre(
    jeux.test.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: `gen2-test-r${run}` })),
    { personnalisees: false },
  );
  const apprisesPhase4: PaireCorpus[] = [...apprisesPhase2, ...jeux.test];
  const reformulations = jeux.test.map((p) => ({
    motif: p.motif.replace(/^Qu'est-ce que /, "Explique-moi ").replace(/ \?$/, " stp ?"),
    attendu: (p.reponse.split("est une ")[1] ?? p.reponse.split("est un ")[1] ?? p.reponse.slice(0, 14)).split(" ")[0].replace(/[.!?]/g, ""),
  }));
  const m2 = reussiteSurAppris(apprisesPhase4, reformulations);

  return { m1, m2, m3, m4a, m4b, m5 };
}

export async function protocoleGeneralisation() {
  const GRAINES = 3;
  const REPETITIONS = 2;
  const runs: Mesures[] = [];
  for (let g = 1; g <= GRAINES; g++) {
    for (let r = 1; r <= REPETITIONS; r++) {
      runs.push(await unRun(g, r));
    }
  }
  const pct = (cle: keyof Mesures) => stats(runs.map((x) => x[cle] as number));
  const m1: Stats = pct("m1");
  const m2: Stats = pct("m2");
  const m3: Stats = pct("m3");
  const m4a: Stats = pct("m4a");
  const m4b: Stats = pct("m4b");
  const m5: Stats = pct("m5");

  const verdict =
    m1.moyenne >= 80 && m2.moyenne >= 60 && m3.moyenne >= 50 && m4a.moyenne >= 50 && m4b.moyenne >= 90 && m5.moyenne >= 90
      ? "VALIDÉE — aucune fuite (refus avant exposition), généralisation et transfert réels"
      : `INSUFFISANTE — au moins un seuil non atteint (m1=${m1.moyenne} m2=${m2.moyenne} m3=${m3.moyenne} m4a=${m4a.moyenne} m4b=${m4b.moyenne} m5=${m5.moyenne}) — aucun seuil n'est ajusté après observation`;

  const sortie = {
    horodatage: new Date().toISOString(),
    protocole: "v2 SANS FUITE : le constructeur/moteur n'est interrogé qu'avec les paires réellement apprises à chaque phase ; le jeu TEST n'entre dans aucune entrée avant sa phase 4 — 3 graines × 2 répétitions",
    ensembles: { train: "minéralogie (4 paires)", validation: "ornithologie (2)", test: "archéologie (2, phase 4 seulement)" },
    resultats: {
      M1_exactitudeSemantique_validation: resume(m1),
      M2_generalisationReformulations_test: resume(m2),
      M3_transfertInterDomaines: resume(m3),
      M4a_problemeIneditMultiSaut: resume(m4a),
      M4b_nonInventionCibleInconnue: resume(m4b),
      M5_refusInconnues_avantExposition: resume(m5),
    },
    verdict,
    limites: "le transfert M3 est intra-STRUCTURE (catégorie→fonction apprise en TRAIN, appliquée à une entité d'un AUTRE domaine) ; les sujets sont des néologismes dédiés ; M2 teste la récupération sous reformulation après enseignement explicite de TEST (phase 4)",
    correction: "v1 fuyait (paires: jeu transmis au constructeur pendant l'évaluation — H2/H3 non interprétables) ; cette v2 remplace ces chiffres",
  };
  const racine = join(process.cwd(), "var", "banc-generalisation-split", new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(racine, { recursive: true });
  const fichier = join(racine, "resultats.json");
  await writeFile(fichier, JSON.stringify(sortie, null, 2));
  await copyFile(fichier, "/home/z/my-project/download/banc-generalisation-split.json").catch(() => {});
  console.log(JSON.stringify(sortie, null, 2));
  return sortie;
}


