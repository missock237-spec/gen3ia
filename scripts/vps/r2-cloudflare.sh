#!/usr/bin/env bash
# r2-cloudflare — vérifie/recrée gen3db sur CLOUDFLARE R2 avec les creds de l'app.
set -u
cd /opt/gen3ia || exit 1

set -a; source .env.production 2>/dev/null; set +a
echo "endpoint: https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com (bucket app: $R2_BUCKET)"

cat > /opt/gen3ia/scripts/r2-check.mjs <<'EOF'
import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  HeadBucketCommand as HB,
} from "@aws-sdk/client-s3";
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

async function existe(bucket) {
  try { await client.send(new HeadBucketCommand({ Bucket: bucket })); return true; }
  catch (e) { console.log(`HEAD ${bucket} → ${e.name ?? e.Code ?? "?"}`); return false; }
}

for (const b of ["gen3db", env.R2_BUCKET, "gen3ia-media", "gen3ia-documents"]) {
  if (await existe(b)) console.log(`${b} → EXISTE`);
}
if (!(await existe("gen3db"))) {
  try {
    await client.send(new CreateBucketCommand({ Bucket: "gen3db" }));
    console.log("gen3db → CRÉÉ avec succès sur Cloudflare R2");
  } catch (e) {
    console.log(`CreateBucket gen3db → ÉCHEC: ${e.name} ${e.message?.slice(0, 120)}`);
  }
}
EOF
cd /opt/gen3ia && node scripts/r2-check.mjs
echo "=== re-test signup ==="
U="diagcf$(date +%s)"
curl -sS -m 30 -X POST http://127.0.0.1:3000/api/auth/r2/signup -H "Content-Type: application/json" \
  -d "{\"firstName\":\"Cf\",\"lastName\":\"Test\",\"username\":\"$U\",\"email\":\"$U@gen3ia.online\",\"password\":\"TestDiag1234!\"}" | head -c 300; echo
