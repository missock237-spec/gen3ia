#!/bin/bash
# lit-etat-finisher.sh — note d échec exacte du finisher + journal complet.
set -u
export PATH=$PATH:/usr/local/bin:/usr/bin
echo "=== state/ complet ==="
ls -la /opt/gen3ia-updater/state/ 2>/dev/null
echo "=== heartbeat (note finisher-echec) ==="
cat /opt/gen3ia-updater/state/heartbeat.json 2>/dev/null || echo "heartbeat absent"
echo ""
echo "=== tous les fichiers de note ==="
grep -rl "finisher-echec" /opt/gen3ia-updater/state/ 2>/dev/null | head -3
for f in $(grep -rl "finisher-echec" /opt/gen3ia-updater/state/ 2>/dev/null | head -2); do
  echo "--- $f ---"; cat "$f" | head -c 600; echo ""
done
echo "=== deploy.log 40 dernieres lignes (brut) ==="
tail -40 /opt/gen3ia-updater/state/deploy.log 2>/dev/null
echo "=== autres journaux updater ==="
ls /opt/gen3ia-updater/*.log /opt/gen3ia-updater/state/*.log 2>/dev/null
tail -30 /opt/gen3ia-updater/updater.log 2>/dev/null || true
echo "=== pm2 updater logs (dernier reload) ==="
tail -30 /root/.pm2/logs/updater-out.log 2>/dev/null | head -30
tail -20 /root/.pm2/logs/updater-error.log 2>/dev/null | head -20
