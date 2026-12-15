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
echo "=== 2. RECHERCHE WEB (endpoint réel) ==="
grep -rn "web_search\|web-search\|recherche web" /opt/gen3ia/lib/tools/*.ts 2>/dev/null | grep -aE "id:|name:" | head -3
for EP in "/api/web/search" "/api/search" "/api/recherche" "/api/tools/web-search"; do
  CODE=$(curl -sS -m 15 -b "$JAR" -o /tmp/web.out -w "%{http_code}" -X POST "$APP$EP" -H "Content-Type: application/json" -d '{"query":"actualités intelligence artificielle décembre 2026"}' 2>/dev/null)
  echo "POST $EP → $CODE : $(head -c 150 /tmp/web.out 2>/dev/null)"
done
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
CODE=$(curl -sS -m 20 -b "$JAR" -o /tmp/v.out -w "%{http_code}" -X POST "$APP/api/vision/analyse" -H "Content-Type: application/json" -d '{"url":"https://gen3ia.online/icon-512.png","profondeur":false,"segments":true}' 2>/dev/null)
echo "POST /api/vision/analyse → $CODE : $(head -c 200 /tmp/v.out)"
echo "=== 9. LIVE (état) ==="
curl -sS -m 15 -b "$JAR" "$APP/api/live/sessions" 2>/dev/null | head -c 150; echo
echo "=== 10. MOTEUR PHOTOREAL :8100 ==="
curl -sS -m 10 http://127.0.0.1:8100/sante | head -c 200; echo
echo "=== version servie ==="
curl -sS -m 10 "$APP/version.json" 2>/dev/null | grep -aE "gitSha|buildDate" | head -2
