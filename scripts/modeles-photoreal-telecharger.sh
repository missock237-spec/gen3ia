#!/bin/bash
# Téléchargement des poids SD-Turbo (photoréalisme local) sur le serveur.
# Miroir ModelScope (huggingface.co est bloqué depuis ce réseau).
# Usage : bash scripts/modeles-photoreal-telecharger.sh [dossier]
# Après téléchargement : bash scripts/modeles-photoreal-converter.py (voir scripts/ml/)
set -e
M="${1:-${GEN3_MODELES_PHOTOREAL:-$(pwd)/cache-modeles/sd-turbo}}"
B="https://modelscope.cn/models/AI-ModelScope/sd-turbo/resolve/master"
mkdir -p "$M"/{unet,text_encoder,vae,tokenizer,scheduler}

telecharger() { # chemin-repo, taille-octets-exacte, sortie
  local F="$1" TAILLE="$2" SORTIE="$3"
  if [ -f "$SORTIE" ] && [ "$(stat -c%s "$SORTIE")" = "$TAILLE" ]; then
    echo "✓ déjà présent $SORTIE"; return 0
  fi
  local TM=33554432
  local N=$(( TAILLE / TM + 1 ))
  local P="/tmp/sd-parts-$(basename "$SORTIE")"
  mkdir -p "$P"
  for ESSAI in 1 2 3 4 5 6; do
    for i in $(seq 0 $((N-1))); do
      [ -s "$P/$i" ] && continue
      local DEBUT=$(( i * TM )) FIN=$(( (i+1) * TM - 1 ))
      [ $FIN -ge $TAILLE ] && FIN=$(( TAILLE - 1 ))
      ( curl -sSL -m 900 --retry 6 --retry-delay 2 --retry-all-errors \
          --speed-limit 8000 --speed-time 25 \
          -r "$DEBUT-$FIN" -o "$P/$i.part" "$B/$F" \
        && [ -s "$P/$i.part" ] && mv "$P/$i.part" "$P/$i" ) &
      [ $(( i % 8 )) = 7 ] && wait
    done
    wait
    local RESTE=$(for i in $(seq 0 $((N-1))); do [ -s "$P/$i" ] || echo x; done | wc -l)
    echo "essai $ESSAI : $RESTE/$N morceaux manquants ($SORTIE)"
    [ $RESTE = 0 ] && break
  done
  if [ "$(for i in $(seq 0 $((N-1))); do [ -s "$P/$i" ] || echo x; done | wc -l)" = 0 ]; then
    cat $(for i in $(seq 0 $((N-1))); do echo "$P/$i"; done) > "$SORTIE"
    rm -rf "$P"
    echo "✓ $SORTIE ($(stat -c%s "$SORTIE") octets)"
  else
    echo "ÉCHEC $SORTIE"; return 1
  fi
}

# fichiers de configuration
for f in unet/config.json vae/config.json text_encoder/config.json \
         scheduler/scheduler_config.json model_index.json \
         tokenizer/tokenizer.json tokenizer/tokenizer_config.json \
         tokenizer/special_tokens_map.json tokenizer/vocab.json tokenizer/merges.txt; do
  curl -sSL -f -o "$M/$f" "$B/$f" && echo "cfg ✓ $f"
done

# poids fp16 (tailles exactes — au-delà d'EOF le CDN renvoie 416)
telecharger "unet/diffusion_pytorch_model.fp16.safetensors" 1731904736 "$M/unet/diffusion_pytorch_model.fp16.safetensors"
telecharger "vae/diffusion_pytorch_model.fp16.safetensors" 167335342 "$M/vae/diffusion_pytorch_model.fp16.safetensors"
telecharger "text_encoder/model.fp16.safetensors" 680820392 "$M/text_encoder/model.fp16.safetensors"

echo "TÉLÉCHARGEMENTS OK — convertir avec scripts/ml/convertir-sd-turbo-onnx.py"
