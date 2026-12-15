#!/usr/bin/env bash
# photoreal-e2e — poids complets + génération réelle via /generer + chemin app complet.
set -u
echo "=== poids sd-turbo (COMPLET) ==="
ls -lh /opt/gen3ia/cache-modeles/sd-turbo/ 2>/dev/null
echo "=== dossierModelesPhotoreal réel (via le code app) ==="
cd /opt/gen3ia || exit 1
NODE_OPTIONS="--conditions=react-server" node --input-type=module -e "
const { photorealActive, modelesPhotorealPresents } = await import('./lib/neural/multimodal/fournisseur-photoreal.ts').catch(() => ({}));
" 2>/dev/null || true
# Le code TS ne se charge pas en node nu : on vérifie les FICHIERS directement.
BASE="/opt/gen3ia/cache-modeles/sd-turbo"
for F in clip_q8.onnx clip_fp16.onnx clip_fp16.onnx.data clip_fp32.onnx unet_fp32.onnx unet_fp16.onnx unet_q8.onnx vae_fp32.onnx vae_fp16.onnx model_manifest.json text_encoder config.json; do
  [ -s "$BASE/$F" ] && echo "  OK $F ($(stat -c%s "$BASE/$F" | numfmt --to=iec 2>/dev/null || stat -c%s "$BASE/$F"))" || echo "  ABSENT $F"
done

echo "=== TEST GÉNÉRATION RÉELLE POST :8100/generer (peut durer 2-4 min) ==="
curl -sS -m 300 -X POST http://127.0.0.1:8100/generer -H "Content-Type: application/json" \
  -d '{"prompt":"un chat noir assis sur un fauteuil en velours, lumiere naturelle, photographie"}' > /tmp/generer.json 2>/tmp/generer.err
CODE=$?
echo "curl exit: $CODE"
python3 -c "
import json
try:
    data = json.load(open('/tmp/generer.json'))
    meta = data.get('meta') or {}
    png = data.get('png_base64') or ''
    print('png_base64:', len(png), 'caractères (~', len(png)*3//4//1024, 'Ko)')
    for cle in ['photorealiste','score','verdict','pas','duree_s','moteur','essais']:
        if cle in str(meta):
            print(f'  meta.{cle}:', str(meta.get(cle))[:120])
except Exception as e:
    print('réponse non JSON:', e)
    print(open('/tmp/generer.json').read()[:300])
    print('err:', open('/tmp/generer.err').read()[:300])
"
echo "=== logs gen3-vision (15) ==="
/usr/bin/pm2 logs gen3-vision --lines 15 --nostream 2>/dev/null | tail -15
df -h / | tail -1
