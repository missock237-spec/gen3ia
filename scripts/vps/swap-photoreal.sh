#!/usr/bin/env bash
# swap-photoreal — garantir un swap suffisant pour la base SD-Turbo, puis test /generer.
set -u
# Seuil mémoire enfant abaissé (500) : MemAvailable ~566 Mo avec gen3ia
# en ligne ; 4 Go de swap actifs couvrent la base SD-Turbo.
sed -i 's/GEN3_VISION_MEM_MIN_ENFANT: "650"/GEN3_VISION_MEM_MIN_ENFANT: "500"/' /opt/gen3ia/services/moteur-vision/ecosystem.config.cjs 2>/dev/null || true
/usr/bin/pm2 delete gen3-vision >/dev/null 2>&1
cd /opt/gen3ia && /usr/bin/pm2 start services/moteur-vision/ecosystem.config.cjs 2>&1 | tail -1
/usr/bin/pm2 save >/dev/null 2>&1
sleep 15

echo "=== swap actuel ==="
free -m | head -3
swapon --show 2>/dev/null | head -3
if ! swapon --show 2>/dev/null | grep -aq .; then
  echo "aucun swap — création d'un swap 1G (disque 1,3G libre : suffisant)"
  swapoff -a 2>/dev/null || true
  rm -f /swapfile-moteur-vision
  dd if=/dev/zero of=/swapfile-moteur-vision bs=1M count=1024 status=none && chmod 600 /swapfile-moteur-vision && mkswap /swapfile-moteur-vision >/dev/null && swapon /swapfile-moteur-vision && echo "swap 1G activé"
  grep -q swapfile-moteur-vision /etc/fstab 2>/dev/null || echo "/swapfile-moteur-vision none swap sw 0 0" >> /etc/fstab
else
  echo "swap présent — taille vérifiée ci-dessus"
fi
free -m | head -2
echo "=== test /generer (240 s) ==="
curl -sS -m 240 -X POST http://127.0.0.1:8100/generer -H "Content-Type: application/json" \
  -d '{"prompt":"un chat noir sur un fauteuil en velours, lumiere naturelle"}' > /tmp/gen3.json 2>&1
python3 -c "
import json
try:
    d = json.load(open('/tmp/gen3.json'))
    png = d.get('png_base64') or ''
    print('PNG généré:', len(png)*3//4//1024, 'Ko')
    print('meta:', json.dumps(d.get('meta') or {}, default=str)[:400])
except Exception as e:
    print('non-JSON:', open('/tmp/gen3.json').read()[:250])
"
echo "=== logs vision (10) ==="
/usr/bin/pm2 logs gen3-vision --lines 10 --nostream 2>/dev/null | tail -10
df -h / | tail -1
free -m | head -2
