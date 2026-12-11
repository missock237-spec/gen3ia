import { NextRequest, NextResponse } from "next/server";
import { protectRoute } from "@/lib/security/route-guard";
import { errorStatus } from "@/lib/security/http-errors";
import { deposerPartieViaSession } from "@/lib/storage/permanent-user-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * DÉPÔT DE PARTIE MULTIPART via l'app (backend local SeaweedFS).
 *
 * Avec S3_ENDPOINT_OVERRIDE, le PUT direct navigateur -> passerelle est
 * impossible (127.0.0.1, « Failed to fetch » — constat 2026-12-11). La
 * partie transite donc par cette route : authentification par session
 * cookie (protectRoute), vérification de PROPRIÉTÉ de la session multipart
 * (l'utilisateur ne peut alimenter que ses propres uploads), puis dépôt
 * réel via le client S3. L'ETag renvoyé en en-tête remplace celui du PUT
 * S3 direct (le client d'upload le collecte tel quel pour le commit).
 */
export async function PUT(request: NextRequest) {
  const guard = await protectRoute(request, { key: "storage-part", rateLimit: { limit: 600, windowMs: 5 * 60 * 1000 } });
  if (!guard.ok) return guard.response;
  const uploadId = request.nextUrl.searchParams.get("uploadId") ?? "";
  const partNumber = Number(request.nextUrl.searchParams.get("partNumber") ?? 0);
  if (!uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
    return NextResponse.json({ error: "Paramètres de partie invalides" }, { status: 400 });
  }
  try {
    const etag = await deposerPartieViaSession({
      userId: guard.context.userId,
      uploadId,
      partNumber,
      body: Buffer.from(await request.arrayBuffer()),
    });
    return new NextResponse(null, {
      status: 200,
      headers: {
        etag,
        "x-etag": etag,
        "access-control-expose-headers": "etag",
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Partie refusée" },
      { status: errorStatus(error, 400) },
    );
  }
}
