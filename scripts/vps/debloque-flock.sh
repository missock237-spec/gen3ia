#!/bin/bash
# debloque-flock.sh <SHA> — tue le finisher figé qui tient deploy.lock depuis 14:20,
# redémarre le poller proprement, puis applique le build (finisher v4 local, retry ×6).
set -u
SHA="${1:-}"
export PATH=$PATH:/usr/local/bin:/usr/bin

echo "=== processus figés ==="
ps aux | grep -aE "cd-finisher|pull-deploy|deploy\.sh" | grep -av grep || echo "(aucun)"
echo "=== qui tient deploy.lock ? ==="
fuser -v /opt/gen3ia-updater/state/deploy.lock 2>&1 | head -3 || true

echo "=== kill des finisher/pull-deploy figés (pas pm2 updater lui-même) ==="
for PID in $(pgrep -f "cd-finisher|pull-deploy.sh" 2>/dev/null); do
  CMD=$(cat /proc/$PID/cmdline 2>/dev/null | tr '\0' ' ')
  echo "kill $PID : $CMD"
  kill -9 "$PID" 2>/dev/null || true
done
sleep 2
rm -f /opt/gen3ia-updater/state/deploy.lock 2>/dev/null || true
echo "=== après kill ==="
ps aux | grep -aE "cd-finisher|pull-deploy" | grep -av grep || echo "(aucun — verrou libre)"

echo "=== poller propre ==="
/usr/bin/pm2 restart updater >/dev/null 2>&1 || true

echo "=== disque ==="
df -m / | awk 'NR==2{print "libre:",$4,"Mo"}'

if [ -n "$SHA" ] && [ -f /tmp/cd-finisher-local.sh ]; then
  echo "=== application (finisher v4 local, retry ×6 sur flock) ==="
  CODE=1
  for ESSAI in 1 2 3 4 5 6; do
    echo "--- tentative $ESSAI/6 ---"
    SORTIE=$(bash /tmp/cd-finisher-local.sh "$SHA" /tmp/next-build.tar.gz 2>&1) && CODE=0 || CODE=$?
    echo "$SORTIE" | tail -24
    echo "=== code: $CODE ==="
    [ "$CODE" = "0" ] && break
    case "$SORTIE" in
      *"déjà en cours"*) sleep 45 ;;
      *) break ;;
    esac
  done
  sleep 8
  SERVI=$(curl -s -m 10 http://127.0.0.1:3000/version.json 2>/dev/null | grep -o '"gitSha": "[0-9a-f]*"' | cut -d'"' -f4)
  echo "servi=$SERVI"
  echo "cible=$SHA"
  if [ "$SERVI" = "$SHA" ]; then
    echo "=== BASCULE CONFIRMEE ==="
    rm -f /tmp/next-build.tar.gz /tmp/next-build.tar.gz.sha256
    df -h / | tail -1
    /usr/bin/pm2 list 2>/dev/null | grep -aE "gen3ia|gen3-vision|updater"
    exit 0
  fi
  echo "::error::version servie != cible"
  exit 1
fi
echo "pas de SHA/finisher — déblocage seul"
