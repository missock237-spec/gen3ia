#!/usr/bin/env bash
# nginx-ws-gateway — exécuté SUR LE VPS via ssh 'bash -s'.
# Expose le gateway Live (WebSocket :8787) derrière nginx en wss://…/live-gateway
# et démarre le process pm2 gen3ia-live-gateway.
set -u

echo "=== vhosts contenant gen3ia ==="
FICHIERS=$(grep -rl "gen3ia" /etc/nginx/ 2>/dev/null | grep -avE "\.dpkg" | head -5)
echo "$FICHIERS"
F=$(echo "$FICHIERS" | head -1)
if [ -z "$F" ]; then echo "::error::aucun vhost gen3ia trouvé"; exit 1; fi
echo "vhost cible: $F"

if grep -q "location /live-gateway" "$F"; then
  echo "location déjà présente — rien à insérer"
else
  cp "$F" "$F.bak-live-gateway"
  cat > /tmp/live-gateway.snippet <<'SNIPPET'
    location /live-gateway {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
SNIPPET
  awk -v snippet="/tmp/live-gateway.snippet" '
    !insere && /server_name/ && /gen3ia/ {
      print
      while ((getline ligne < snippet) > 0) print ligne
      close(snippet)
      insere = 1
      next
    }
    { print }
  ' "$F" > "$F.new"
  mv "$F.new" "$F"
  if ! nginx -t 2>&1 | tail -2; then
    echo "::error::nginx -t échec — restauration de la sauvegarde"
    cp "$F.bak-live-gateway" "$F"
    exit 1
  fi
fi

nginx -s reload && echo "nginx reload OK"

echo "=== pm2 gateway ==="
cd /opt/gen3ia || exit 1
/usr/bin/pm2 startOrReload ecosystem.config.cjs --only gen3ia-live-gateway --update-env 2>&1 | tail -3
sleep 4
/usr/bin/pm2 list 2>/dev/null | grep -a live-gateway | head -2
/usr/bin/pm2 logs gen3ia-live-gateway --lines 8 --nostream 2>/dev/null | tail -8

echo "=== sondes ==="
curl -sS -m 10 -o /dev/null -w "WS local :8787 → %{http_code}\n" http://127.0.0.1:8787/ || true
curl -sS -m 15 -o /dev/null -w "WS public /live-gateway → %{http_code}\n" -H "Upgrade: websocket" -H "Connection: Upgrade" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" https://gen3ia.online/live-gateway || true
