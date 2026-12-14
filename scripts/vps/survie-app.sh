#!/usr/bin/env bash
# survie-app — pourquoi gen3ia ne démarre pas + libérer plus + restart.
set -u
echo "=== pm2 list ==="
/usr/bin/pm2 list 2>/dev/null | head -12
echo "=== logs gen3ia (30 dernières lignes err) ==="
/usr/bin/pm2 logs gen3ia --err --lines 30 --nostream 2>/dev/null | tail -30
echo "=== logs gen3ia (out, 20) ==="
/usr/bin/pm2 logs gen3ia --out --lines 20 --nostream 2>/dev/null | tail -20
echo "=== nginx ? ==="
systemctl is-active nginx 2>/dev/null; ps aux | grep -ac "[n]ginx: master" || true
curl -sS -o /dev/null -m 5 -w "nginx local :80 → %{http_code}\n" http://127.0.0.1:80/ || true

echo "=== libérer : git gc + compression datasets/training ==="
df -h / | tail -1
cd /opt/gen3ia && git gc --prune=now 2>&1 | tail -1; du -sh .git 2>/dev/null
cd /opt/gen3ia && for D in datasets training; do
  if [ -d "$D" ] && [ ! -f "$D.tar.gz" ]; then
    tar czf "$D.tar.gz" "$D" 2>/dev/null && rm -rf "$D" && echo "$D compressé → $(du -sh $D.tar.gz | cut -f1)"
  fi
done
df -h / | tail -1

echo "=== restart gen3ia ==="
/usr/bin/pm2 restart gen3ia --update-env >/dev/null 2>&1; sleep 12
curl -sS -o /dev/null -m 15 -w "GET / → %{http_code}\n" http://127.0.0.1:3000/
echo "=== .next intact ? ==="
ls /opt/gen3ia/.next/BUILD_ID /opt/gen3ia/.next/server 2>/dev/null | head -3

echo "=== vhost nginx (recherche élargie) ==="
grep -rl "gen3ia\|proxy_pass" /etc/nginx/sites-available/ /etc/nginx/conf.d/ /etc/nginx/nginx.conf 2>/dev/null | head -5
ls -la /etc/nginx/sites-available/ /etc/nginx/sites-enabled/ 2>/dev/null | head -10

echo "=== signup ==="
U="diags$(date +%s)"
curl -sS -m 30 -X POST http://127.0.0.1:3000/api/auth/r2/signup -H "Content-Type: application/json" \
  -d "{\"firstName\":\"S\",\"lastName\":\"V\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"TestDiag1234!\"}" | head -c 300; echo
df -h / | tail -1
