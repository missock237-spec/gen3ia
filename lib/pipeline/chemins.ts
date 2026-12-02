/**
 * CONFIGURATION CENTRALE DES CHEMINS DU PIPELINE — source de vérité unique
 * pour l'ingestion serveur, le worker neuronal autonome et les tests.
 *
 * Historique du défaut corrigé (audit 2026-12) : le daemon de scraping
 * (services/pipeline) écrivait dans `<cwd>/data` (donc services/pipeline/data
 * en dev) alors que l'ingestion lisaient `var/pipeline` — les documents
 * n'étaient JAMAIS consommés. Tous les composants passent maintenant par
 * CE module (ou par la variable d'environnement PIPELINE_DATA_DIR, fixée
 * au même endroit dans ecosystem.config.js pour les process PM2).
 *
 * Module PUR : aucune dépendance, utilisable par Next.js, tsx, node et tests.
 */

/** Nom du JSONL produit par le daemon de collecte (consommé par offsets). */
export const FICHIER_SORTIE = "output.jsonl";

/** État d'ingestion du serveur Next (mémoire externe Firestore/Qdrant). */
export const FICHIER_ETAT_SERVEUR = "ingest-state.json";

/**
 * État d'ingestion du WORKER NEURONAL (offset séparé !) — le serveur et le
 * worker consomment le MÊME JSONL INDEPENDAMMENT : deux offsets distincts,
 * jamais de course, aucun document consommé deux fois par le même flux.
 */
export const FICHIER_ETAT_NEURAL = "ingest-state-neural.json";

/** État de queue & batching du daemon. */
export const FICHIER_ETAT_BATCH = "batch-state.json";

/** Cache d'empreintes SHA-256 du daemon (déduplication persistée). */
export const FICHIER_CACHE_HASHES = "cache_hashes.json";

/**
 * Racine du dépôt : remonte d'un niveau si le process tourne depuis
 * services/pipeline (cwd du daemon en dev) — la racine est le seul
 * répertoire où vivent var/ et les caches partagés.
 */
export function racineDepot(cwd: string = process.cwd()): string {
  if (cwd.endsWith("services/pipeline") || cwd.endsWith("services/pipeline/")) {
    return join2(cwd, "..", "..");
  }
  return cwd;
}

/** Répertoire de données partagé (PIPELINE_DATA_DIR prioritaire). */
export function repertoireDonneesPipeline(cwd: string = process.cwd()): string {
  const env = process.env.PIPELINE_DATA_DIR?.trim();
  if (env) return env;
  return join2(racineDepot(cwd), "var", "pipeline");
}

/** Évite d'importer node:path dans un module « pur » pour les tests front. */
function join2(...segments: string[]): string {
  return segments.join("/");
}
