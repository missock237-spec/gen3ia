#!/usr/bin/env bash
# photoreal-relance — état + démarrage gen3-vision + test génération réel.
set -u
echo "=== pm2 complet ==="
/usr/bin/pm2 list 2>/dev/null | grep -aE "gen3|gateway|vision" | head -8

echo "=== gen3-vision ==="
/usr/bin/pm2 describe gen3-vision 2>/dev/null | grep -aE "status|restarts|script" | head -4
curl -sS -m 10 http://127.0.0.1:8100/sante 2>/dev/null | head -c 300; echo
if ! curl -sS -m 5 -o /dev/null http://127.0.0.1:8100/sante 2>/dev/null; then
  echo "service mort — démarrage via ecosystem moteur-vision"
  cd /opt/gen3ia || exit 1
  /usr/bin/pm2 start services/moteur-vision/ecosystem.config.cjs 2>&1 | tail -2
  sleep 12
  curl -sS -m 10 http://127.0.0.1:8100/sante | head -c 300; echo
  /usr/bin/pm2 save >/dev/null 2>&1 && echo "pm2 save OK"
fi

echo "=== logs gen3-vision (12) ==="
/usr/bin/pm2 logs gen3-vision --lines 12 --nostream 2>/dev/null | tail -12

echo "=== modèle sd-turbo présent ? ==="
ls -lh /opt/gen3ia/cache-modeles/sd-turbo/ 2>/dev/null | head -6
ls /opt/gen3ia/var/moteur-vision-dist/ 2>/dev/null | head -4

echo "=== TEST GÉNÉRATION PHOTORÉALISTE (POST /generer) ==="
curl -sS -m 300 -X POST http://127.0.0.1:8100/generer -H "Content-Type: application/json" \
  -d '{"prompt":"un chat noir assis sur un fauteuil en velours, lumière naturelle","nombre":1}' | head -c 600; echo

echo "=== professeur média : config ZAI (canal pull R2) ==="
grep -aE "ZAI_CONFIG|PROFESSEUR" /opt/gen3ia/.env.production 2>/dev/null | sed "s/=.*/=***/" | head -4
/usr/bin/pm2 env gen3ia 2>/dev/null | grep -aE "ZAI_CONFIG|GEN3_PROFESSEUR" | sed "s/=.*/=***/" | head -4

echo "=== passerelle interne /images/generations (via l'app ?) ==="
curl -sS -m 20 -o /dev/null -w "POST app /images/generations → %{http_code}\n" -X POST http://127.0.0.1:3000/images/generations -H "Content-Type: application/json" -d '{"prompt":"test"}' 2>/dev/null || true
ss -tlnp 2>/dev/null | grep -aE ":8100|:8188|:8788" | head -4
