#!/usr/bin/env bash
# restauration-finale — vhost 443 complet + pm2 frais gen3ia + signup + sondes.
set -u

echo "=== certs disponibles ==="
ls /etc/letsencrypt/live/ 2>/dev/null | head -4

echo "=== vhost gen3ia (80 redirect + 443 TLS + WS gateway) ==="
CERT_DIR="/etc/letsencrypt/live/gen3ia.online"
if [ ! -d "$CERT_DIR" ]; then
  CERT_DIR=$(ls -d /etc/letsencrypt/live/*/ 2>/dev/null | head -1 | sed 's:/$::')
fi
echo "cert dir: $CERT_DIR"

cat > /etc/nginx/sites-available/gen3ia.online.conf <<VHOST
server {
    listen 80;
    listen [::]:80;
    server_name gen3ia.online www.gen3ia.online;

    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 301 https://gen3ia.online\$request_uri; }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name gen3ia.online www.gen3ia.online;

    ssl_certificate $CERT_DIR/fullchain.pem;
    ssl_certificate_key $CERT_DIR/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    client_max_body_size 100m;

    location /live-gateway {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
    }
}
VHOST

if [ ! -f "$CERT_DIR/fullchain.pem" ]; then
  echo "::warning::certs absents — vhost HTTP seul (certbot à relancer)"
  sed -i '/listen 443/,/ssl_dhparam/d' /etc/nginx/sites-available/gen3ia.online.conf
fi
nginx -t 2>&1 | tail -2 && nginx -s reload && echo "nginx reload OK" || echo "::error::nginx -t échec"

echo "=== pm2 : gen3ia frais (delete + start) ==="
/usr/bin/pm2 delete gen3ia >/dev/null 2>&1
cd /opt/gen3ia || exit 1
/usr/bin/pm2 start ecosystem.config.cjs --only gen3ia --update-env 2>&1 | tail -2
sleep 15
/usr/bin/pm2 list 2>/dev/null | grep -aE "gen3ia|gateway" | head -4
curl -sS -o /dev/null -m 15 -w "GET local :3000 → %{http_code}\n" http://127.0.0.1:3000/

echo "=== gateway ==="
/usr/bin/pm2 startOrReload ecosystem.config.cjs --only gen3ia-live-gateway --update-env 2>&1 | tail -2
sleep 5
/usr/bin/pm2 list 2>/dev/null | grep -a live-gateway | head -2
curl -sS -m 10 -o /dev/null -w "WS local :8787 → %{http_code}\n" http://127.0.0.1:8787/ || true

echo "=== signup ==="
U="diagfin$(date +%s)"
curl -sS -m 30 -X POST http://127.0.0.1:3000/api/auth/r2/signup -H "Content-Type: application/json" \
  -d "{\"firstName\":\"Fin\",\"lastName\":\"Resto\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"TestDiag1234!\"}" | head -c 300; echo

echo "=== sondes publiques ==="
curl -sS -o /dev/null -m 15 -w "site https → %{http_code}\n" -H "User-Agent: Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" https://gen3ia.online -L || true
curl -sS -m 15 -o /dev/null -w "signup https → %{http_code}\n" -X POST -H "User-Agent: Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" -H "Content-Type: application/json" -d '{}' https://gen3ia.online/api/auth/r2/signup || true
curl -sS -m 15 -o /dev/null -w "WS public /live-gateway → %{http_code}\n" -H "Upgrade: websocket" -H "Connection: Upgrade" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" https://gen3ia.online/live-gateway || true
/usr/bin/pm2 save >/dev/null 2>&1 && echo "pm2 save OK"
df -h / | tail -1
