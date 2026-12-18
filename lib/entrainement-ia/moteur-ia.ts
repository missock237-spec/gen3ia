/* ------------------------------------------------------------------ */
/* MOTEUR D'ENTRAÎNEMENT DES IA UTILISATEURS — contrat, sandbox, juge    */
/*                                                                      */
/* Une IA utilisateur « envoyée dans gen3 » en mode code-source est un   */
/* script JS qui implémente le contrat IAEntrainable :                   */
/*                                                                       */
/*   function repondre(question) { ... return "texte" }                  */
/*   function apprendre(paires)  { ... }   // [{motif, reponse, theme}]  */
/*   function etat()             { ... return objetJSON }                */
/*   function charger(etat)      { ... }                                 */
/*                                                                       */
/* gen3 l'exécute dans un sandbox `node:vm` STRICT (contexte vierge :    */
/* aucun require/process/fs/réseau, timeout par appel) — un code         */
/* malveillant ou bouclant ne peut ni sortir ni bloquer le serveur.      */
/*                                                                       */
/* HONNÊTETÉ : le JUGE (noterReponse) est le même pour toutes les IA     */
/* (cobaye, gen3, IA utilisateur) — les comparaisons de niveau sont      */
/* équitables par construction.                                          */
/* ------------------------------------------------------------------ */
import { createHash } from "node:crypto";
import vm from "node:vm";

import { racineLegere, similariteTrigrammes } from "@/lib/neural/generation/language";
import { tokenize } from "@/lib/neural/encoding/text-encoder";

import type { Palier, PaireEntrainement } from "./types";

/** Taille maximale d'un code source d'IA utilisateur (défense en profondeur). */
export const TAILLE_CODE_MAX = 512 * 1024;
/** Timeout d'exécution du code source au chargement (ms). */
export const TIMEOUT_CHARGEMENT_MS = 2_000;
/** Timeout de chaque appel repondre/apprendre/etat (ms) — tolérant aux
 * moteurs d'IA réels (l'apprentissage d'un lot coûte des centaines de ms)
 * tout en neutralisant toute boucle infinie. */
export const TIMEOUT_APPEL_MS = 2_000;

/** Contrat que toute IA entraînable par gen3 doit implémenter. */
export interface IAEntrainable {
  repondre(question: string): string | null;
  apprendre(paires: readonly PaireEntrainement[]): number;
  /** État exportable (pour la reprise entre sessions — historique gen3). */
  etat(): unknown;
  charger(etat: unknown): void;
}

/** Empreinte durable d'une IA : sha256 de son code source — la clé de
 * l'historique gen3 (si la même IA revient, même empreinte → reprise). */
export function empreinteIA(codeSource: string): string {
  return createHash("sha256").update(codeSource, "utf8").digest("hex").slice(0, 32);
}

/** Charge le code source d'une IA utilisateur dans un sandbox strict et
 * retourne une façade IAEntrainable. Le code DOIT définir les fonctions
 * repondre / apprendre (etat/charger recommandés pour la reprise). */
export function chargerIADepuisCodeSource(codeSource: string): IAEntrainable {
  if (!codeSource.trim()) throw new Error("code source vide");
  if (Buffer.byteLength(codeSource, "utf8") > TAILLE_CODE_MAX) {
    throw new Error(`code source trop volumineux (max ${Math.floor(TAILLE_CODE_MAX / 1024)} Ko)`);
  }
  const script = new vm.Script(codeSource, { filename: "ia-utilisateur.js" });
  // Contexte vierge : les intrinsèques JS standard seulement (Math, JSON,
  // Date, String…). AUCUN require, process, fs, console, réseau.
  const contexte = vm.createContext({}) as vm.Context & Record<string, unknown>;
  try {
    script.runInContext(contexte, { timeout: TIMEOUT_CHARGEMENT_MS });
  } catch (erreur) {
    throw new Error(`code source invalide ou trop lent : ${(erreur as Error).message.slice(0, 200)}`);
  }
  if (typeof contexte.repondre !== "function" || typeof contexte.apprendre !== "function") {
    throw new Error("le code source doit définir les fonctions repondre(question) et apprendre(paires)");
  }
  // TOUT appel passe par runInContext (le timeout VM ne s'applique qu'aux
  // exécutions démarrées depuis le host) — une boucle infinie dans le code
  // utilisateur échoue proprement au lieu de bloquer le serveur.
  const evaluer = (expression: string, timeout = TIMEOUT_APPEL_MS): unknown => {
    try {
      return vm.runInContext(expression, contexte, { timeout });
    } catch (erreur) {
      throw new Error(`l'IA a échoué pendant un appel : ${(erreur as Error).message.slice(0, 200)}`);
    }
  };
  return {
    repondre(question: string): string | null {
      contexte.__arg__ = question;
      const brut = evaluer("typeof repondre === 'function' ? repondre(__arg__) : null");
      return typeof brut === "string" && brut.trim() ? brut : null;
    },
    apprendre(paires: readonly PaireEntrainement[]): number {
      contexte.__paires__ = JSON.parse(JSON.stringify(paires)) as PaireEntrainement[];
      const brut = evaluer("typeof apprendre === 'function' ? apprendre(__paires__) : 0");
      return typeof brut === "number" && Number.isFinite(brut) ? brut : 0;
    },
    etat(): unknown {
      if (typeof contexte.etat !== "function") return null;
      contexte.__arg__ = undefined;
      return evaluer("typeof etat === 'function' ? etat() : null");
    },
    charger(etat: unknown): void {
      if (typeof contexte.charger !== "function") return;
      contexte.__etat__ = etat;
      evaluer("typeof charger === 'function' ? charger(__etat__) : null");
    },
  };
}

/**
 * LE JUGE UNIQUE — note une réponse d'IA (0..1) contre la réponse attendue.
 * Identique pour toutes les IA (cobaye, gen3, utilisateur) : similarité de
 * trigrammes racinisés (compréhension morphologique) + bonus de mots-clés
 * partagés (précision du contenu).
 */
export function noterReponse(reponseIA: string | null, attendu: string): number {
  if (!reponseIA || !attendu.trim()) return 0;
  const tronques = (t: string) => tokenize(t).map(racineLegere).join(" ").slice(0, 400);
  const sim = similariteTrigrammes(tronques(reponseIA), tronques(attendu));
  const motsIA = new Set(tokenize(reponseIA).map(racineLegere));
  const motsAttendus = [...new Set(tokenize(attendu).map(racineLegere))].filter((m) => m.length >= 4);
  if (motsAttendus.length === 0) return sim;
  const recouvrement = motsAttendus.filter((m) => motsIA.has(m)).length / motsAttendus.length;
  // La similarité morphologique domine ; le recouvrement de contenu complète.
  return Math.min(1, sim * 0.6 + recouvrement * 0.4);
}

/** Palier gen3 (0..10) depuis un score d'examen réel. */
export function palierDepuisScore(score: number): Palier {
  return Math.max(0, Math.min(10, Math.floor(score * 10))) as Palier;
}

/**
 * ÉTAPE 1 RÉELLE — génère le MODULE DE CODE SOURCE contenant les datasets
 * injectés (le même format que les corpus durables gen3). Le module est un
 * artefact vérifiable : l'IA l'ingère par apprendre(), l'utilisateur peut
 * le télécharger et l'intégrer à son dépôt.
 */
export function genererModuleCorpus(empreinte: string, paires: readonly PaireEntrainement[]): string {
  const lignes = paires
    .map((p) => `  { motif: ${JSON.stringify(p.motif)}, reponse: ${JSON.stringify(p.reponse)}, theme: ${JSON.stringify(p.theme)} },`)
    .join("\n");
  return `/* Corpus injecté par gen3 — entraînement IA utilisateur\n` +
    ` * empreinte IA : ${empreinte}\n` +
    ` * paires : ${paires.length} — sources réelles tracées (voir dossier gen3).\n` +
    ` */\nexport const CORPUS_IA_UTILISATEUR = [\n${lignes}\n];\n`;
}
