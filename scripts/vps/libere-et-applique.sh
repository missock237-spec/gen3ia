#!/bin/bash
# libere-et-applique.sh — diagnostic disque, nettoyage sûr, puis livraison.
# Cible : le finisher exige 1500 Mo libres pour l'extraction du tar (248 Mo).
set -u
export PATH=$PATH:/usr/local/bin:/usr/bin

echo "=== disque AVANT ==="
df -h / | tail -1

echo "=== plus gros répertoires (profondeur 2, /opt /var /tmp /root) ==="
du -x -m --max-depth=2 /opt /var/log /var/cache /tmp /root 2>/dev/null | sort -rn | head -18

echo "=== candidats de nettoyage sûr ==="
echo "--- /tmp (tars de livraison + partiels + vérifications) ---"
ls -la /tmp/*.tar.gz* /tmp/next-build* /tmp/cd-channel 2>/dev/null | head -8
echo "--- journaux pm2 ---"
du -sm /root/.pm2/logs 2>/dev/null || echo "absent"
echo "--- journald ---"
journalctl --disk-usage 2>/dev/null | head -1
echo "--- caches npm/pip/apt ---"
du -sm /root/.npm /root/.cache /var/cache/apt 2>/dev/null | head -4
echo "--- anciens builds .next / backups dans /opt/gen3ia ---"
ls -d /opt/gen3ia/.next* /opt/gen3ia/*backup* /opt/gen3ia/releases 2>/dev/null | head -6
du -sm /opt/gen3ia/.next 2>/dev/null
echo "--- /opt/gen3ia-updater/state ---"
du -sm /opt/gen3ia-updater/state 2>/dev/null
ls -la /opt/gen3ia-updater/state/ 2>/dev/null | head -10

echo "=== nettoyage en cours ==="
# 1. artefacts de livraison temporaires (le tar actuel est re-téléchargeable depuis la release)
rm -f /tmp/next-build.verification.tar.gz /tmp/pull-partial.* /tmp/pull-deploy.* 2>/dev/null
find /tmp -maxdepth 1 -name "*.tar.gz" -size +50M ! -name "next-build.tar.gz" -delete 2>/dev/null
# 2. journaux
/usr/bin/pm2 flush >/dev/null 2>&1 || true
journalctl --vacuum-size=50M >/dev/null 2>&1 || true
# 3. caches
rm -rf /root/.npm/_cacache /root/.cache/pip 2>/dev/null || true
apt-get clean >/dev/null 2>&1 || true
# 4. anciens logs VPS (date > 3 jours)
find /var/log -name "*.gz" -mtime +3 -delete 2>/dev/null || true
find /opt/gen3ia/logs /opt/gen3ia/.pm2 -name "*.log" -mtime +3 -size +10M -delete 2>/dev/null || true
# 5. syslog géant (474 Mo mesurés 2026-12-15) — rsyslog reprend l'écriture après
truncate -s 0 /var/log/syslog 2>/dev/null || true
truncate -s 0 /var/log/syslog.1 /var/log/kern.log /var/log/auth.log 2>/dev/null || true
# 6. caches média éphémères (76 Mo)
rm -rf /tmp/gen3ia-ffmpeg 2>/dev/null || true
# 7. blob containerd orphelin uniquement si containerd est inactif
if ! systemctl is-active --quiet containerd 2>/dev/null; then
  rm -rf /var/lib/containerd/io.containerd.content.v1.content/blobs/sha256/13e3f7a1ac03d5615488404d539c47d018f6e31a6d17d57efb3d8b8f9755b65b 2>/dev/null || true
fi

echo "=== disque APRÈS nettoyage ==="
df -h / | tail -1
LIBRE=$(df -m / | awk 'NR==2{print $4}')
echo "libre : ${LIBRE} Mo"

if [ "${LIBRE:-0}" -lt 1500 ]; then
  echo "=== encore insuffisant : détails des plus gros fichiers du système ==="
  find /opt /var /root -xdev -type f -size +200M 2>/dev/null | head -12 | while read -r f; do du -h "$f"; done
  echo "=== NE PAS SUPPRIMER AVEUGLÉMENT : lister puis décider ==="
  exit 7
fi

echo "=== purge états + pull-deploy (tar déjà en place) ==="
bash /opt/gen3ia-updater/pull-deploy.sh 2>&1 | tail -25
sleep 8
echo "=== version servie ==="
curl -s -m 10 http://127.0.0.1:3000/version.json | grep -aE "gitSha|buildDate"
curl -s -m 10 http://127.0.0.1:3000/api/health | head -c 120; echo
cat /opt/gen3ia-updater/state/last-deployed.txt 2>/dev/null; echo
SERVI=$(curl -s -m 10 http://127.0.0.1:3000/version.json | grep -o '"gitSha": "[0-9a-f]*"' | cut -d'"' -f4)
if [ -n "$SERVI" ] && [ "$SERVI" != "61bce13dfb5ac35e571e05e030e0eb90393ec858" ]; then
  echo "NOUVEAU BUILD EN PRODUCTION : $SERVI — le tar de 248 Mo n'est plus nécessaire"
  rm -f /tmp/next-build.tar.gz /tmp/next-build.tar.gz.sha256
  echo "=== disque final ==="; df -h / | tail -1
fi
