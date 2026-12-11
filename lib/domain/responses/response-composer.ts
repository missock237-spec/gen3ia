/**
 * RESPONSE INTELLIGENCE — ③ Response Composer
 *
 * Traduit la structure choisie en DIRECTIVE DE COMPOSITION injectée dans le
 * system prompt AVANT génération : le moteur compose donc déjà structuré —
 * le streaming est préservé tel quel (aucune réécriture des deltas).
 * La directive est bornée (elle guide, elle ne remplace pas la personnalité
 * ni les règles d'honnêteté existantes) et sème une variation créative
 * déterministe (même message → même variation, messages différents varient).
 */

import { analyserIntention, type IntentionAnalysee } from "./intent-analyzer";
import { selectionnerStructure, type StructureReponse } from "./structure-selector";

/** Hash stable et simple (FNV-1a 32 bits) pour la seed créative — mélangé à
 *  la longueur pour bien varier entre messages proches. */
function hacherSeed(message: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < message.length; i++) {
    h ^= message.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= Math.imul(message.length, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Taille du bloc directive (en caractères) : bornée pour ne pas diluer le
 *  contexte réel. Un système plus long n'est PAS une réponse meilleure. */
export const DIRECTIVE_MAX_CARACTERES = 1400;

export interface DirectiveComposition {
  intention: IntentionAnalysee;
  structure: StructureReponse;
  /** Bloc texte à injecter dans le system prompt (vide si message vide). */
  directive: string;
}

/** Compose la directive de structure pour ce message. */
export function composerDirective(message: string, piecesJointes?: number): DirectiveComposition {
  const intention = analyserIntention(message, { piecesJointes });
  const structure = selectionnerStructure(intention, hacherSeed(message));

  const besoins: string[] = [];
  if (intention.tableaux) besoins.push("Un tableau markdown si et seulement si des données comparables existent réellement.");
  if (intention.code) besoins.push("Code complet et exécutable dans des fences balisés par le langage.");
  if (intention.sources) besoins.push("Cite les sources réelles du contexte (titre + lien) ; jamais de source inventée.");
  if (intention.etapes) besoins.push("Étapes ou puces numérotées quand une procédure est en jeu.");
  if (intention.profondeur === "bref") besoins.push("Concis : quelques phrases au maximum, zéro remplissage.");
  if (intention.profondeur === "approfondi") besoins.push("Réponse développée : sections complètes, exemples concrets, sans répétition.");

  const lignes = [
    `STRUCTURE DE RÉPONSE (${structure.nom}) — guide de forme, il ne remplace ni les faits ni l'honnêteté :`,
    ...structure.directives.map((d) => `- ${d}`),
    ...besoins.map((b) => `- ${b}`),
    "- Hiérarchie claire : ## pour les sections, ### au plus pour les sous-parties ; jamais de titre vide.",
    "- INTERDICTION ABSOLUE : inventer un fait, un chiffre, une source ou un résultat pour remplir une section — une section sans matière réelle est supprimée, pas remplie.",
    `- Maximum ${structure.maxSections === 0 ? "0" : structure.maxSections} section(s) ##.`,
  ];
  const directive = lignes.join("\n").slice(0, DIRECTIVE_MAX_CARACTERES);
  return { intention, structure, directive };
}
