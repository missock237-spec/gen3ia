import { NextRequest, NextResponse } from "next/server";
import { timingSafeStringEqual } from "@/lib/security/timing-safe";
import {
  SEAWEEFS_BUCKET,
  SEAWEEFS_ENDPOINT,
  deleteObject,
  ensureBucket,
  getObject,
  listObjects,
  putObject,
} from "@/lib/storage/seaweedfs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/storage/seaweedfs-status
 *
 * Diagnostic bout-en-bout gen3 ↔ SeaweedFS exécuté depuis le runtime de
 * production. Garde unique : header x-seaweedfs-diag-secret == env
 * SEAWEEFS_DIAG_SECRET (comparaison à temps constant — même discipline
 * que /api/storage/r2-diagnostic).
 *
 * Cycle vérifié : ensureBucket → put → get (comparaison octet à octet) →
 * list → delete, dans le bucket diag « gen3db-diag ». Chaque écriture de
 * la base est physiquement conservée sur le disque du VPS
 * (/opt/seaweedfs/data/volumes — cf. infra/seaweedfs/docker-compose.yml).
 */
export async function GET(request: NextRequest) {
  const expected = process.env.SEAWEEFS_DIAG_SECRET;
  if (
    !expected ||
    !timingSafeStringEqual(request.headers.get("x-seaweedfs-diag-secret") ?? "", expected)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const t0 = Date.now();
  const key = `diag/${t0}.bin`;
  const payload = Buffer.from(`gen3-seaweedfs-roundtrip-${t0}`, "utf8");
  try {
    await ensureBucket();
    await putObject({ key, body: payload, contentType: "application/octet-stream" });
    const lu = await getObject(key, 1 << 20);
    const listing = await listObjects("diag/", 10);
    await deleteObject(key);

    const correspondance = Buffer.compare(lu, payload) === 0;
    return NextResponse.json({
      ok: correspondance,
      endpoint: SEAWEEFS_ENDPOINT,
      bucket: SEAWEEFS_BUCKET,
      epreuve: {
        octets: payload.byteLength,
        correspondance,
        listageAvantSuppression: listing.length,
        dureeMs: Date.now() - t0,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        erreur: String((err as Error).message ?? err),
        dureeMs: Date.now() - t0,
      },
      { status: 502 },
    );
  }
}
