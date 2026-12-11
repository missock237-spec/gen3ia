/**
 * RESPONSE INTELLIGENCE — ② Structure Selector
 *
 * Chaque catégorie d'intention dispose d'une structure adaptée : sections,
 * ordre, usage des tableaux, du code, des étapes, des sources. Le sélecteur
 * ne génère PAS de contenu — il choisit le SQUELETTE que le Response
 * Composer (③) traduit en directive de composition pour le moteur.
 */

import type { CategorieReponse, IntentionAnalysee } from "./intent-analyzer";

export interface StructureReponse {
  nom: string;
  /** Directives de structure, dans l'ordre attendu de la réponse. */
  directives: string[];
  /** Nombre maximum de sections de niveau ## (lisibilité). */
  maxSections: number;
  /** La réponse doit-elle s'ouvrir sur la réponse directe ? */
  reponseDirecte: boolean;
}

const STRUCTURES: Record<CategorieReponse, StructureReponse> = {
  simple: {
    nom: "Réponse directe",
    reponseDirecte: true,
    maxSections: 0,
    directives: [
      "Réponds DIRECTEMENT en 1 à 4 phrases, sans section ni titre.",
      "Pas d'introduction générique (« Bien sûr », « Voici ») : la première phrase porte la réponse.",
      "Aucun tableau ni développement : la demande est simple.",
    ],
  },
  analyse: {
    nom: "Réponse d'abord, preuves ensuite",
    reponseDirecte: true,
    maxSections: 3,
    directives: [
      "Commence par la conclusion ou le diagnostic en 1 à 3 phrases.",
      "Section « Points clés » : 3 à 5 puces factuelles, chacune portant UNE idée.",
      "Section « Explication » : 2 à 4 paragraphes courts qui développent le pourquoi, exemples concrets à l'appui.",
      "Termine par une phrase de portée (ce que cela implique) — jamais de résumé qui répète l'introduction.",
    ],
  },
  recherche: {
    nom: "Réponse fondée sur sources",
    reponseDirecte: true,
    maxSections: 3,
    directives: [
      "Commence par la réponse à la question (chiffres, faits) en 1 à 3 phrases.",
      "Section « Ce que j'ai trouvé » : les faits trouvés, groupés logiquement.",
      "Section « Sources » : liste des sources RÉELLES consultées (titre + lien si disponibles dans le contexte) ; n'invente AUCUNE source.",
      "Si le contexte de recherche est vide ou insuffisant, dis-le franchement au lieu de combler.",
    ],
  },
  comparaison: {
    nom: "Comparaison structurée",
    reponseDirecte: true,
    maxSections: 3,
    directives: [
      "Commence par la recommandation ou la différence essentielle en 1 à 2 phrases.",
      "Un TABLEAU comparatif (colonnes : options ; lignes : critères réels) UNIQUEMENT si les données sont disponibles dans le contexte — sinon puces factuelles.",
      "Section « Verdict » : selon quel critère choisir quelle option.",
      "Ne remplis jamais une cellule faute de donnée : écris « — » et dis ce qui manque.",
    ],
  },
  calcul: {
    nom: "Calcul vérifié pas à pas",
    reponseDirecte: true,
    maxSections: 2,
    directives: [
      "Donne d'abord le RÉSULTAT final avec son unité.",
      "Section « Détail du calcul » : les étapes numérotées, chaque opération écrite avant son résultat.",
      "Reprends EXACTEMENT les chiffres fournis par l'utilisateur ou le contexte — n'arrondis ni n'invente.",
      "Si une donnée manque pour conclure, pose la question au lieu d'estimer sans le dire.",
    ],
  },
  programmation: {
    nom: "Explication + code complet",
    reponseDirecte: true,
    maxSections: 3,
    directives: [
      "Une ou deux phrases d'explication de l'approche AVANT le code.",
      "Le code COMPLET dans un bloc fence balisé (```langage), exécutable tel quel ; aucun « … » ni pseudocode.",
      "Section « Notes » : pièges, dépendances, variantes utiles — en puces courtes.",
      "Ne modifie jamais un code utilisateur fourni sans le signaler explicitement.",
    ],
  },
  tutoriel: {
    nom: "Guide pas à pas",
    reponseDirecte: true,
    maxSections: 4,
    directives: [
      "Phrase d'ouverture : ce que l'utilisateur saura faire à la fin.",
      "Section « Prérequis » : liste courte et réelle.",
      "Étapes NUMÉROTÉES (1. 2. 3.), une action par étape, chaque étape vérifiable.",
      "Section « Pièges fréquents » : 2 à 4 erreurs courantes avec leur remède.",
    ],
  },
  document: {
    nom: "Livrable documentaire",
    reponseDirecte: true,
    maxSections: 3,
    directives: [
      "Confirme en une phrase ce qui est créé (format + titre), puis le lien de téléchargement réel.",
      "Section « Contenu du document » : 3 à 5 puces sur ce que le document couvre.",
      "Le contenu LONG va dans le fichier (moteur documentaire), pas dans le message.",
      "Si la génération échoue, dis la raison réelle et ce qui reste à faire — jamais de faux succès.",
    ],
  },
  multimodal: {
    nom: "Analyse de média",
    reponseDirecte: true,
    maxSections: 2,
    directives: [
      "Décris d'abord ce que l'analyse RÉELLE du média a mesuré (dimensions, couleurs, objets, personnes détectées).",
      "Distingue clairement ce qui est MESURÉ de ce qui est INFÉRÉ ; si un contenu n'est pas identifiable, dis-le.",
      "Cite les mesures numériques exactes du contexte (jamais d'invention).",
    ],
  },
};

/** Variations créatives : connecteurs et ouvertures alternés (seed = hash du
 *  message) pour que deux réponses de même catégorie ne se ressemblent pas
 *  mot pour mot — la créativité est structurale, pas cosmétique. */
const OUVERTURES_CREATIVE: ReadonlyArray<string> = [
  "Varie les formulations d'une réponse à l'autre : ne commence pas toujours par le même type de phrase.",
  "Sois vivant et précis : un exemple concret vaut mieux qu'une abstraction.",
  "Choisis des tournures directes et naturelles ; évite le jargon non expliqué.",
  "Ancre l'explication dans un cas d'usage réel de l'utilisateur quand le contexte le permet.",
  "Alterne les angles : définition d'abord, ou exemple d'abord — selon ce qui éclaire le mieux.",
  "Privilégie une formulation imagée quand elle rend l'idée plus claire, jamais quand elle l'appauvrit.",
];

/** Sélectionne la structure adaptée à l'intention analysée. */
export function selectionnerStructure(intention: IntentionAnalysee, seed?: number): StructureReponse {
  const base = STRUCTURES[intention.categorie];
  const variation = seed === undefined ? 0 : Math.abs(Math.trunc(seed)) % OUVERTURES_CREATIVE.length;
  return {
    nom: base.nom,
    reponseDirecte: base.reponseDirecte,
    maxSections: intention.profondeur === "bref" ? Math.min(1, base.maxSections) : base.maxSections,
    directives: [
      base.directives[0],
      OUVERTURES_CREATIVE[variation],
      ...base.directives.slice(1),
    ],
  };
}
