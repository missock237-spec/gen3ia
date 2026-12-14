#!/usr/bin/env bash
# remise-etat — purge staging, redémarre gen3ia, applique le vhost WS, démarre le gateway, teste signup.
set -u
echo "=== disque ==="
df -h / | tail -1

echo "=== staging : purge .next (recréé à chaque CD) ==="
du -sh /opt/gen3ia-staging 2>/dev/null || echo "staging absent"
rm -rf /opt/gen3ia-staging/.next/cache /opt/gen3ia-staging/.next 2>/dev/null && echo "staging/.next purgé"
df -h / | tail -1

echo "=== app gen3ia : état pm2 ==="
/usr/bin/pm2 list 2>/dev/null | grep -aE "gen3ia|gateway" | head -5
/usr/bin/pm2 restart gen3ia --update-env >/dev/null 2>&1 && echo "gen3ia restart OK"
sleep 10
curl -sS -o /dev/null -m 15 -w "GET / → %{http_code}\n" http://127.0.0.1:3000/ || echo "app injoignable"

echo "=== signup (ENOSPC réparé ?) ==="
U="diagok$(date +%s)"
curl -sS -m 30 -X POST http://127.0.0.1:3000/api/auth/r2/signup -H "Content-Type: application/json" \
  -d "{\"firstName\":\"Ok\",\"lastName\":\"Test\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"TestDiag1234!\"}" | head -c 300; echo

echo "=== vhost WS : location /live-gateway ==="
F=$(grep -rl "gen3ia" /etc/nginx/ 2>/dev/null | grep -avE "\.dpkg" | head -1)
echo "vhost: $F"
if [ -n "$F" ] && ! grep -q "location /live-gateway" "$F"; then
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
  if nginx -t 2>&1 | tail -2; then nginx -s reload && echo "nginx reload OK"; else cp "$F.bak-live-gateway" "$F"; echo "restauré"; fi
else
  echo "location déjà présente ou vhost absent"
fi

echo "=== gateway pm2 ==="
cd /opt/gen3ia || exit 1
/usr/bin/pm2 startOrReload ecosystem.config.cjs --only gen3ia-live-gateway --update-env 2>&1 | tail -2
sleep 5
/usr/bin/pm2 list 2>/dev/null | grep -a live-gateway | head -2
/usr/bin/pm2 logs gen3ia-live-gateway --lines 6 --nostream 2>/dev/null | tail -6
curl -sS -m 10 -o /dev/null -w "WS local :8787 → %{http_code}\n" http://127.0.0.1:8787/ || true

echo "=== sondes publiques ==="
curl -sS -o /dev/null -m 15 -w "site https → %{http_code}\n" -H "User-Agent: Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" https://gen3ia.online -L || true
curl -sS -m 15 -o /dev/null -w "WS public /live-gateway → %{http_code}\n" -H "Upgrade: websocket" -H "Connection: Upgrade" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" https://gen3ia.online/live-gateway || true
df -h / | tail -1
