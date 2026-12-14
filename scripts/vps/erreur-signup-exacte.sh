#!/usr/bin/env bash
# erreur-signup-exacte — exécuté SUR LE VPS via ssh 'bash -s'.
set -u
U="diagq$(date +%s)"
echo "=== signup $U ==="
curl -sS -m 25 -X POST http://127.0.0.1:3000/api/auth/r2/signup -H "Content-Type: application/json" -d "{\"firstName\":\"Q\",\"lastName\":\"U\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"TestDiag1234!\"}" | head -c 200; echo
sleep 2
echo "=== erreur exacte (dernière ligne account_creation_failed) ==="
/usr/bin/pm2 logs gen3ia --out --lines 50 --nostream 2>/dev/null | grep -a "account_creation_failed" | tail -1 | python3 -c "
import sys, json
ligne = sys.stdin.read().strip()
debut = ligne.find('{')
try:
    obj = json.loads(ligne[debut:])
    err = obj.get('err', {})
    print('type:', err.get('type') or err.get('name'))
    print('message:', (err.get('message') or '')[:200])
    print('code:', err.get('Code') or err.get('code'))
    print('bucket:', err.get('BucketName'))
except Exception as e:
    print('parse:', e)
    print(ligne[:600])
"
echo "=== HEAD gen3db + list ==="
curl -sS -m 10 -o /dev/null -w "HEAD gen3db → %{http_code}\n" -I http://127.0.0.1:8333/gen3db
curl -sS -m 10 "http://127.0.0.1:8333/gen3db?list-type=2&max-keys=1" | head -c 300; echo
