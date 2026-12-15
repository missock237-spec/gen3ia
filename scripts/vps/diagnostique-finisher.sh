#!/bin/bash
# diagnostique-finisher.sh — lance le finisher directement, sortie complète.
set -u
export PATH=$PATH:/usr/local/bin:/usr/bin
SHA="$1"
echo "=== disque ==="
df -m / | awk 'NR==2{print "libre:",$4,"Mo"}'
echo "=== telecharge le finisher au SHA cible ==="
curl -fsSL -m 30 "https://raw.githubusercontent.com/missock237-spec/gen3ia/$SHA/infra/deploy/cd-finisher.sh" -o /tmp/cd-finisher-diag.sh || { echo "finisher inaccessible"; exit 9; }
chmod +x /tmp/cd-finisher-diag.sh
echo "=== RUNNING finisher (sortie COMPLETE) ==="
bash /tmp/cd-finisher-diag.sh "$SHA" /tmp/next-build.tar.gz 2>&1
echo "=== code: $? ==="
echo "=== journal deploy.log (15 dernieres lignes) ==="
tail -15 /opt/gen3ia-updater/state/deploy.log 2>/dev/null
echo "=== version servie ==="
curl -s -m 10 http://127.0.0.1:3000/version.json | grep -aE "gitSha|buildDate"
curl -s -m 10 http://127.0.0.1:3000/api/health | head -c 120; echo
