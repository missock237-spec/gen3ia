/**
 * Configuration pm2 du MOTEUR-VISION gen3 — moteur PRINCIPAL de génération
 * photoréaliste + vision avancée (127.0.0.1:8100, RAM bornée 1200 Mo ;
 * la base sd-turbo tourne en processus enfant hors pm2, RAM+swap libres).
 */
module.exports = {
  apps: [
    {
      name: "gen3-vision",
      script: "/opt/gen3ia/services/moteur-vision/moteur_vision.py",
      interpreter: "/opt/gen3ia/venv-vision/bin/python",
      cwd: "/opt/gen3ia",
      max_memory_restart: "1200M",
      time: true,
      env: {
        GEN3_RACINE_PROJET: "/opt/gen3ia",
        GEN3_VISION_POIDS: "/opt/gen3ia/modeles-vision",
        GEN3_VISION_PORT: "8100",
        GEN3_VISION_SEUIL: "55",
        GEN3_VISION_MAX_ESSAIS: "2",
        GEN3_VISION_OUTSCALE: "2",
        GEN3_VISION_TUILE: "256",
        GEN3_VISION_PAS_BASE: "2",
        // 2026-12-15 : 650 bloquait toute génération (MemAvailable 566 Mo avec
// gen3ia en ligne) alors que 4 Go de swap sont actifs — 500 rétablit le
// photoréalisme sur ce VPS sans risque d'OOM (le swap couvre la charge).
GEN3_VISION_MEM_MIN_ENFANT: "500",
        HF_HOME: "/opt/gen3ia/modeles-vision/hf-cache",
      },
    },
  ],
};
