#!/usr/bin/env bash
# CLONER LES CINQ PROJETS OPEN SOURCE DE RECHERCHE AUTONOME (SHA épinglés).
#
# Usage (VPS gen3ia) :
#   cd /opt/gen3ia && bash recherche-autonome/cloner.sh
#
# Les dépôts sont clonés superficiellement (shallow) à la SHA mesurée au
# moment de l'intégration (2026-12-10). AI-Scientist a une LICENCE SOURCE
# SPÉCIFIQUE (usage de recherche) : son code n'est jamais vendored dans
# gen3ia — il est cloné ici uniquement, comme les autres.
#
# Branchement sur gen3 (adaptateurs, voir README.md) :
#   OPENAI_API_BASE=http://127.0.0.1:3000/api/v1  OPENAI_API_KEY=<clé g3a_>
#   model gen3-neural  →  le moteur neuronal gen3 répond en local.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPOTS="${DIR}/depots"
mkdir -p "${DEPOTS}"

cloner() {
  local repo="$1" dest="$2" sha="$3"
  if [ -d "${DEPOTS}/${dest}/.git" ]; then
    echo "[déjà présent] ${dest}"
    return 0
  fi
  echo "[clone shallow] ${repo} → ${DEPOTS}/${dest} @${sha}"
  git clone --depth 1 --quiet "https://github.com/${repo}.git" "${DEPOTS}/${dest}"
  (cd "${DEPOTS}/${dest}" && git fetch --depth 1 --quiet origin "${sha}" && git checkout --quiet --detach "${sha}")
  echo "[épinglé] ${dest} @$(git -C "${DEPOTS}/${dest}" rev-parse --short HEAD)"
}

cloner "InternScience/MLEvolve"              "mlevolve"        "652b389"
cloner "yanghangAI/MultiAgentAutoResearch"   "multiagent-auto" "16183ea"
cloner "MASWorks/ML-Agent"                   "ml-agent"        "15932e7"
cloner "karpathy/autoresearch"               "autoresearch"    "228791f"
cloner "SakanaAI/AI-Scientist"               "ai-scientist"    "22eb79b"

echo "Terminé. Dépôts épinglés dans ${DEPOTS}/ — voir ${DIR}/README.md pour les adaptateurs gen3."
