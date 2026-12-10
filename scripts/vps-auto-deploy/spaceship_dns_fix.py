#!/usr/bin/env python3
"""Correction DNS gen3ia.online via l'API Spaceship (one-shot 2026-12-10).
Lit SPACESHIP_API_KEY / SPACESHIP_API_SECRET depuis l'environnement,
remplace les A @/www → OLD_IP par NEW_IP. Idempotent, verbeux."""
import json, os, sys, urllib.request, urllib.error

KEY = os.environ['SPACESHIP_API_KEY']
SECRET = os.environ['SPACESHIP_API_SECRET']
DOMAIN = os.environ.get('DNS_DOMAIN', 'gen3ia.online')
NEW_IP = os.environ.get('NEW_IP', '104.207.90.81')
OLD_IP = os.environ.get('OLD_IP', '209.74.86.62')
NAMES = ['@', 'www']

BASES = ['https://spaceship.dev/api/v1', 'https://api.spaceship.dev/v1']
HEADERS = {
    'X-Api-Key': KEY,
    'X-Api-Secret': SECRET,
    'Content-Type': 'application/json',
    'User-Agent': 'gen3ia-repair/1.0',
}

def call(method, url, payload=None):
    req = urllib.request.Request(url, headers=HEADERS,
                                 data=json.dumps(payload).encode() if payload is not None else None,
                                 method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read().decode()
            return r.status, body
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
    except urllib.error.URLError as e:
        return 0, f'injoignable : {e}'

# 1. trouver la base qui répond
base, records = None, None
for b in BASES:
    code, body = call('GET', f'{b}/dns/records/{DOMAIN}?take=100&skip=0')
    print(f'GET {b}/dns/records/{DOMAIN} → {code}')
    if code == 200:
        base, records = b, body
        break
    print('  corps :', body[:300])
if not base:
    print('::warning::API Spaceship injoignable sur les deux bases')
    sys.exit(0)

data = json.loads(records)
items = data.get('items') if isinstance(data, dict) else data
print(f'zone actuelle ({len(items)} enregistrements) :')
for r in items:
    print('  ', r.get('type'), r.get('name'), '→', r.get('address'), 'ttl', r.get('ttl'))

# 2. nettoyer le parking obsolète : tout A pointant une ancienne IP (parking
#    66.29.148.39 ou l'erronée 209.74.86.62) et le CNAME www en conflit
OLD_IPS = {'66.29.148.39', '209.74.86.62'}
stale = []
for r in items:
    t, n, a = r.get('type'), r.get('name'), r.get('address')
    if t == 'A' and a in OLD_IPS:
        stale.append({'type': 'A', 'name': n, 'address': a})
if stale:
    code, body = call('DELETE', f'{base}/dns/records/{DOMAIN}', stale)
    print(f'DELETE {len(stale)} A obsolètes → {code}', body[:200])
else:
    print('aucun A obsolète à supprimer')

# 2b. CNAME www (conflit avec le A www) — suppression par type+nom
cn = [r for r in items if r.get('type') == 'CNAME' and r.get('name') == 'www']
if cn:
    print('CNAME www brut :', json.dumps(cn[0])[:300])
    code, body = call('DELETE', f'{base}/dns/records/{DOMAIN}',
                      [{'type': 'CNAME', 'name': 'www', 'cname': cn[0].get('cname', '')}])
    print(f'DELETE CNAME www → {code}', body[:200])

# 3. poser/actualiser les A (@/www → NEW_IP), seulement si absent
have = {(r.get('type'), r.get('name'), r.get('address')) for r in items}
missing = [n for n in NAMES if ('A', n, NEW_IP) not in have]
if missing:
    new_items = [{'type': 'A', 'name': n, 'address': NEW_IP, 'ttl': 300} for n in missing]
    code, body = call('PUT', f'{base}/dns/records/{DOMAIN}', {'force': True, 'items': new_items})
    print(f'PUT {len(new_items)} A {missing} → {code}', body[:300])
else:
    print('A @/www déjà corrects')

# 4. confirmer
code, body = call('GET', f'{base}/dns/records/{DOMAIN}?take=100&skip=0')
if code == 200:
    items = json.loads(body)
    items = items.get('items') if isinstance(items, dict) else items
    print('zone après correction :')
    for r in items:
        print('  ', r.get('type'), r.get('name'), '→', r.get('address'), 'ttl', r.get('ttl'))
