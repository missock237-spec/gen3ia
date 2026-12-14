#!/usr/bin/env bash
# corrige-finale — vhost sans http2, logs gateway, ERREUR signup exacte.
set -u

echo "=== vhost : retirer http2 (nginx ancien) ==="
sed -i '/^    http2 on;$/d' /etc/nginx/sites-available/gen3ia.online.conf
nginx -t 2>&1 | tail -2 && nginx -s reload && echo "reload OK" || echo "::error::nginx -t encore en échec"

echo "=== gateway pm2 : logs ==="
/usr/bin/pm2 logs gen3ia-live-gateway --lines 15 --nostream 2>/dev/null | tail -15
/usr/bin/pm2 describe gen3ia-live-gateway 2>/dev/null | grep -aE "status|restarts|script path|error log" | head -5

echo "=== signup + ERREUR EXACTE du log ==="
U="diagex$(date +%s)"
curl -sS -m 30 -X POST http://127.0.0.1:3000/api/auth/r2/signup -H "Content-Type: application/json" \
  -d "{\"firstName\":\"Ex\",\"lastName\":\"Act\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"TestDiag1234!\"}" | head -c 200; echo
sleep 3
/usr/bin/pm2 logs gen3ia --out --lines 40 --nostream 2>/dev/null | grep -a "account_creation_failed" | tail -1 | python3 -c "
import sys, json
ligne = sys.stdin.read().strip()
debut = ligne.find('{')
try:
    obj = json.loads(ligne[debut:])
    err = obj.get('err', {})
    print('type:', err.get('type') or err.get('name'))
    print('message:', (err.get('message') or '')[:250])
    print('code:', err.get('Code') or err.get('code'))
    print('bucket:', err.get('BucketName'))
    print('stack (200):', (err.get('stack') or '')[:200].replace(chr(10), ' | '))
except Exception as e:
    print('parse:', e)
    print(ligne[:800])
"

echo "=== sondes ==="
curl -sS -o /dev/null -m 15 -w "site https → %{http_code}\n" -H "User-Agent: Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" https://gen3ia.online -L || true
curl -sS -m 15 -o /dev/null -w "WS public /live-gateway → %{http_code}\n" -H "Upgrade: websocket" -H "Connection: Upgrade" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" https://gen3ia.online/live-gateway || true
df -h / | tail -1
