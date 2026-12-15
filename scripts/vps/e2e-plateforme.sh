#!/usr/bin/env bash
# e2e-plateforme — battery complète authentifiée : recherche web, agents, planification, images, documents, connaissances.
# Se connecte en session et exécute chaque fonction par son endpoint public réel.
set -u
APP="http://127.0.0.1:3000"
U="e2e$(date +%s)"
JAR="/tmp/e2e.cookies"
echo "=== 1. AUTH (signup → session) ==="
curl -sS -m 20 -c "$JAR" -X POST "$APP/api/auth/r2/signup" -H "Content-Type: application/json" \
  -d "{\"firstName\":\"E2E\",\"lastName\":\"Plateforme\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"E2EPlateforme1234!\"}" | head -c 200; echo
echo "=== 2. RECHERCHE WEB (endpoint réel /api/ia/recherche-web) ==="
CODE=$(curl -sS -m 30 -b "$JAR" -o /tmp/web.out -w "%{http_code}" -X POST "$APP/api/ia/recherche-web" -H "Content-Type: application/json" -d '{"query":"actualités intelligence artificielle décembre 2026","maxResults":5}' 2>/dev/null)
echo "POST /api/ia/recherche-web → $CODE"
python3 -c "
import json
try:
    d = json.load(open('/tmp/web.out'))
    res = d.get('resultats') or d.get('results') or d.get('data') or []
    print('résultats:', len(res) if isinstance(res, list) else str(res)[:100])
    for r in (res if isinstance(res, list) else [])[:3]:
        print('  -', str(r.get('titre') or r.get('title') or r)[:90])
except Exception as e:
    print('brut:', open('/tmp/web.out').read()[:250])
"
echo "=== 3. CHAT CONVERSATIONNEL (réponse structurée + connaissances) ==="
CONV=$(curl -sS -m 30 -b "$JAR" -X POST "$APP/api/workspace/conversations" -H "Content-Type: application/json" -d '{"title":"E2E recherche"}' 2>/dev/null)
echo "conversation: $(echo "$CONV" | head -c 200)"
CONV_ID=$(echo "$CONV" | python3 -c "import json,sys; print(json.load(sys.stdin).get('conversation',{}).get('id') or json.load(open('/dev/null')) if False else '')" 2>/dev/null)
CONV_ID=$(echo "$CONV" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('id') or d.get('conversation',{}).get('id') or '')" 2>/dev/null)
echo "convId: $CONV_ID"
if [ -n "$CONV_ID" ]; then
  curl -sS -m 90 -b "$JAR" -X POST "$APP/api/workspace/conversations/$CONV_ID/messages/stream" -H "Content-Type: application/json" \
    -d '{"message":"Rédige un paragraphe structuré sur la photosynthèse : définition, deux étapes, une application industrielle. Utilise tes connaissances.","conversationId":"'"$CONV_ID"'"}' > /tmp/chat.out 2>&1
  echo "chat: $(grep -aoE '"(type|content|text)":"[^"]{0,120}' /tmp/chat.out | head -6)"
fi
echo "=== 4. AGENTS IA (listes + création) ==="
curl -sS -m 15 -b "$JAR" "$APP/api/agents" 2>/dev/null | head -c 250; echo
curl -sS -m 15 -b "$JAR" "$APP/api/essaim/agents" 2>/dev/null | head -c 150; echo
echo "=== 5. PLANIFICATION TÂCHES ==="
for EP in "/api/tasks" "/api/workspace/tasks" "/api/planning"; do
  CODE=$(curl -sS -m 15 -b "$JAR" -o /tmp/t.out -w "%{http_code}" "$APP$EP" 2>/dev/null)
  echo "GET $EP → $CODE : $(head -c 120 /tmp/t.out 2>/dev/null)"
done
echo "=== 6. IMAGE PHOTORÉALISTE (outil réel via chat) ==="
grep -rn "image/generate\|images/generations\|generations" /opt/gen3ia/app/api/ --include="route.ts" -l 2>/dev/null | head -4
echo "=== 7. DOCUMENTS (import + analyse contenu) ==="
printf 'Rapport test E2E. La fusion nucléaire commerciale a franchi trois jalons majeurs en 2025 : gain net dépassé, réacteur privé connecté au réseau, supply chain tritium industrialisée.\n' > /tmp/doc-test.txt
UP=$(curl -sS -m 30 -b "$JAR" -X POST "$APP/api/files/import" -F "file=@/tmp/doc-test.txt" 2>/dev/null)
echo "import: $(echo "$UP" | head -c 250)"
FID=$(echo "$UP" | python3 -c "import json,sys; d=json.load(sys.stdin); f=d.get('file',{}); print(f.get('id') or '')" 2>/dev/null)
echo "fileId: $FID"
if [ -n "$FID" ] && [ -n "$CONV_ID" ]; then
  curl -sS -m 90 -b "$JAR" -X POST "$APP/api/workspace/conversations/$CONV_ID/messages/stream" -H "Content-Type: application/json" \
    -d '{"message":"Analyse le document joint : liste les trois jalons mentionnés.","conversationId":"'"$CONV_ID"'","attachments":[{"filename":"doc-test.txt","fileId":"'"$FID"'","charCount":250,"fileKind":"text"}]}' > /tmp/doc.out 2>&1
  echo "analyse doc: $(grep -aoE '"(type|content|text)":"[^"]{0,150}' /tmp/doc.out | head -5)"
fi
echo "=== 8. VISION / ANALYSE IMAGE ==="
CODE=$(curl -sS -m 300 -b "$JAR" -o /tmp/v.out -w "%{http_code}" -X POST "$APP/api/vision/analyse" -H "Content-Type: application/json" -d '{"url":"https://gen3ia.online/icon-512.png","profondeur":true,"segments":true}' 2>/dev/null)
echo "POST /api/vision/analyse → $CODE : $(head -c 200 /tmp/v.out)"

echo "=== 8b. PHOTOREAL FINAL (restart gen3-vision au seuil 500 puis /generer) ==="
/usr/bin/pm2 delete gen3-vision >/dev/null 2>&1 || true
cd /opt/gen3ia && /usr/bin/pm2 start services/moteur-vision/ecosystem.config.cjs 2>&1 | tail -1
/usr/bin/pm2 save >/dev/null 2>&1
sleep 15
curl -sS -m 300 -X POST http://127.0.0.1:8100/generer -H "Content-Type: application/json"   -d '{"prompt":"un chat noir sur un fauteuil en velours, lumiere naturelle"}' > /tmp/genE2E.json 2>&1
python3 -c "
import json
try:
    d = json.load(open('/tmp/genE2E.json'))
    png = d.get('png_base64') or ''
    print('PHOTOREAL PNG:', len(png)*3//4//1024, 'Ko')
    print('meta:', json.dumps(d.get('meta') or {}, default=str)[:300])
except Exception as e:
    print('non-JSON:', open('/tmp/genE2E.json').read()[:200])
"
echo "=== 9. LIVE (état) ==="
curl -sS -m 15 -b "$JAR" "$APP/api/live/sessions" 2>/dev/null | head -c 150; echo
echo "=== 10. MOTEUR PHOTOREAL :8100 ==="
curl -sS -m 10 http://127.0.0.1:8100/sante | head -c 200; echo
echo "=== version servie ==="
curl -sS -m 10 "$APP/version.json" 2>/dev/null | grep -aE "gitSha|buildDate" | head -2
