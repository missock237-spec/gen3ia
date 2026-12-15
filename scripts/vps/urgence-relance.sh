#!/bin/bash
# urgence-relance.sh <SHA> — VPS re-plein + prod 502 :
# 1) diagnostic  2) nettoyage agressif sûr  3) relance gen3ia (priorité absolue)
# 4) si place suffisante ET prod UP → application du build (finisher v4 local).
set -u
SHA="${1:-}"
export PATH=$PATH:/usr/local/bin:/usr/bin

echo "=== 1. ETAT ==="
df -h / | tail -1
/usr/bin/pm2 list 2>/dev/null | grep -aE "gen3ia|gen3-vision|updater" || echo "pm2 vide"
echo "--- occupation réelle (/ profondeur 2, Mo) ---"
du -x -m --max-depth=2 / 2>/dev/null | sort -rn | head -22

echo "=== 2. NETTOYAGE AGRESSIF SÛR ==="
# artefacts de livraison / temporaires
rm -f /tmp/next-build.verification.tar.gz /tmp/genRepare.json /tmp/pull-deploy.* /tmp/pull-fail.txt 2>/dev/null || true
find /tmp -maxdepth 1 -name "*.tar.gz" ! -name "next-build.tar.gz" -delete 2>/dev/null || true
rm -rf /tmp/next-build-staging /tmp/gen3ia-ffmpeg 2>/dev/null || true
# journaux
/usr/bin/pm2 flush >/dev/null 2>&1 || true
truncate -s 0 /var/log/syslog /var/log/syslog.1 /var/log/kern.log /var/log/auth.log 2>/dev/null || true
journalctl --vacuum-size=50M >/dev/null 2>&1 || true
find /var/log -name "*.gz" -mtime +2 -delete 2>/dev/null || true
find /opt/gen3ia /root/.pm2 -name "*.log" -size +20M -mtime +1 -delete 2>/dev/null || true
# caches
rm -rf /root/.npm/_cacache /root/.cache /var/cache/apt/archives/*.deb 2>/dev/null || true
# blobs hf orphelins (dupe 578 Mo ×2 constaté) : supprimer ceux non référencés par refs/snapshots
HUB=/opt/gen3ia/modeles-vision/hf-cache/hub
if [ -d "$HUB" ]; then
  for MODEL in "$HUB"/*; do
    [ -d "$MODEL/blobs" ] || continue
    python3 - "$MODEL" <<'PY' 2>/dev/null || true
import os, sys, glob
hub = sys.argv[1]
refs = set()
snapdir = os.path.join(hub, 'snapshots')
for root, dirs, files in os.walk(snapdir):
    for f in files:
        p = os.path.join(root, f)
        if os.path.islink(p):
            t = os.readlink(p)
            refs.add(os.path.normpath(os.path.join(os.path.dirname(p), t)))
for b in glob.glob(os.path.join(hub, 'blobs', '*')):
    if os.path.realpath(b) not in refs and b not in refs:
        print('ORPHELIN', b, os.path.getsize(b)//1024//1024, 'Mo')
        os.remove(b)
PY
  done
fi
# containerd orphelin si inactif
systemctl is-active --quiet containerd 2>/dev/null || rm -rf /var/lib/containerd/io.containerd.content.v1.content/blobs 2>/dev/null || true
# poids publics (images générées) : liste informative seulement, aucune suppression
echo "--- public (informatif, non supprimé) ---"
du -sm /opt/gen3ia/public 2>/dev/null | head -1

echo "=== 3. RELANCE gen3ia (priorité absolue) ==="
df -m / | awk 'NR==2{print "libre:",$4,"Mo"}'
ETAT=$(/usr/bin/pm2 jlist 2>/dev/null | python3 -c "
import json,sys
try:
    for p in json.load(sys.stdin):
        if p.get('name')=='gen3ia': print(p.get('pm2_env',{}).get('status','?'))
except Exception: print('?')" 2>/dev/null || echo '?')
echo "etat gen3ia: $ETAT"
if [ "$ETAT" != "online" ]; then
  echo "gen3ia $ETAT → relance"
  /usr/bin/pm2 delete gen3ia >/dev/null 2>&1 || true
  cd /opt/gen3ia 2>/dev/null && /usr/bin/pm2 start ecosystem.config.cjs --only gen3ia 2>&1 | tail -2 || /usr/bin/pm2 resurrect 2>&1 | tail -2
  /usr/bin/pm2 save >/dev/null 2>&1 || true
  sleep 12
else
  /usr/bin/pm2 restart gen3ia --update-env >/dev/null 2>&1 || true
  sleep 10
fi
echo "--- health local ---"
curl -s -m 15 -o /dev/null -w "127.0.0.1:3000/api/health HTTP %{http_code}\n" http://127.0.0.1:3000/api/health 2>/dev/null || echo "health KO"

echo "=== 4. APPLICATION DU BUILD si conditions réunies ==="
LIBRE=$(df -m / | awk 'NR==2{print $4}')
HEALTH=$(curl -s -m 15 -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/api/health 2>/dev/null || echo 000)
echo "libre=${LIBRE}Mo health=$HEALTH"
if [ -n "$SHA" ] && [ "${LIBRE:-0}" -ge 1500 ] && [ "$HEALTH" = "200" ] && [ -f /tmp/cd-finisher-local.sh ] && [ -s /tmp/next-build.tar.gz ]; then
  echo "conditions OK → finisher v4 local sur $SHA"
  rm -f /opt/gen3ia-updater/state/pull-fail.txt 2>/dev/null || true
  bash /tmp/cd-finisher-local.sh "$SHA" /tmp/next-build.tar.gz 2>&1 | tail -30
  CODE=${PIPESTATUS[0]}
  echo "=== code finisher: $CODE ==="
  sleep 8
  SERVI=$(curl -s -m 10 http://127.0.0.1:3000/version.json 2>/dev/null | grep -o '"gitSha": "[0-9a-f]*"' | cut -d'"' -f4)
  echo "servi=$SERVI cible=$SHA"
  if [ "$SERVI" = "$SHA" ]; then
    echo "=== BASCULE CONFIRMEE ==="
    rm -f /tmp/next-build.tar.gz /tmp/next-build.tar.gz.sha256
  fi
else
  echo "application différée (conditions non réunies) — prod rétablie d'abord"
fi

echo "=== FINAL ==="
df -h / | tail -1
curl -s -m 10 http://127.0.0.1:3000/version.json 2>/dev/null | grep -aE "gitSha|buildDate"
curl -s -m 10 -o /dev/null -w "health local HTTP %{http_code}\n" http://127.0.0.1:3000/api/health 2>/dev/null
