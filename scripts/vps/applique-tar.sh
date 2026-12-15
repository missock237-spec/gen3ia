#!/bin/bash
# applique-tar.sh <SHA> — applique le tar déjà scp (intègre) sur le VPS
# avec le finisher LOCAL scp au préalable (pas celui téléchargé au SHA cible,
# qui peut être antérieur au correctif v4 « MODE DÉGRADÉ TOTAL »).
set -u
SHA="${1:?usage: applique-tar.sh <SHA_CIBLE>}"
export PATH=$PATH:/usr/local/bin:/usr/bin

echo "=== integrite du tar scp ==="
(cd /tmp && sha256sum -c next-build.tar.gz.sha256) || { echo "::error::tar corrompu pendant scp"; exit 1; }
stat -c"tar sur VPS : %s octets" /tmp/next-build.tar.gz

echo "=== etats d echec avant purge ==="
cat /opt/gen3ia-updater/state/failed_commits.txt 2>/dev/null || echo "(aucune blacklist)"
cat /opt/gen3ia-updater/state/pull-fail.txt 2>/dev/null || echo "(aucun backoff)"
rm -f /opt/gen3ia-updater/state/pull-fail.txt
sed -i "/$SHA/d" /opt/gen3ia-updater/state/failed_commits.txt 2>/dev/null || true

echo "=== finisher LOCAL (bash -n valide, contient MODE DEGRADE TOTAL v4) ==="
grep -c "MODE DÉGRADÉ TOTAL" /tmp/cd-finisher-local.sh || echo "AVERTISSEMENT: v4 absent de ce finisher"
/usr/bin/pm2 restart updater >/dev/null 2>&1 || true
bash /tmp/cd-finisher-local.sh "$SHA" /tmp/next-build.tar.gz 2>&1 | tail -30
CODE=${PIPESTATUS[0]}
echo "=== code finisher: $CODE ==="

sleep 8
echo "=== version servie ==="
curl -s -m 10 http://127.0.0.1:3000/version.json | grep -aE "gitSha|buildDate"
curl -s -m 10 http://127.0.0.1:3000/api/health | head -c 120; echo
SERVI=$(curl -s -m 10 http://127.0.0.1:3000/version.json | grep -o '"gitSha": "[0-9a-f]*"' | cut -d'"' -f4)
echo "servi=$SERVI"
echo "cible=$SHA"
if [ "$SERVI" = "$SHA" ]; then
  echo "=== BASCULE CONFIRMEE ==="
  rm -f /tmp/next-build.tar.gz /tmp/next-build.tar.gz.sha256
  echo "=== disque final ==="
  df -h / | tail -1
  echo "=== pm2 ==="
  /usr/bin/pm2 list 2>/dev/null | grep -aE "gen3ia|gen3-vision|updater"
  exit 0
fi
echo "::error::version servie ($SERVI) != cible ($SHA) — bascule non confirmée"
exit 1
