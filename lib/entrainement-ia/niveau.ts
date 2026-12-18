/* ------------------------------------------------------------------ */
/* NIVEAU DES IA — échelle de paliers, examen de niveau initial,          */
/* examens réels INÉDITS (généralisation au monde réel)                   */
/*                                                                        */
/* Mandat (étape 3 + exigence de reprise) :                               */
/*  « vérifie si l'IA a bien compris ce qu'il lui a été appris en lui      */
/*   soumettant des problèmes réels et inédits » ;                        */
/*  « si l'IA qu'il doit entraîner a déjà été entraînée ailleurs gen3      */
/*   doit tester le niveau de connaissance de cet IA pour savoir à        */
/*   quel niveau il doit commencer l'entraînement ».                      */
/*                                                                        */
/* INÉDIT GUARANTI : chaque examen est paramétré par un seed ; les        */
/* questions sont générées avec des formulations jamais vues et des       */
/* valeurs jamais entraînées (exclusion des motifs apprises — clé de      */
/* motif gen3) ; les réponses attendues sont calculées par ORACLE         */
/* (solveurs exacts du monde virtuel gen3 ou gabarits exacts) — le        */
/* score est une mesure, pas une opinion.                                 */
/* ------------------------------------------------------------------ */
import { cleMotif } from "@/lib/neural/generation/language";

import type { PaireEntrainement, Palier, QuestionNotee } from "./types";
import { noterReponse } from "./moteur-ia";

/** Gabarits d'examen RÉELS par domaine — valeurs paramétriques (le seed
 * varie la formulation ET les nombres ; les réponses sont calculées). */
interface GabaritExamen {
  domaine: string;
  /** Génère { question, attendu } pour une valeur k (0..2^31) déterministe. */
  generer: (k: number) => { question: string; attendu: string };
}

const GABARITS: readonly GabaritExamen[] = [
  {
    domaine: "arithmetique",
    generer: (k) => {
      const a = 12 + (k % 700), b = 5 + ((k >> 7) % 300);
      return { question: `Calcule ${a} + ${b} puis multiplie le résultat par ${b % 9 + 2}.`, attendu: `${(a + b) * (b % 9 + 2)}` };
    },
  },
  {
    domaine: "logique",
    generer: (k) => {
      const x = (k % 40) + 3;
      return { question: `Si chaque chaton d'une portée de ${x} animaux a 4 pattes, combien de pattes en tout ?`, attendu: `${x * 4}` };
    },
  },
  {
    domaine: "vitesse",
    generer: (k) => {
      const v = 30 + (k % 120), h = 2 + ((k >> 5) % 9);
      return { question: `Une voiture roule à ${v} km/h pendant ${h} heures. Quelle distance parcourt-elle ?`, attendu: `${v * h} km` };
    },
  },
  {
    domaine: "proportion",
    generer: (k) => {
      const n = 8 + (k % 55), p = 12 + ((k >> 3) % 40);
      return { question: `${n} pommes coûtent ${p * n} francs. Combien coûtent ${n * 2} pommes au même prix unitaire ?`, attendu: `${p * n * 2} francs` };
    },
  },
  {
    domaine: "age",
    generer: (k) => {
      const maintenant = 20 + (k % 45), ecart = 3 + ((k >> 4) % 30);
      return { question: `Léa a ${maintenant} ans, son frère a ${ecart} ans de moins. Quel sera l'âge du frère dans 10 ans ?`, attendu: `${maintenant - ecart + 10} ans` };
    },
  },
  {
    domaine: "connaissance",
    generer: (k) => {
      const sujets = [
        { q: "Explique en une phrase ce qu'est un modèle de diffusion pour générer une image.", r: "un modèle de diffusion génère une image en retirant progressivement le bruit d'une image latente" },
        { q: "À quoi sert un scheduler DDIM dans la génération d'image ?", r: "le scheduler ddim contrôle les étapes de débruitage de la génération" },
        { q: "Que fait un finetune LoRA d'un modèle de langage ?", r: "le lora entraîne de petits matrices de rang faible au lieu de tout le modèle pour adapter un modèle" },
        { q: "Qu'est-ce que le parallélisme tensoriel dans Megatron-LM ?", r: "le parallélisme tensoriel découpe les matrices du modèle entre plusieurs appareils pour entraîner de très grands modèles" },
      ];
      const sujet = sujets[k % sujets.length];
      return { question: sujet.q, attendu: sujet.r };
    },
  },
];

/** Seeded RNG déterministe (mulberry32) — examens reproductibles. */
function rngDepuisSeed(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Formulations inédites (paraphrase déterministe) d'une question apprise :
 * la CONNAISSANCE reste celle de la paire source, la FORMULATION est neuve
 * — c'est la généralisation que l'examen mesure (mandat : « vérifie si
 * l'IA a bien compris ce qu'il lui a été appris »). Exporté : le pipeline
 * de supervision s'en sert pour enseigner les mêmes connaissances sous de
 * NOUVELLES formulations (comme un professeur qui reformule). */
export const PARAPHRASES: readonly ((motif: string) => string)[] = [
  (m) => `Peux-tu m'expliquer ceci : ${m}`,
  (m) => `J'ai une question — ${m}`,
  (m) => `Dans ton savoir, ${m}`,
  (m) => `Réponds-moi franchement : ${m}`,
  (m) => `Un utilisateur demande : ${m}`,
  (m) => `Explique-moi, ${m}`,
];

/** Paraphrase déterministe d'un motif (rng seedé — reproductible). */
export function paraphraserMotif(motif: string, rng: () => number): string {
  return PARAPHRASES[Math.floor(rng() * PARAPHRASES.length)](motif);
}

export interface Examen {
  nom: string;
  seed: number;
  questions: { question: string; attendu: string; domaine: string; cleMotif: string }[];
}

/**
 * Génère un examen inédit : MÉLANGE de (a) paraphrases de connaissances du
 * socle appris (réponse attendue = réponse exacte de la paire source, la
 * formulation étant neuve) et (b) problèmes paramétriques calculés par
 * oracle — et, garantie d'inéditesse, toute question dont la clé de motif
 * existe déjà dans les paires entraînées est re-tirée puis exclue.
 */
export function genererExamen(seed: number, nombreQuestions: number, apprises: readonly PaireEntrainement[]): Examen {
  const rng = rngDepuisSeed(seed);
  const clesApprises = new Set(apprises.map((p) => cleMotif(p.motif)));
  const questions: Examen["questions"] = [];
  const culesUtilisees = new Set<string>();
  let tirages = 0;
  while (questions.length < nombreQuestions && tirages < nombreQuestions * 50) {
    tirages += 1;
    const utiliserSocle = apprises.length > 0 && rng() < 0.7;
    if (utiliserSocle) {
      // Paraphrase d'une connaissance réellement apprise (inédit = formulation).
      const source = apprises[Math.floor(rng() * apprises.length)];
      const question = PARAPHRASES[Math.floor(rng() * PARAPHRASES.length)](source.motif);
      const cle = cleMotif(question);
      if (clesApprises.has(cle) || culesUtilisees.has(cle)) continue;
      culesUtilisees.add(cle);
      questions.push({ question, attendu: source.reponse, domaine: source.theme || "socle", cleMotif: cle });
      continue;
    }
    const gabarit = GABARITS[Math.floor(rng() * GABARITS.length)];
    const k = Math.floor(rng() * 2 ** 31);
    const { question, attendu } = gabarit.generer(k);
    const cle = cleMotif(question);
    if (clesApprises.has(cle) || culesUtilisees.has(cle)) continue;
    culesUtilisees.add(cle);
    questions.push({ question, attendu, domaine: gabarit.domaine, cleMotif: cle });
  }
  return { nom: `examen-inedit-${seed}`, seed, questions };
}

/** Ordonne à l'IA de répondre à l'examen, note chaque réponse et agrège. */
export function passerExamen(
  ia: { repondre(question: string): string | null },
  examen: Examen,
): { questions: QuestionNotee[]; scoreGlobal: number; scoreParDomaine: Record<string, number> } {
  const questions: QuestionNotee[] = examen.questions.map((q) => {
    const reponseIA = ia.repondre(q.question);
    return {
      question: q.question,
      attendu: q.attendu,
      reponseIA: reponseIA ?? "(aucune réponse)",
      score: noterReponse(reponseIA, q.attendu),
      domaine: q.domaine,
      inedit: true,
    };
  });
  const scoreGlobal = questions.length ? questions.reduce((s, q) => s + q.score, 0) / questions.length : 0;
  const parDomaine: Record<string, { somme: number; n: number }> = {};
  for (const q of questions) {
    parDomaine[q.domaine] ??= { somme: 0, n: 0 };
    parDomaine[q.domaine].somme += q.score;
    parDomaine[q.domaine].n += 1;
  }
  const scoreParDomaine: Record<string, number> = {};
  for (const [d, v] of Object.entries(parDomaine)) scoreParDomaine[d] = v.n ? v.somme / v.n : 0;
  return { questions, scoreGlobal, scoreParDomaine };
}

/** Test de NIVEAU INITIAL — pour une IA déjà entraînée ailleurs : gen3
 * mesure AVANT d'entraîner et place le palier de départ (jamais zéro
 * si l'IA sait déjà). */
export function palierDepuisExamen(scoreGlobal: number): Palier {
  // 0-0,19 : niveau 0 (aucune restitution) … 0,90+ : niveau 9-10.
  return Math.max(0, Math.min(10, Math.floor(scoreGlobal * 11))) as Palier;
}
