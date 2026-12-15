#!/usr/bin/env bash
# diag-moteurs — disque, pull-CD (pourquoi l'application échoue), photoreal, modèles vision/OCR.
set -u
echo "=== disque ==="
df -h / | tail -1

echo "=== pull-deploy.log (STATE_DIR) ==="
for F in /opt/gen3ia/var/cd-pull/deploy.log /opt/gen3ia-staging/deploy.log /opt/cd/deploy.log /opt/gen3ia/.cd/deploy.log; do
  [ -f "$F" ] && echo "--- $F (dernières 25 lignes) ---" && tail -25 "$F" && break
done
STATE=$(grep -rl "PULL:" /opt/gen3ia*/ 2>/dev/null --include="deploy.log" | head -1)
[ -n "$STATE" ] && echo "--- trouvé: $STATE ---" && tail -25 "$STATE"
find / -xdev -name "deploy.log" -mmin -1200 2>/dev/null | head -3

echo "=== version servie ==="
curl -sS -m 10 http://127.0.0.1:3000/api/health 2>/dev/null | head -c 200; echo
curl -sS -m 10 -o /dev/null -w "GET / → %{http_code}\n" http://127.0.0.1:3000/
/usr/bin/pm2 list 2>/dev/null | grep -aE "gen3ia|gateway" | head -5

echo "=== photoreal : env + modèle + endpoint ==="
grep -aE "GEN3_PHOTOREAL|PHOTOREAL" /opt/gen3ia/.env.production 2>/dev/null | head -4
env | grep -a GEN3_PHOTOREAL | head -2
/usr/bin/pm2 env gen3ia 2>/dev/null | grep -aE "GEN3_PHOTOREAL" | head -3
ls /opt/gen3ia/cache-modeles/ 2>/dev/null | head -6
ls /opt/gen3ia/cache-modeles/sd-turbo 2>/dev/null | head -6
curl -sS -m 15 -X POST http://127.0.0.1:3000/api/image/generate -H "Content-Type: application/json" -d '{"prompt":"test diagnostique"}' 2>/dev/null | head -c 300; echo
grep -rn "image/generate\|image-gen\|photoreal" app/api/ --include="route.ts" -l 2>/dev/null | head -6

echo "=== modèles vision / OCR disponibles ==="
ls /opt/gen3ia/modeles-vision/ 2>/dev/null | head -8
ls /opt/gen3ia/modeles-vision/hf-cache/hub/ 2>/dev/null | head -6
find /opt/gen3ia/modeles-vision -name "*.onnx" 2>/dev/null | head -4

echo "=== npm ci disque requis : node_modules staging ? ==="
du -sh /opt/gen3ia-staging 2>/dev/null || echo "staging absent"
free -m | head -2
