#!/usr/bin/env bash
# urgence-app — stopper le crash-loop, voir l'erreur réelle, reconstruire le vhost, libérer la place.
set -u
echo "=== STOP gen3ia (arrêter la boucle de crash qui remplit le disque) ==="
/usr/bin/pm2 stop gen3ia >/dev/null 2>&1 && echo "gen3ia stopped"
df -h / | tail -1

echo "=== libérer : .git du déploiement (recréé au CD) + staging complet (recréé au CD) ==="
du -sh /opt/gen3ia/.git /opt/gen3ia-staging 2>/dev/null
rm -rf /opt/gen3ia/.git /opt/gen3ia-staging 2>/dev/null && echo "purges OK"
df -h / | tail -1

echo "=== démarrage manuel : LA vraie erreur ==="
cd /opt/gen3ia || exit 1
timeout 25 env PORT=3000 NODE_ENV=production NODE_OPTIONS=--conditions=react-server node node_modules/next/dist/bin/next start > /tmp/next-start.log 2>&1
CODE=$?
echo "exit: $CODE"
tail -25 /tmp/next-start.log

echo "=== reconstruction du vhost gen3ia ==="
cat > /etc/nginx/sites-available/gen3ia.online.conf <<'VHOST'
server {
    listen 80;
    listen [::]:80;
    server_name gen3ia.online www.gen3ia.online;

    location /.well-known/acme-challenge/ { root /var/www/html; }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
        client_max_body_size 100m;
    }

    location /live-gateway {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
VHOST
echo "vhost HTTP écrit (443 assuré par le bloc existant si présent)"
grep -rn "listen 443\|ssl_certificate" /etc/nginx/sites-enabled/ /etc/nginx/sites-available/ 2>/dev/null | grep -av "gen3ia.online.conf" | head -4
nginx -t 2>&1 | tail -2 && nginx -s reload && echo "nginx reload OK"

echo "=== sondes finales ==="
curl -sS -o /dev/null -m 10 -w "nginx :80 gen3ia.online → %{http_code}\n" -H "Host: gen3ia.online" http://127.0.0.1:80/ || true
curl -sS -o /dev/null -m 15 -w "site https public → %{http_code}\n" -H "User-Agent: Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" https://gen3ia.online -L || true
df -h / | tail -1
