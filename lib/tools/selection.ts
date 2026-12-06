/**
 * SÉLECTION AUTOMATIQUE D'OUTILS — it.153 (test 4 + amélioration).
 *
 * Le planificateur décrit une tâche en français ; ce module choisit
 * DÉTERMINISTEMENT l'outil du registre le plus adapté : règles
 * d'intention (regex FR) × correspondance outil (nom + description),
 * score pondéré, départage alphabétique stable. Aucune IA statistique :
 * la sélection est auditable et rejouable — doctrine du projet.
 *
 * Module PUR — aucune dépendance Node (hors types du registre).
 */

import type { ToolDefinition } from "./types";

/** Règles d'intention : indices de tâche → motif d'outil → poids. */
const REGLES_INTENTION: ReadonlyArray<{
  indices: RegExp;
  outil: RegExp;
  poids: number;
}> = [
  { indices: /recherch|consult|prix|actualit|info (sur|de)|sur le web|en ligne/i, outil: /web search|websearch/i, poids: 3 },
  { indices: /recherch|consult|prix|actualit|info (sur|de)|sur le web|en ligne/i, outil: /search/i, poids: 2 },
  { indices: /lire|lecture|contenu|pièce jointe|joint|ouvre (le|la) (fichier|document)/i, outil: /file.*read|read.*file/i, poids: 3 },
  { indices: /terminal|commande|shell|script|exécuter une commande/i, outil: /terminal/i, poids: 3 },
  { indices: /créer|générer|écrire|nouveau (fichier|artefact|document)/i, outil: /create.*file|artifact|create/i, poids: 2 },
  { indices: /zip|archive|compresser/i, outil: /zip/i, poids: 3 },
  { indices: /base de données|requête sql|sql/i, outil: /database|sql/i, poids: 3 },
  { indices: /convertir|transformer (le|ce) document|exporter en (pdf|docx)/i, outil: /convert|document/i, poids: 2 },
  { indices: /vidéo|clips/i, outil: /video/i, poids: 2 },
  { indices: /approfondi|multi-pages|compréhension systématique/i, outil: /deep.*research/i, poids: 4 },
];

/**
 * Choisit l'outil le plus adapté à la tâche décrite.
 * @returns null si aucun indice ne pointe un outil du registre (refus
 * honnête : mieux vaut ne pas choisir que choisir au hasard).
 */
export function selectionnerOutil(
  tache: string,
  outils: readonly ToolDefinition[],
): ToolDefinition | null {
  const scores = outils.map((outil) => {
    const cible = `${outil.name} ${outil.description}`;
    let score = 0;
    for (const regle of REGLES_INTENTION) {
      if (regle.indices.test(tache) && regle.outil.test(cible)) score += regle.poids;
    }
    // Petits bonus lexicaux directs (mots de la tâche présents dans le NOM
    // de l'outil uniquement — les descriptions contiennent trop de mots
    // génériques et noyaient l'intention : mesure test 4 it.153).
    for (const mot of tache.toLowerCase().match(/[a-zà-ÿ]{5,}/g) ?? []) {
      if (outil.name.toLowerCase().includes(mot)) score += 1;
    }
    return { outil, score };
  });
  scores.sort((a, b) => b.score - a.score || a.outil.name.localeCompare(b.outil.name));
  return scores[0] && scores[0].score >= 2 ? scores[0].outil : null;
}
