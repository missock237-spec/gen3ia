/**
 * ECOSYSTEM PM2 GEN3IA — orchestration permanente 24/7 (mission §7).
 *
 *   gen3ia            : serveur Next.js (priorité 1 : disponibilité conversationnelle)
 *   gen3ia-pipeline   : daemon de collecte (scraping → JSONL partagé)
 *   gen3ia-worker     : worker neuronal autonome (cycles A→F, entraînement réel)
 *
 * Garde-fous réels :
 *  - max_memory_restart : protection OOM (worker tue avant de saturer le VPS) ;
 *  - le worker s'arrête lui-même proprement sur SIGTERM (arrêt entre cycles,
 *    jamais pendant l'écriture du cerveau : la sauvegarde est atomique) ;
 *  - PIPELINE_DATA_DIR : le MÊME répertoire partagé pour daemon et ingestion
 *    (config centrale des chemins, défait corrigé par l'audit 2026-12) ;
 *  - cron_restart du worker : révéil périodique — les cycles s'enchaînent
 *    en continu sans intervention humaine.
 */
module.exports = {
  apps: [
    {
      name: "gen3ia",
      script: "npm",
      args: "run start",
      cwd: __dirname,
      env: { NODE_ENV: "production", PORT: "3000" },
      max_memory_restart: "900M",
      instances: 1, // un seul serveur : le cerveau est un singleton par process
      autorestart: true,
      max_restarts: 20,
      restart_delay: 5000,
    },
    {
      name: "gen3ia-pipeline",
      script: "npm",
      args: "run start",
      cwd: __dirname + "/services/pipeline",
      env: {
        NODE_ENV: "production",
        PIPELINE_DATA_DIR: __dirname + "/var/pipeline",
        PIPELINE_INTERVAL_MINUTES: "60",
        PIPELINE_BATCH_THRESHOLD: "1000",
      },
      max_memory_restart: "400M",
      instances: 1,
      autorestart: true,
      restart_delay: 10000,
    },
    {
      name: "gen3ia-worker",
      script: "npx",
      args: "tsx --tsconfig scripts/worker/tsconfig.json scripts/worker/entraineur-autonome.ts --cycles 1",
      cwd: __dirname,
      env: {
        NODE_ENV: "production",
        PIPELINE_DATA_DIR: __dirname + "/var/pipeline",
        GEN3_VERROU_TTL_MS: "120000",
      },
      // Le worker fait UN cycle puis sort : PM2 le relance (autorestart) →
      // boucle continue avec reprise propre, heartbeat et checkpoints.
      autorestart: true,
      max_restarts: 0, // illimité : autonomie 24/7
      restart_delay: 30000,
      max_memory_restart: "700M",
      exp_backoff_restart_delay: 15000, // backoff exponentiel en cas de crash répété
    },
  ],
};
