# Vide les états d'échec du pull (backoff + blacklist) — usage : bash vide-etats-pull.sh [SHA]
export PATH=$PATH:/usr/local/bin:/usr/bin
SHA="${1:-}"
echo "=== états avant ==="
cat /opt/gen3ia-updater/state/pull-fail.txt 2>/dev/null || echo "(pull-fail absent)"
cat /opt/gen3ia-updater/state/failed_commits.txt 2>/dev/null || echo "(failed_commits absent)"
if [ -n "$SHA" ]; then
  sed -i "/$SHA/d" /opt/gen3ia-updater/state/failed_commits.txt 2>/dev/null || true
  rm -f /opt/gen3ia-updater/state/pull-fail.txt
else
  rm -f /opt/gen3ia-updater/state/pull-fail.txt /opt/gen3ia-updater/state/failed_commits.txt
fi
echo "=== pull-deploy ==="
bash /opt/gen3ia-updater/pull-deploy.sh 2>&1 | tail -30
echo "=== version servie ==="
sleep 8
curl -s -m 10 http://127.0.0.1:3000/version.json | grep -aE "gitSha|buildDate"
curl -s -m 10 http://127.0.0.1:3000/api/health | head -c 120; echo
echo "=== last-deployed ==="
cat /opt/gen3ia-updater/state/last-deployed.txt 2>/dev/null; echo
