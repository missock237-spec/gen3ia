#!/usr/bin/env bash
# diag-endpoints — endpoint S3 exact de l'app + démarrage manuel du gateway.
set -u

echo "=== env R2/S3 de l'app (secrets masqués) ==="
for F in /opt/gen3ia/.env /opt/gen3ia/.env.local /opt/gen3ia/.env.production /opt/gen3ia/.env.genapi; do
  [ -f "$F" ] && echo "--- $F ---" && grep -aE "R2_|S3_|BUCKET|ENDPOINT" "$F" | sed -E "s/(KEY|SECRET|PASSWORD|TOKEN)=.*/\1=***/" | head -12
done

echo "=== docker ps : ports du s3 ==="
docker ps --format "{{.Names}} → {{.Ports}}" | head -8

echo "=== test HEAD gen3db sur les endpoints possibles ==="
for EP in "http://127.0.0.1:8333" "http://127.0.0.1:9000" "http://127.0.0.1:8334"; do
  curl -sS -m 6 -o /dev/null -w "$EP/gen3db → %{http_code}\n" -I "$EP/gen3db" 2>/dev/null || echo "$EP injoignable"
done

echo "=== gateway : démarrage manuel (capture d'erreur) ==="
cd /opt/gen3ia || exit 1
export GEN3IA_LIVE_RELAY_TOKEN="mppdQirxorUgYxNYHKxdWCm26OBvUcu864DnosrkmCI"
export LIVE_GATEWAY_PORT=8787
export NODE_OPTIONS="--conditions=react-server"
timeout 20 npx tsx scripts/live-gateway.mts > /tmp/gateway-manuel.log 2>&1
echo "exit: $?"
tail -20 /tmp/gateway-manuel.log

echo "=== pm2 describe gateway ==="
/usr/bin/pm2 describe gen3ia-live-gateway 2>/dev/null | grep -aE "status|script|interpreter|error" | head -6
