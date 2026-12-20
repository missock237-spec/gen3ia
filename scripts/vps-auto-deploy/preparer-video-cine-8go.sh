#!/usr/bin/env bash
# =====================================================================
# PRÉPARATION VPS 8 GO — SERVEUR DE GÉNÉRATION VIDÉO CINÉMATOGRAPHIQUE
# Session 15 · 2026-12-20 · à exécuter en root (console fournisseur)
#
# Rôle : transformer un VPS AlmaLinux neuf (4-8 Go RAM, SANS GPU) en
# serveur vidéo-ciné de gen3 — règle SNN : TOUT tourne en local
# (Hugging Face téléchargé, aucune IA externe), gouverneur d'énergie,
# cap 90 s par film.
#
# Le script est IDEMPOTENT (relançable sans risque).
# Usage : bash preparer-video-cine-8go.sh [--avec-lipsync]
# =====================================================================
set -euo pipefail

AVEC_LIPSYNC="--sans-lipsync"
[[ "${1:-}" == "--avec-lipsync" ]] && AVEC_LIPSYNC="--avec-lipsync"

REPO_URL="${REPO_URL:-https://github.com/missock237-spec/gen3ia.git}"
DOSSIER_REPO="/opt/gen3ia"
DOSSIER_VENV="/opt/gen3ia-cine-venv"
REDIS_URL="${REDIS_URL:-redis://127.0.0.1:6379/0}"
HF_CACHE="/opt/gen3ia-cache-hf"

echo "== [1/7] Outils de base =="
dnf install -y python3.11 python3.11-pip git curl ffmpeg redis >/dev/null 2>&1 \
  || dnf install -y python3 python3-pip git curl ffmpeg redis >/dev/null
systemctl enable --now redis 2>/dev/null || true

echo "== [2/7] Swap 4 Go (sécurité mémoire sur 8 Go) =="
if ! swapon --show | LC_ALL=C grep -q "/swapfile-cine"; then
  fallocate -l 4G /swapfile-cine
  chmod 600 /swapfile-cine && mkswap /swapfile-cine && swapon /swapfile-cine
  echo "/swapfile-cine none swap sw 0 0" >> /etc/fstab
fi
sysctl -w vm.swappiness=10 >/dev/null

echo "== [3/7] Dépôt gen3ia =="
if [[ ! -d "$DOSSIER_REPO/.git" ]]; then
  git clone "$REPO_URL" "$DOSSIER_REPO"
else
  git -C "$DOSSIER_REPO" pull --ff-only || true
fi

echo "== [4/7] Environnement Python + torch CPU (aucun GPU requis) =="
python3.11 -m venv "$DOSSIER_VENV" 2>/dev/null || python3 -m venv "$DOSSIER_VENV"
"$DOSSIER_VENV/bin/pip" install --upgrade pip --quiet
"$DOSSIER_VENV/bin/pip" install --quiet \
  torch --index-url https://download.pytorch.org/whl/cpu
"$DOSSIER_VENV/bin/pip" install --quiet \
  transformers diffusers accelerate safetensors redis httpx pytest

echo "== [5/7] Pré-téléchargement des modèles Hugging Face (local, définitif) =="
mkdir -p "$HF_CACHE"
export HF_HOME="$HF_CACHE"
"$DOSSIER_VENV/bin/python" - <<'PY'
from diffusers import StableDiffusionPipeline
from transformers import AutoTokenizer, VitsModel

# Voix : TTS français (~145 Mo)
AutoTokenizer.from_pretrained("facebook/mms-tts-fra")
VitsModel.from_pretrained("facebook/mms-tts-fra")
print("TTS français OK")

# Image : SD-Turbo — photoréalisme, 4 pas seulement (~2,5 Go)
StableDiffusionPipeline.from_pretrained(
    "stabilityai/sd-turbo", safety_checker=None, requires_safety_checker=False
)
print("SD-Turbo OK")
PY

echo "== [6/7] Test de fumée réel (film de 6 s, mode éco) =="
sudo -u "$(stat -c '%U' "$DOSSIER_REPO")" env HF_HOME="$HF_CACHE" \
  "$DOSSIER_VENV/bin/python" -m gen3_video_cine \
  --brief '{"titre":"Fumee","theme":"une mer calme au petit matin","duree":6,"personnages":[{"nom":"N","genre":"femme","espece":"humain","description":"voix du large"}]}' \
  --mode eco --sortie /tmp/gen3-cine-fumee \
  || (echo "ÉCHEC : le pipeline n'a pas produit de film — ne pas mettre en service." && exit 1)
test -s /tmp/gen3-cine-fumee/cinematique.mp4 || (echo "MP4 absent" && exit 1)
echo "Fumée OK : /tmp/gen3-cine-fumee/cinematique.mp4"

echo "== [7/7] Service systemd gen3-video-cine (worker Redis Streams) =="
cat > /etc/systemd/system/gen3-video-cine.service <<UNIT
[Unit]
Description=Gen3ia — worker vidéo-ciné (pipeline HF local, cap 90 s)
After=network.target redis.service

[Service]
Type=simple
WorkingDirectory=${DOSSIER_REPO}/services/orchestrator-24h
Environment=REDIS_URL=${REDIS_URL}
Environment=HF_HOME=${HF_CACHE}
Environment=GEN3_CINE_WATTS=${GEN3_CINE_WATTS:-45}
Environment=DATA_DIR=${DOSSIER_REPO}/services/orchestrator-24h/data
ExecStart=${DOSSIER_VENV}/bin/python ${DOSSIER_REPO}/services/orchestrator-24h/worker_video_cine.py
Restart=always
RestartSec=5
MemoryMax=7G
Nice=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now gen3-video-cine

cat <<FIN

=====================================================================
 VIDÉO-CINÉ PRÊT — VPS 8 Go sans GPU
=====================================================================
 Vérifier le service   : systemctl status gen3-video-cine
 Soumettre un film     : POST /api/media/cine (app gen3) avec
                         ORCHESTRATEUR_VIDEO_URL + ORCHESTRATEUR_CLE
 Capacité RAM          : SD-Turbo ≈ 3,5 Go + TTS ≈ 0,5 Go (un modèle
                         à la fois, gouverneur) → ≤ 5 Go sur 8 Go
 Énergie               : GEN3_CINE_WATTS (défaut 45 W) → Wh dans
                         chaque energie.json
 Lipsync (optionnel)   : relancer avec --avec-lipsync (Wav2Lip)
=====================================================================
FIN
