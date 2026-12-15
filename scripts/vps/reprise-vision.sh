#!/usr/bin/env bash
# reprise-vision — tuer l'orphelin :8100, pm2 sain, test /generer réel.
set -u
echo "=== orphelin sur :8100 ==="
PID=$(ss -tlnp 2>/dev/null | grep -a 8100 | grep -aoE "pid=[0-9]+" | head -1 | cut -d= -f2)
echo "pid occupant: $PID"
if [ -n "$PID" ]; then
  ps -o pid,etime,rss,args -p "$PID" | tail -1 | head -c 200; echo
  kill -9 "$PID" 2>/dev/null && echo "orphelin tué"
  sleep 2
fi
echo "=== gen3-vision sous pm2 ==="
/usr/bin/pm2 delete gen3-vision >/dev/null 2>&1
cd /opt/gen3ia || exit 1
/usr/bin/pm2 start services/moteur-vision/ecosystem.config.cjs 2>&1 | tail -2
/usr/bin/pm2 save >/dev/null 2>&1 && echo "pm2 save OK"
sleep 20
echo "=== /sante ==="
curl -sS -m 15 http://127.0.0.1:8100/sante | head -c 400; echo
echo "=== TEST /generer (240 s) ==="
curl -sS -m 240 -X POST http://127.0.0.1:8100/generer -H "Content-Type: application/json" \
  -d '{"prompt":"un chat noir sur un fauteuil en velours, lumiere naturelle"}' > /tmp/gen2.json 2>&1
python3 -c "
import json
try:
    d = json.load(open('/tmp/gen2.json'))
    png = d.get('png_base64') or ''
    print('PNG généré:', len(png)*3//4//1024, 'Ko')
    m = d.get('meta') or {}
    print('meta:', json.dumps(m, default=str)[:400])
except Exception as e:
    print('non-JSON:', open('/tmp/gen2.json').read()[:250])
"
echo "=== logs pm2 gen3-vision (12) ==="
/usr/bin/pm2 logs gen3-vision --lines 12 --nostream 2>/dev/null | tail -12
echo "=== version servie ==="
curl -sS -m 10 http://127.0.0.1:3000/api/health | head -c 250; echo
/usr/bin/pm2 list 2>/dev/null | grep -aE "gen3ia|gateway|vision" | head -5
df -h / | tail -1
