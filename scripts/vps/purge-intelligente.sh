#!/usr/bin/env bash
# purge-intelligente — trouve ce qui remplit le disque, purge le sûr, protège contre la récurrence.
set -u
echo "=== disque AVANT ==="
df -h / | tail -1

echo "=== top répertoires (profondeur 2, /var /opt /root /home /tmp /usr) ==="
du -xh --max-depth=2 /var /opt /root /home /tmp 2>/dev/null | sort -rh | head -20

echo "=== docker : images/volumes/conteneurs ==="
docker system df 2>/dev/null | head -6
du -xh --max-depth=2 /var/lib/docker 2>/dev/null | sort -rh | head -8

echo "=== logs géants ==="
find /var/log -type f -size +100M -exec ls -lh {} \; 2>/dev/null | head -10
find /opt/gen3ia -type f -size +50M -not -path "*/node_modules/*" -not -path "*/cache-modeles/*" 2>/dev/null | head -10

echo "=== pm2 logs ==="
du -sh ~/.pm2/logs 2>/dev/null
ls -lhS ~/.pm2/logs 2>/dev/null | head -6

echo "=== purge sûre ==="
# logs pm2 > 50 Mo
find ~/.pm2/logs -type f -size +50M -exec truncate -s 0 {} \; 2>/dev/null && echo "pm2 logs tronqués"
# journaux journald > 1 semaine
journalctl --vacuum-time=3d 2>/dev/null | tail -1
# cache npm/yarn root
rm -rf /root/.npm/_cacache /root/.cache/yarn 2>/dev/null && echo "caches npm purgés"
# tmp vieux 2j
find /tmp -type f -mtime +2 -delete 2>/dev/null && echo "tmp vieux purgé"
# docker : buildcache + images suspendues (GARDER les volumes !)
docker builder prune -f 2>/dev/null | tail -1
docker image prune -f 2>/dev/null | tail -1
# logs nginx
find /var/log/nginx -type f -name "*.gz" -delete 2>/dev/null; find /var/log/nginx -type f -size +50M -exec truncate -s 0 {} \; 2>/dev/null && echo "logs nginx purgés"

echo "=== protection récurrence : logrotate pm2 ==="
cat > /etc/logrotate.d/pm2-gen3ia <<'LR'
/home/*/.pm2/logs/*.log /root/.pm2/logs/*.log {
  daily
  rotate 3
  size 50M
  compress
  missingok
  notifempty
  copytruncate
}
LR
echo "logrotate pm2 installé"

echo "=== cron hebdo : cache + tmp ==="
cat > /etc/cron.d/purge-gen3ia <<'CRON'
17 4 * * * root find /tmp -type f -mtime +2 -delete 2>/dev/null; find /root/.pm2/logs -type f -size +50M -exec truncate -s 0 {} \; 2>/dev/null; docker builder prune -f >/dev/null 2>&1 || true
CRON
chmod 644 /etc/cron.d/purge-gen3ia
echo "cron purge installé"

echo "=== disque APRÈS ==="
df -h / | tail -1
echo "=== top après ==="
du -xh --max-depth=2 /var /opt /root /home /tmp 2>/dev/null | sort -rh | head -12
