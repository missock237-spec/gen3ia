import { embedderLexical, similariteCosinus } from "@/lib/neural/encoding/lexical-embedding";

/**
 * EMBEDDINGS GCKE — RÉUTILISATION STRICTE de l'encodeur lexical local
 * Gen3 (lib/neural/encoding/lexical-embedding — hashing trick déterministe
 * 512-d, normalisation L2). Aucun réseau, aucune clé, aucune latence
 * externe : compatible VPS 2 Go (aucun modèle chargé en permanence).
 *
 * Chemin d'évolution documenté : brancher un vrai encodeur sentence-level
 * (@huggingface/transformers, déjà présent dans les dépendances, chargé
 * à la demande dans un worker) derrière la même interface — les
 * consommateurs (recherche, mémoire) ne changent pas.
 */

export async function embarquer(texte: string): Promise<number[]> {
  return embedderLexical(texte);
}

export function similarite(a: number[], b: number[]): number {
  return similariteCosinus(a, b);
}
