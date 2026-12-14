#!/usr/bin/env bash
# purge-profonde — espace ciblé : .next/cache, git, identification du gouffre récent.
set -u
echo "=== disque AVANT ==="
df -h / | tail -1

echo "=== qui a mangé les 3,5G des 2 dernières heures (fichiers > 20 Mo) ==="
find / -xdev -type f -size +20M -mmin -120 2>/dev/null | grep -avE "^/proc|^/sys|^/dev" | xargs -r ls -lhS 2>/dev/null | head -20

echo "=== .next détail ==="
du -h --max-depth=1 /opt/gen3ia/.next 2>/dev/null | sort -rh | head -8
echo "=== purge .next/cache (cache de build — reconstruit au prochain CD) ==="
rm -rf /opt/gen3ia/.next/cache 2>/dev/null && echo ".next/cache purgé"
du -sh /opt/gen3ia/.next 2>/dev/null

echo "=== git gc sur le déploiement ==="
cd /opt/gen3ia && git gc --aggressive --prune=now 2>/dev/null | tail -1; du -sh /opt/gen3ia/.git 2>/dev/null

echo "=== venv-vision : pip cache ==="
rm -rf /opt/gen3ia/venv-vision/.cache /root/.cache/pip 2>/dev/null && echo "pip caches purgés"

echo "=== datasets/training : combien réellement utilisés ? (on NE supprime PAS, on liste) ==="
du -sh /opt/gen3ia/datasets /opt/gen3ia/training 2>/dev/null

echo "=== containerd : contenu (sans toucher) ==="
du -h --max-depth=1 /var/lib/containerd 2>/dev/null | sort -rh | head -5

echo "=== journald ==="
journalctl --disk-usage 2>/dev/null | tail -1
journalctl --vacuum-size=100M 2>/dev/null | tail -1

echo "=== disque APRÈS ==="
df -h / | tail -1
echo "=== vérif app ==="
curl -sS -o /dev/null -m 10 -w "GET / → %{http_code}\n" http://127.0.0.1:3000/
