/**
 * ADAPTATEUR HUGGINGFACE — DÉSACTIVÉ (décision propriétaire 2026-12-11)
 *
 * Le projet n'utilise PLUS Hugging Face sous aucune forme : aucun jeton
 * lu/envoyé, aucune requête réseau vers huggingface.co, aucun composant.
 * Ce fichier n'est conservé QUE pour compatibilité des imports existants —
 * chaque fonction échoue honnêtement et immédiatement avec une raison
 * claire. Les sources de données d'entraînement sont désormais les sources
 * internes (corpus du dépôt + kaggle si configuré) et le moteur multimodal
 * est 100 % interne (lib/neural/multimodal/*).
 */

import "server-only";

import { HubError, type HubDatasetDetail, type HubDatasetSummary } from "./common";

/** Jeton HF : TOUJOURS null — jamais lu depuis l'environnement, jamais
 *  transmis. Conservé pour compatibilité d'import uniquement. */
export function hfToken(): string | null {
  return null;
}

/** Alias historique — même contrat : null toujours. */
export function hfTokenHistorique(): string | null {
  return null;
}

const RAISON = "HuggingFace désactivé (décision propriétaire 2026-12-11) — source retirée du projet.";

/** Recherche de datasets HF : désactivée — échec honnête immédiat. */
export async function searchHuggingFaceDatasets(_query: string, _limit: number): Promise<HubDatasetSummary[]> {
  void _query;
  void _limit;
  throw new HubError("config", RAISON);
}

/** Inspection d'un dataset HF : désactivée — échec honnête immédiat. */
export async function inspectHuggingFaceDataset(_ref: string): Promise<HubDatasetDetail> {
  void _ref;
  throw new HubError("config", RAISON);
}

/** URL de fichier HF : désactivée — échec honnête immédiat. */
export function huggingFaceFileUrl(_ref: string, _fileName: string): string {
  void _ref;
  void _fileName;
  throw new HubError("config", RAISON);
}

/** Lecture de lignes via datasets-server : désactivée — échec honnête. */
export async function lireLignesHuggingFace(
  _ref: string,
  _maxLignes: number,
): Promise<Array<Record<string, unknown>>> {
  void _ref;
  void _maxLignes;
  throw new HubError("config", RAISON);
}
