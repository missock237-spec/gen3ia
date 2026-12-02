#!/usr/bin/env bash
# DEPLOYMENT services/pipeline + worker neuronal GEN3IA (mission §7).
#
# Installe, construit et démarre le daemon de collecte + le worker neuronal
# sous PM2, sur l'infrastructure persistante (VPS). GitHub Actions ne sert
# qu'à la CI et aux déclenchements ponctuels — jamais d'infrastructure 24/7.
#
# Usage : bash services/pipeline/deploy.sh [--sans-worker]

set -euo pipefail
RACINE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$RACINE"

echo "[deploy] racine : $RACINE"

# 1. Dépendances du service de collecte (défaut corrigé : winston absent).
echo "[deploy] installation services/pipeline…"
(cd services/pipeline && npm install --no-fund --no-audit)

# 2. Répertoire de données partagé (config centrale des chemins).
mkdir -p "$RACINE/var/pipeline" "$RACINE/var/neural/checkpoints" "$RACINE/var/worker"

# 3. Typecheck du service (échec = déploiement refusé).
echo "[deploy] typecheck services/pipeline…"
(cd services/pipeline && npm run typecheck)

# 4. Démarrage PM2 (idempotent : reload si déjà présent).
export PIPELINE_DATA_DIR="$RACINE/var/pipeline"
if pm2 describe gen3ia-pipeline > /dev/null 2>&1; then
  pm2 reload ecosystem.config.js --only gen3ia-pipeline
else
  pm2 start ecosystem.config.js --only gen3ia-pipeline
fi

# 5. Worker neuronal (cycles A→F en continu) sauf --sans-worker.
if [[ "${1:-}" != "--sans-worker" ]]; then
  if pm2 describe gen3ia-worker > /dev/null 2>&1; then
    pm2 reload ecosystem.config.js --only gen3ia-worker
  else
    pm2 start ecosystem.config.js --only gen3ia-worker
  fi
fi

pm2 save
echo "[deploy] terminé — pm2 status :"
pm2 ls
