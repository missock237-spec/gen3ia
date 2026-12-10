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

# 2. nettoyer le parking obsolète : tout A pointant OLD_IP (@/ftp/webdisk…)
#    et le CNAME www en conflit avec le A www
stale = []
for r in items:
    t, n, a = r.get('type'), r.get('name'), r.get('address')
    if t == 'A' and a == OLD_IP:
        stale.append({'type': 'A', 'name': n, 'address': a})
    elif t == 'CNAME' and n == 'www':
        val = r.get('alias') or a or ''
        if val:
            stale.append({'type': 'CNAME', 'name': n, 'address': val})
if stale:
    code, body = call('DELETE', f'{base}/dns/records/{DOMAIN}', stale)
    print(f'DELETE {len(stale)} enregistrements obsolètes → {code}', body[:200])
else:
    print('aucun enregistrement obsolète à supprimer')

# 3. poser les nouveaux A (@/www → NEW_IP)
new_items = [{'type': 'A', 'name': n, 'address': NEW_IP, 'ttl': 300} for n in NAMES]
code, body = call('PUT', f'{base}/dns/records/{DOMAIN}', {'force': True, 'items': new_items})
print(f'PUT {len(new_items)} A → {code}', body[:300])

# 4. confirmer
code, body = call('GET', f'{base}/dns/records/{DOMAIN}?take=100&skip=0')
if code == 200:
    items = json.loads(body)
    items = items.get('items') if isinstance(items, dict) else items
    print('zone après correction :')
    for r in items:
        print('  ', r.get('type'), r.get('name'), '→', r.get('address'), 'ttl', r.get('ttl'))
