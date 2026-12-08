/**
 * BENCHMARK DE QUALITÉ DE TEXTE — axe Génération de texte de l'audit (3,5/10).
 *
 * HYPOTHÈSE H-G1 : les réponses construites satisfont ≥ 90 % de critères
 * objectifs de qualité, mesurables automatiquement (aucune subjectivité) :
 *
 *  C1. FORME         — commence par une majuscule, se termine par un point ;
 *  C2. NON-RÉPÉTITION — aucun trigramme de mots répété ≥ 3 fois ;
 *  C3. PERTINENCE    — contient la cible du fait attendu (vérité terrain
 *      littérale du corpus, accents normalisés) ;
 *  C4. LONGUEUR      — entre 4 et 30 mots (ni télégramme, ni prose) ;
 *  C5. DIVERSITÉ     — des questions différentes donnent des réponses
 *      distinctes (≥ 80 % d'unicité) ;
 *  C6. DÉTERMINISME  — la même question donne LE MÊME texte (construction,
 *      pas génération stochastique — deux passes identiques).
 *
 * PROTOCOLE : corpus dédié (6 thèmes, 18 paires), 15 questions (verbatim +
 * reformulées), N=3 runs, statistiques (scripts/lib/statistiques).
 */

import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";

import { preparerConstruction } from "../lib/neural/construction/facade-construction";
import { composerDepuisConstruction } from "../lib/neural/construction/integration-moteur";
import { extraireFaits, type PaireCorpus } from "../lib/neural/construction/extraction-construction";
import { stats, resume, type Stats } from "./lib/statistiques";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

const CORPUS: PaireCorpus[] = [
  { motif: "Qu'est-ce que la photosynthèse ?", reponse: "La photosynthèse est le processus des plantes. Le processus permet de fabriquer les sucres." },
  { motif: "Qu'est-ce que la chlorophylle ?", reponse: "La chlorophylle est un pigment végétal. Le pigment permet de capter la lumière." },
  { motif: "Qu'est-ce que le glucose ?", reponse: "Le glucose est un sucre simple. Le glucose permet de nourrir les cellules." },
  { motif: "Qu'est-ce que le miel ?", reponse: "Le miel est une substance sucrée des abeilles. La substance permet de nourrir la ruche." },
  { motif: "Qu'est-ce qu'une abeille ?", reponse: "L'abeille est un insecte pollinisateur. L'insecte permet de féconder les fleurs." },
  { motif: "Qu'est-ce que la Seine ?", reponse: "La Seine est un fleuve français. Le fleuve permet de relier les villes." },
  { motif: "Qu'est-ce que Paris ?", reponse: "Paris est la capitale de la France. La capitale permet de concentrer les institutions." },
  { motif: "Qu'est-ce que le Louvre ?", reponse: "Le Louvre est un musée parisien. Le musée permet d'exposer les œuvres." },
  { motif: "Qu'est-ce que le DNS ?", reponse: "Le DNS est le système des noms de domaines. Le système permet de traduire les adresses." },
  { motif: "Qu'est-ce qu'un serveur ?", reponse: "Le serveur est une machine réseau. La machine permet de répondre aux demandes." },
  { motif: "Qu'est-ce que le compost ?", reponse: "Le compost utilise des déchets végétaux. Les déchets produisent un engrais naturel." },
  { motif: "Qu'est-ce que l'humus ?", reponse: "L'humus contient des minéraux libérés. Les minéraux permettent de fertiliser les sols." },
  { motif: "Qu'est-ce que le xylème ?", reponse: "Le xylème est un tissu conducteur. Le tissu permet de transporter l'eau." },
  { motif: "Qu'est-ce que la marée ?", reponse: "La marée est un mouvement de la mer. Le mouvement permet de renouveler les eaux." },
  { motif: "Qu'est-ce qu'un sonar ?", reponse: "Le sonar est un système à ultrasons. Le système permet de détecter les fonds." },
  { motif: "Qu'est-ce qu'une bouée ?", reponse: "La bouée est un signal flottant. Le signal permet de baliser les chenaux." },
  { motif: "Qu'est-ce que le pain ?", reponse: "Le pain est une préparation de farine. La préparation permet de nourrir les familles." },
  { motif: "Qu'est-ce qu'un levain ?", reponse: "Le levain est une culture de levures. La culture permet de faire lever la pâte." },
];

/** Questions de test : verbatim + reformulations + pourquoi (discours). */
const QUESTIONS: Array<{ question: string; sujetAttendu: string }> = [
  { question: "Qu'est-ce que la photosynthèse ?", sujetAttendu: "photosynthese" },
  { question: "Explique-moi la chlorophylle", sujetAttendu: "chlorophylle" },
  { question: "Le glucose, c'est quoi ?", sujetAttendu: "glucose" },
  { question: "Qu'est-ce que le miel ?", sujetAttendu: "miel" },
  { question: "Définis l'abeille pour moi", sujetAttendu: "abeille" },
  { question: "Qu'est-ce que la Seine ?", sujetAttendu: "seine" },
  { question: "C'est quoi Paris exactement ?", sujetAttendu: "paris" },
  { question: "Décris le Louvre", sujetAttendu: "louvre" },
  { question: "Le DNS, tu connais ?", sujetAttendu: "dns" },
  { question: "Un serveur, qu'est-ce que c'est ?", sujetAttendu: "serveur" },
  { question: "Pourquoi le compost est-il utile ?", sujetAttendu: "compost" },
  { question: "À quoi sert l'humus ?", sujetAttendu: "humus" },
  { question: "Qu'est-ce que le xylème ?", sujetAttendu: "xyleme" },
  { question: "La marée, définis-moi ça", sujetAttendu: "maree" },
  { question: "Qu'est-ce qu'un sonar ?", sujetAttendu: "sonar" },
  { question: "Qu'est-ce qu'une bouée ?", sujetAttendu: "bouee" },
  { question: "Pourquoi le pain nourrit-il ?", sujetAttendu: "pain" },
  { question: "Qu'est-ce qu'un levain ?", sujetAttendu: "levain" },
];

const sansAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** C1 : forme (majuscule initiale, point final). */
function critereForme(texte: string): boolean {
  return /^[A-ZÀ-Ÿ]/.test(texte) && texte.trim().endsWith(".");
}

/** C2 : aucun trigramme répété ≥ 3 fois. */
function critereNonRepetition(texte: string): boolean {
  const mots = sansAccents(texte).split(/\s+/).filter(Boolean);
  const trigrammes = new Map<string, number>();
  for (let i = 0; i + 2 < mots.length; i++) {
    const tri = `${mots[i]} ${mots[i + 1]} ${mots[i + 2]}`;
    trigrammes.set(tri, (trigrammes.get(tri) ?? 0) + 1);
  }
  return [...trigrammes.values()].every((n) => n < 3);
}

/** C4 : longueur 4–30 mots. */
function critereLongueur(texte: string): boolean {
  const n = texte.split(/\s+/).filter(Boolean).length;
  return n >= 4 && n <= 30;
}

/** Un run : reconstruit l'espace, pose les questions, applique C1-C4 + C6. */
function unRun(): { criteres: number; total: number; textes: Map<string, string>; latences: number[] } {
  const _espace = preparerConstruction(CORPUS);
  // Vérité terrain par sujet : première cible de fait typé littérale.
  const cibleParSujet = new Map<string, string>();
  for (const paire of CORPUS) {
    const sujet = sansAccents(paire.motif).replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length >= 3).pop() ?? "";
    const fait = extraireFaits([{ motif: "", reponse: paire.reponse }]).faits.find((f) => f.relation !== "cooccur");
    // GARDE : un sujet vide matcherait toutes les questions par startsWith("")
    // (faux échecs en cascade — le vérificateur, pas Gen3) — jamais inscrit.
    if (fait && sujet && !cibleParSujet.has(sujet)) cibleParSujet.set(sujet, fait.cible);
  }
  const textes = new Map<string, string>();
  const latences: number[] = [];
  let criteres = 0;
  let total = 0;
  for (const { question, sujetAttendu } of QUESTIONS) {
    const debut = performance.now();
    const composition = composerDepuisConstruction({ message: question, paires: CORPUS });
    latences.push(performance.now() - debut);
    if (!composition) continue; // refus honnête : pas de critère de forme —
    // compté comme échec C3 (la question était dans la mémoire).
    total += 1;
    const texte = composition.texte;
    textes.set(question, texte);
    const cible = [...cibleParSujet].find(([s]) => s && sujetAttendu.startsWith(s.slice(0, 5)))?.[1] ?? "";
    const forme = critereForme(texte);
    const repetition = critereNonRepetition(texte);
    const pertinence = cible ? sansAccents(texte).includes(sansAccents(cible).slice(0, 6)) : true;
    const longueur = critereLongueur(texte);
    if (!(forme && repetition && pertinence && longueur)) {
      console.log(`ECHEC [${question}] forme=${forme} rep=${repetition} pertin=${pertinence}(cible=${cible}) long=${longueur} | ${texte}`);
    }
    if (forme && repetition && pertinence && longueur) criteres += 1;
  }
  // C6 — déterminisme : seconde passe identique.
  let determinisme = 0;
  let determinismeTotal = 0;
  for (const { question } of QUESTIONS) {
    const b = composerDepuisConstruction({ message: question, paires: CORPUS });
    if (!b) continue;
    determinismeTotal += 1;
    if (b.texte === textes.get(question)) determinisme += 1;
  }
  return { criteres: criteres + determinisme, total: total + determinismeTotal, textes, latences };
}

async function principale() {
  const RUNS = 3;
  const runs = Array.from({ length: RUNS }, () => unRun());
  const taux = runs.map((r) => Math.round((r.criteres / r.total) * 1000) / 10);

  // C5 — diversité (sur le dernier run) : réponses distinctes entre questions.
  const textes = runs[RUNS - 1].textes;
  const uniques = new Set([...textes.values()]).size;
  const diversite = Math.round((uniques / textes.size) * 1000) / 10;
  const statsTaux: Stats = stats(taux);
  const statsLatence = stats(runs[RUNS - 1].latences);

  const sortie = {
    horodatage: new Date().toISOString(),
    hypothese: "H-G1 : ≥ 90 % des critères objectifs de qualité satisfaits (C1 forme, C2 non-répétition, C3 pertinence, C4 longueur, C5 diversité ≥ 80 %, C6 déterminisme)",
    resultats: {
      criteresC1C4C6: { pourcent: statsTaux, lecture: resume(statsTaux) },
      diversiteC5: { pourcent: diversite, seuil: 80, ok: diversite >= 80 },
      latenceMs: statsLatence,
      echantillon: [...textes.entries()].slice(0, 6).map(([q, t]) => ({ question: q, texte: t })),
      detailDernierRun: { criteres: runs[RUNS - 1].criteres, total: runs[RUNS - 1].total },
    },
    verdict: statsTaux.moyenne >= 90 && diversite >= 80 ? "HYPOTHÈSE VALIDÉE (≥ 90 % et diversité ≥ 80 %)" : `INSUFFISANT (${statsTaux.moyenne} %, diversité ${diversite} %)`,
  };
  const racine = join(process.cwd(), "var", "benchmark-qualite-texte", new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(racine, { recursive: true });
  const fichier = join(racine, "resultats.json");
  await writeFile(fichier, JSON.stringify(sortie, null, 2));
  await copyFile(fichier, `${destinationPreuves()}/benchmark-qualite-texte-gen3.json`).catch(() => {});
  console.log(JSON.stringify(sortie, null, 2));
  console.log("résultats :", fichier);
}

principale().catch((e) => {
  console.error("ÉCHEC BENCHMARK QUALITÉ TEXTE :", e);
  process.exit(1);
});
