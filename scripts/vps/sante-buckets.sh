#!/usr/bin/env bash
# sante-buckets — vérifie les buckets des comptes LOCAL (SeaweedFS) et DISTANT (Cloudflare R2).
set -u
echo "=== local SeaweedFS gen3db ==="
CODE=$(curl -sS -m 10 -o /dev/null -w "%{http_code}" -I http://127.0.0.1:8333/gen3db 2>/dev/null || echo "000")
echo "HEAD local → $CODE"
if [ "$CODE" != "200" ]; then
  echo "::warning::gen3db local absent — recréation"
  C=$(docker ps --format "{{.Names}}" | grep -aiE "weed|seaweed|master|filer|volume|s3" | head -1)
  timeout 25 docker exec "$C" sh -c 'echo "s3.bucket.create -name gen3db" | weed shell -master=master:9333 2>/dev/null; echo "s3.bucket.create -name gen3db" | weed shell -master=localhost:9333 2>/dev/null' | head -4 || true
  sleep 2
  NOW=$(curl -sS -m 10 -o /dev/null -w "%{http_code}" -I http://127.0.0.1:8333/gen3db 2>/dev/null || echo "000")
  echo "après recréation → $NOW"
  [ "$NOW" != "200" ] && { echo "::error::gen3db local toujours absent"; exit 1; }
  /usr/bin/pm2 restart gen3ia >/dev/null 2>&1 || true
fi

echo "=== distant Cloudflare R2 gen3db ==="
cd /opt/gen3ia || exit 1
cat > scripts/r2-health.mjs <<'EOF'
import { S3Client, HeadBucketCommand, CreateBucketCommand } from "@aws-sdk/client-s3";
import { readFileSync } from "node:fs";
const env = {};
for (const ligne of readFileSync("/opt/gen3ia/.env.production", "utf8").split(/\r?\n/)) {
  const m = ligne.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}
const client = new S3Client({
  region: "auto",
  endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
});
try {
  await client.send(new HeadBucketCommand({ Bucket: "gen3db" }));
  console.log("cloudflare gen3db → OK");
} catch {
  try {
    await client.send(new CreateBucketCommand({ Bucket: "gen3db" }));
    console.log("cloudflare gen3db → RECRÉÉ");
  } catch (e) {
    console.error(`::error::cloudflare gen3db absent et création impossible: ${e.name}`);
    process.exit(1);
  }
}
EOF
node scripts/r2-health.mjs || exit 1
echo "=== gen3-vision (photoreal :8100) ==="
if ! curl -sS -m 6 -o /dev/null http://127.0.0.1:8100/sante 2>/dev/null; then
  echo "::warning::gen3-vision down — démarrage automatique"
  cd /opt/gen3ia && /usr/bin/pm2 start services/moteur-vision/ecosystem.config.cjs 2>&1 | tail -1
  sleep 10
  /usr/bin/pm2 save >/dev/null 2>&1 || true
  curl -sS -m 10 http://127.0.0.1:8100/sante | head -c 120; echo
else
  echo "gen3-vision OK"
fi

echo "tous les buckets comptes OK"
