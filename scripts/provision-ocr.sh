#!/usr/bin/env bash
# PROVISIONNEMENT OCR LOCAL (P0-vision 2026-12-22) — données de langue
# tessdata_fast (Apache 2.0) pour le moteur tesseract.js branché dans
# lib/live/vision/ocr-tesseract.ts. AUCUN service IA externe au runtime :
# le téléchargement n'a lieu QU'AU PROVISIONNEMENT (développeur/déploiement),
# l'exécution est 100 % locale (wasm npm + fichiers dans GEN3IA_OCR_LANG_PATH).
#
# Usage : scripts/provision-ocr.sh [répertoire]   (défaut : var/ocr du dépôt)
set -euo pipefail

REPERTOIRE="${1:-$(cd "$(dirname "$0")/.." && pwd)/var/ocr}"
TESSDATA_URL="https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main"
MIN_OCTETS=200000

mkdir -p "$REPERTOIRE"
for langue in fra eng; do
  fichier="$REPERTOIRE/$langue.traineddata"
  if [ -f "$fichier" ] && [ "$(stat -c%s "$fichier")" -ge "$MIN_OCTETS" ]; then
    echo "[ocr] $fichier déjà présent ($(stat -c%s "$fichier") octets) — ok"
    continue
  fi
  echo "[ocr] téléchargement tessdata_fast/$langue.traineddata → $fichier"
  curl -fsSL "$TESSDATA_URL/$langue.traineddata" -o "$fichier"
  taille=$(stat -c%s "$fichier")
  if [ "$taille" -lt "$MIN_OCTETS" ]; then
    echo "[ocr] ERREUR : $fichier trop petit ($taille octets < $MIN_OCTETS) — fichier corrompu" >&2
    exit 1
  fi
  echo "[ocr] $langue ok ($taille octets)"
done
echo "[ocr] provisionnement terminé — GEN3IA_OCR_LANG_PATH=$REPERTOIRE"
