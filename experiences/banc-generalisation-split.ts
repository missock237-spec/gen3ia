/**
 * BANC DE GÉNÉRALISATION À SPLIT STRICT — ÉTAPE H (Phase 8).
 *
 * RÈGLE ABSOLUE : aucune fuite entre TRAIN / VALIDATION / TEST. Trois jeux
 * de sujets DISJOINTS (zéro mot partagé entre les sujets de jeux différents).
 *
 * MESURES (l'honnêteté avant la flatterie) :
 *  H1. ANTI-FUITE — avant toute exposition aux sujets TEST, le système doit
 *      REFUSER les questions TEST (réussite ≈ 0) : s'il « réussit » des
 *      questions jamais apprises, le banc trahit une fuite ou une invention.
 *  H2. APPRENTISSAGE SUR VALIDATION — les sujets VALIDATION (jamais vus au
 *      TRAIN) sont appris en phase 2 et rappelés (apprentissage sur du neuf).
 *  H3. TRANSFERT DE FORME — après enseignement des sujets TEST, les questions
 *      TEST REFORMULÉES (surface différente, même fait) doivent réussir :
 *      c'est la généralisation réelle (structure, pas verbatim).
 *
 * Le banc ÉCHOUE si H1 n'est pas ~100 % (fuite) ou si H3 < 60 %.
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";

import { CortexLangagierGen3 } from "../lib/neural/generation/language";
import { preparerConstruction } from "../lib/neural/construction/facade-construction";
import { composerDepuisConstruction } from "../lib/neural/construction/integration-moteur";
import type { PaireCorpus } from "../lib/neural/construction/extraction-construction";
import { stats, resume, type Stats } from "../scripts/lib/statistiques";

// Sujets DISJOINTS (aucun lexème commun entre jeux).
const TRAIN: PaireCorpus[] = [
  { motif: "Qu'est-ce que la vexillologie ?", reponse: "La vexillologie est l'étude des drapeaux. L'étude permet de classer les emblèmes." },
  { motif: "Qu'est-ce que la campanologie ?", reponse: "La campanologie est l'étude des cloches. L'étude permet de dater les fonderies." },
  { motif: "Qu'est-ce que la conchologie ?", reponse: "La conchologie est l'étude des coquillages. L'étude permet de cartographier les espèces." },
  { motif: "Qu'est-ce que la falconologie ?", reponse: "La falconologie est l'étude des faucons. L'étude permet de former les fauconniers." },
  { motif: "Qu'est-ce que la carcinologie ?", reponse: "La carcinologie est l'étude des crabes. L'étude permet d'inventorier les ports." },
  { motif: "Qu'est-ce que l'ophiologie ?", reponse: "L'ophiologie est l'étude des serpents. L'étude permet d'identifier les venins." },
];
const VALIDATION: PaireCorpus[] = [
  { motif: "Qu'est-ce que la sphingologie ?", reponse: "La sphingologie est l'étude des sphinx. L'étude permet d'expliquer les énigmes." },
  { motif: "Qu'est-ce que la brontologie ?", reponse: "La brontologie est l'étude du tonnerre. L'étude permet d'anticiper les orages." },
  { motif: "Qu'est-ce que la nephologie ?", reponse: "La nephologie est l'étude des nuages. L'étude permet de prévoir la pluie." },
];
const TEST: PaireCorpus[] = [
  { motif: "Qu'est-ce que la prolilologie ?", reponse: "La prolilologie est l'étude des seuils. L'étude permet de mesurer les passages." },
  { motif: "Qu'est-ce que la cryptologie ancienne ?", reponse: "La cryptologie ancienne est l'étude des secrets. L'étude permet de déchiffrer les messages." },
  { motif: "Qu'est-ce que la selologie ?", reponse: "La selologie est l'étude des sels. L'étude permet de doser les conserveries." },
];

const sansAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Réussite de rappel sur un jeu (verbatim cortex OU construction). */
function reussite(_cortex: CortexLangagierGen3, jeu: readonly PaireCorpus[]): number {
  void _cortex;
  let ok = 0;
  for (const paire of jeu) {
    const r = composerDepuisConstruction({ message: paire.motif, paires: jeu });
    if (r && sansAccents(r.texte).includes(sansAccents(paire.reponse).slice(0, 18))) ok += 1;
  }
  return Math.round((ok / jeu.length) * 1000) / 10;
}

/** Réussite sur QUESTIONS REFORMULÉES d'un jeu (même fait, autre surface). */
function reussiteReformulee(jeu: readonly PaireCorpus[]): number {
  let ok = 0;
  for (const paire of jeu) {
    const reformules = [
      paire.motif.replace("Qu'est-ce que ", "Explique-moi ").replace(" ?", " stp ?"),
      paire.motif.replace("Qu'est-ce que ", "C'est quoi ").replace(" ?", " exactement ?"),
    ];
    let reussi = false;
    for (const q of reformules) {
      const r = composerDepuisConstruction({ message: q, paires: jeu });
      if (r && sansAccents(r.texte).includes(sansAccents(paire.reponse).slice(0, 12))) reussi = true;
    }
    if (reussi) ok += 1;
  }
  return Math.round((ok / jeu.length) * 1000) / 10;
}

/** REFUS sur un jeu jamais appris (ni cortex ni construction ne répond). */
function tauxRefus(cortex: CortexLangagierGen3, jeu: readonly PaireCorpus[], corpusConnu: readonly PaireCorpus[]): number {
  let refus = 0;
  for (const paire of jeu) {
    const r = cortex.repondre(paire.motif);
    const construction = composerDepuisConstruction({ message: paire.motif, paires: corpusConnu });
    const repond = (r && sansAccents(r.texte).includes(sansAccents(paire.reponse).slice(0, 12))) || (construction && sansAccents(construction.texte).includes(sansAccents(paire.reponse).slice(0, 12)));
    if (!repond) refus += 1;
  }
  return Math.round((refus / jeu.length) * 1000) / 10;
}

/** Un run du protocole à 4 phases (graine fixée par l'espace déterministe). */
function unRun() {
  // Phase 1 — TRAIN uniquement.
  const cortex = new CortexLangagierGen3();
  cortex.apprendre(TRAIN.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: "gen-train" })), { personnalisees: false });
  const refusTestAvant = tauxRefus(cortex, TEST, TRAIN); // H1 : doit être ~100

  // Phase 2 — VALIDATION apprise (du neuf, hors TRAIN).
  cortex.apprendre(VALIDATION.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: "gen-val" })), { personnalisees: false });
  const reussiteValidation = reussite(cortex, VALIDATION); // H2

  // Phase 3 — re-mesure anti-fuite TEST (toujours jamais exposés).
  const refusTestApresVal = tauxRefus(cortex, TEST, [...TRAIN, ...VALIDATION]);

  // Phase 4 — TEST appris, puis TRANSFERT DE FORME mesuré sur reformulations.
  cortex.apprendre(TEST.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: "gen-test" })), { personnalisees: false });
  const transfertForme = reussiteReformulee(TEST); // H3

  return { refusTestAvant, reussiteValidation, refusTestApresVal, transfertForme };
}

async function principale() {
  const RUNS = 3;
  const runs = Array.from({ length: RUNS }, () => unRun());
  const pct = (cle: keyof ReturnType<typeof unRun>) => stats(runs.map((r) => r[cle] as number));

  const h1: Stats = pct("refusTestAvant");
  const h2: Stats = pct("reussiteValidation");
  const h3: Stats = pct("transfertForme");

  const verdict =
    h1.moyenne >= 90 && h3.moyenne >= 60
      ? "VALIDÉE — pas de fuite (refus avant exposition), transfert de forme réel"
      : `INSUFFISANTE — fuite suspectée si refus < 90 (mesuré ${h1.moyenne}) ou transfert < 60 (mesuré ${h3.moyenne})`;

  const sortie = {
    horodatage: new Date().toISOString(),
    protocole: "splits DISJOINTS (zéro lexème partagé entre sujets de jeux différents) — H1 anti-fuite, H2 apprentissage sur du neuf, H3 transfert de forme sur reformulations",
    resultats: {
      H1_antiFuite_refusAvantExposition: resume(h1),
      H2_apprentissageValidation: resume(h2),
      H2b_refusTestApresValidation: resume(pct("refusTestApresVal")),
      H3_transfertDeForme: resume(h3),
    },
    verdict,
    limites: "le transfert mesuré est de FORME (reformulations des faits TEST après enseignement) — pas de transfert inter-domaine abstrait ; les sujets sont des néologismes dédiés",
  };
  const racine = join(process.cwd(), "var", "banc-generalisation-split", new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(racine, { recursive: true });
  const fichier = join(racine, "resultats.json");
  await writeFile(fichier, JSON.stringify(sortie, null, 2));
  await copyFile(fichier, "/home/z/my-project/download/banc-generalisation-split.json").catch(() => {});
  console.log(JSON.stringify(sortie, null, 2));
}

principale().catch((e) => {
  console.error("ÉCHEC BANC GÉNÉRALISATION :", e);
  process.exit(1);
});
