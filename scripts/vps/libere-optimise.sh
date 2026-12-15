#!/bin/bash
# libere-optimise.sh <SHA> — nettoie le VPS ciblé puis applique le build.
# Constat 14:02 : / 23.7G dont /opt/gen3ia-staging 1538 Mo (extractions ratées),
# /opt/gen3ia 9.6G, /opt/seaweedfs 2.5G (DONNÉES — ne pas toucher).
set -u
SHA="${1:-}"
export PATH=$PATH:/usr/local/bin:/usr/bin

echo "=== AVANT ==="
df -m / | awk 'NR==2{print "libre:",$4,"Mo"}'

echo "=== détail /opt/gen3ia (Mo) ==="
du -x -m --max-depth=1 /opt/gen3ia 2>/dev/null | sort -rn | head -14

echo "=== détail /var/lib (Mo) ==="
du -x -m --max-depth=1 /var/lib 2>/dev/null | sort -rn | head -8

echo "=== 1. STAGING : purge complète (recréé à chaque deploy) ==="
mkdir -p /opt/gen3ia-staging
rm -rf /opt/gen3ia-staging/.next /opt/gen3ia-staging/package.json /opt/gen3ia-staging/package-lock.json 2>/dev/null || true
find /opt/gen3ia-staging -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null || true
echo "staging purgé : $(du -sm /opt/gen3ia-staging 2>/dev/null | cut -f1) Mo restants"

echo "=== 2. .next/cache runtime (régénérable) ==="
du -sm /opt/gen3ia/.next/cache 2>/dev/null | head -1
rm -rf /opt/gen3ia/.next/cache/* 2>/dev/null || true

echo "=== 3. logs pm2 + journald ==="
/usr/bin/pm2 flush >/dev/null 2>&1 || true
find /root/.pm2/logs -type f -size +10M -exec truncate -s 0 {} \; 2>/dev/null || true
journalctl --vacuum-size=50M >/dev/null 2>&1 || true
truncate -s 0 /var/log/syslog /var/log/syslog.1 /var/log/kern.log 2>/dev/null || true

echo "=== 4. blobs hf orphelins (erreurs visibles) ==="
HUB=/opt/gen3ia/modeles-vision/hf-cache/hub
for MODEL in "$HUB"/*; do
  [ -d "$MODEL/blobs" ] || continue
  echo "--- $MODEL ---"
  python3 - "$MODEL" <<'PY'
import os, sys, glob
hub = sys.argv[1]
refs = set()
snapdir = os.path.join(hub, 'snapshots')
if os.path.isdir(snapdir):
    for root, dirs, files in os.walk(snapdir):
        for f in files:
            p = os.path.join(root, f)
            if os.path.islink(p):
                t = os.readlink(p)
                refs.add(os.path.normpath(os.path.join(os.path.dirname(p), t)))
            else:
                refs.add(os.path.normpath(p))
freed = 0
for b in glob.glob(os.path.join(hub, 'blobs', '*')):
    rp = os.path.realpath(b)
    if rp not in refs and b not in refs:
        sz = os.path.getsize(b)
        freed += sz
        print('ORPHELIN %s %d Mo → suppression' % (os.path.basename(b), sz//1024//1024))
        os.remove(b)
print('libéré: %d Mo' % (freed//1024//1024))
PY
done

echo "=== 5. docker/containerd ==="
if command -v docker >/dev/null 2>&1 && systemctl is-active --quiet docker 2>/dev/null; then
  docker system prune -f >/dev/null 2>&1 || true
  echo "docker prune fait"
else
  rm -rf /var/lib/containerd/io.containerd.content.v1.content/blobs 2>/dev/null || true
fi

echo "=== APRES NETTOYAGE ==="
LIBRE=$(df -m / | awk 'NR==2{print $4}')
echo "libre: ${LIBRE} Mo"

echo "=== si encore < 3000 : plus gros fichiers individuels ==="
if [ "${LIBRE:-0}" -lt 3000 ]; then
  find /opt /var /root -xdev -type f -size +100M 2>/dev/null | head -16 | while read -r f; do du -m "$f" 2>/dev/null; done | sort -rn
fi

echo "=== 5bis. RELANCE gen3ia si arrêté (priorité absolue) ==="
ETAT=$(/usr/bin/pm2 jlist 2>/dev/null | python3 -c "
import json,sys
try:
    for p in json.load(sys.stdin):
        if p.get('name')=='gen3ia': print(p.get('pm2_env',{}).get('status','?'))
except Exception: print('?')" 2>/dev/null || echo '?')
echo "etat gen3ia: $ETAT"
if [ "$ETAT" != "online" ]; then
  echo "gen3ia $ETAT → relance (ecosystem VPS, sinon resurrect)"
  /usr/bin/pm2 delete gen3ia >/dev/null 2>&1 || true
  cd /opt/gen3ia 2>/dev/null && /usr/bin/pm2 start ecosystem.config.cjs --only gen3ia 2>&1 | tail -2 || /usr/bin/pm2 resurrect 2>&1 | tail -2
  /usr/bin/pm2 save >/dev/null 2>&1 || true
  sleep 12
fi
curl -s -m 15 -o /dev/null -w "health après relance HTTP %{http_code}\n" http://127.0.0.1:3000/api/health 2>/dev/null || true

echo "=== santé prod ==="
curl -s -m 15 -o /dev/null -w "health HTTP %{http_code}\n" http://127.0.0.1:3000/api/health 2>/dev/null

echo "=== 6. APPLICATION DU BUILD ==="
if [ -n "$SHA" ] && [ "${LIBRE:-0}" -ge 1500 ] && [ -f /tmp/cd-finisher-local.sh ]; then
  if [ ! -s /tmp/next-build.tar.gz ] || ! (cd /tmp && sha256sum -c next-build.tar.gz.sha256) >/dev/null 2>&1; then
    echo "::error::tar absent ou inintègre sur le VPS — relancer urgence-relance pour le re-scp"; exit 5
  fi
  echo "conditions OK → finisher v4 sur $SHA"
  rm -f /opt/gen3ia-updater/state/pull-fail.txt 2>/dev/null || true
  # PURGE BLACKLIST : les échecs poller antérieurs (tar purgé à la volée,
  # finisher inaccessible) ont pu blacklister ce SHA — exit 3 sinon (constat 18:24)
  sed -i "/$SHA/d" /opt/gen3ia-updater/state/failed_commits.txt 2>/dev/null || true
  echo "blacklist purgée pour ce SHA"
  CODE=1
  for ESSAI in 1 2 3 4 5; do
    echo "--- tentative finisher $ESSAI/5 ---"
    SORTIE=$(bash /tmp/cd-finisher-local.sh "$SHA" /tmp/next-build.tar.gz 2>&1) && CODE=0 || CODE=$?
    echo "$SORTIE" | tail -20
    echo "=== code finisher: $CODE ==="
    if [ "$CODE" = "0" ]; then break; fi
    case "$SORTIE" in
      *"déjà en cours"*) echo "flock tenu par le poller — nouvel essai dans 50 s"; sleep 50 ;;
      *) echo "échec non-transient — arrêt des essais"; break ;;
    esac
  done
  sleep 8
  SERVI=$(curl -s -m 10 http://127.0.0.1:3000/version.json 2>/dev/null | grep -o '"gitSha": "[0-9a-f]*"' | cut -d'"' -f4)
  echo "servi=$SERVI cible=$SHA"
  if [ "$SERVI" = "$SHA" ]; then
    echo "=== BASCULE CONFIRMEE ==="
    rm -f /tmp/next-build.tar.gz /tmp/next-build.tar.gz.sha256
    df -h / | tail -1
    exit 0
  fi
  echo "::error::version servie != cible"
  exit 1
fi
echo "application non tentée (libre=$LIBRE ou finisher/tar absents)"
exit 0
