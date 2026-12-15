#!/usr/bin/env bash
# verdict-photoreal — logs boot gen3-vision, retry /generer, suivi deploy, E2E auth complet.
set -u
echo "=== gen3-vision : boot ==="
/usr/bin/pm2 list 2>/dev/null | grep -a gen3-vision | head -2
/usr/bin/pm2 logs gen3-vision --lines 30 --nostream 2>/dev/null | tail -30
echo "=== :8100 ==="
curl -sS -m 10 http://127.0.0.1:8100/sante | head -c 400; echo
ss -tlnp 2>/dev/null | grep -a 8100 | head -2
echo "=== retry /generer (240 s max) ==="
curl -sS -m 240 -X POST http://127.0.0.1:8100/generer -H "Content-Type: application/json" \
  -d '{"prompt":"un chat noir sur un fauteuil en velours, lumiere naturelle"}' > /tmp/gen.json 2>&1
python3 -c "
import json
try:
    d = json.load(open('/tmp/gen.json'))
    png = d.get('png_base64') or ''
    print('PNG:', len(png)*3//4//1024, 'Ko')
    m = d.get('meta') or {}
    print('meta:', json.dumps(m)[:500])
except Exception as e:
    print('non-JSON:', open('/tmp/gen.json').read()[:200])
"
echo "=== deploy : version servie ==="
curl -sS -m 10 http://127.0.0.1:3000/api/health | head -c 200; echo
curl -sS -m 10 -o /dev/null -w "GET / → %{http_code}\n" http://127.0.0.1:3000/
echo "=== E2E auth : signup + login + analyse vision + document ==="
U="browsertest$(date +%s)"
SIGNUP=$(curl -sS -m 30 -X POST http://127.0.0.1:3000/api/auth/r2/signup -H "Content-Type: application/json" \
  -d "{\"firstName\":\"Browser\",\"lastName\":\"Test\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"TestBrowser1234!\"}")
echo "signup: $(echo "$SIGNUP" | head -c 150)"
COOKIE=$(curl -sS -m 30 -c - -X POST http://127.0.0.1:3000/api/auth/r2/login -H "Content-Type: application/json" \
  -d "{\"email\":\"$U@gen3ia.online\",\"password\":\"TestBrowser1234!\"}" 2>/dev/null | grep -aE "session|token|firebase" | head -2)
echo "login cookies: $(echo "$COOKIE" | head -c 200)"
LOGIN_BODY=$(curl -sS -m 30 -X POST http://127.0.0.1:3000/api/auth/r2/login -H "Content-Type: application/json" \
  -d "{\"email\":\"$U@gen3ia.online\",\"password\":\"TestBrowser1234!\"}")
echo "login body: $(echo "$LOGIN_BODY" | head -c 300)"
echo "=== version.js / SHA servi ==="
curl -sS -m 10 https://gen3ia.online/version.json 2>/dev/null | head -c 200; echo
df -h / | tail -1
