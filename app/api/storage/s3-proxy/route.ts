import { NextRequest, NextResponse } from "next/server";
import { errorStatus } from "@/lib/security/http-errors";
import { lireObjetProxy, verifierSignatureProxy } from "@/lib/storage/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PROXY S3 SAME-ORIGIN (backend local SeaweedFS — constat 2026-12-11).
 *
 * Avec S3_ENDPOINT_OVERRIDE, les URLs présignées pointent la passerelle
 * locale (127.0.0.1:8333) — INJOIGNABLE depuis le navigateur de
 * l'utilisateur : images générées cassées (<img> en alt), téléchargements
 * morts. Cette route sert l'objet elle-même, après vérification d'une
 * signature HMAC émise côté serveur (createR2DownloadUrl) + expiration
 * courte — force équivalente à une URL présignée S3, mais joignable
 * partout où l'app l'est.
 */
export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get("key") ?? "";
  const exp = Number(request.nextUrl.searchParams.get("exp") ?? 0);
  const sig = request.nextUrl.searchParams.get("sig") ?? "";
  if (!key || !exp || !sig) {
    return NextResponse.json({ error: "Paramètres manquants" }, { status: 400 });
  }
  if (!verifierSignatureProxy(key, exp, sig)) {
    return NextResponse.json({ error: "Signature invalide" }, { status: 403 });
  }
  if (exp * 1000 < Date.now()) {
    return NextResponse.json({ error: "URL expirée" }, { status: 410 });
  }
  try {
    const objet = await lireObjetProxy(key);
    return new NextResponse(objet.body, {
      status: 200,
      headers: {
        ...(objet.contentType ? { "content-type": objet.contentType } : {}),
        ...(typeof objet.contentLength === "number" ? { "content-length": String(objet.contentLength) } : {}),
        "cache-control": "private, max-age=60",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Objet indisponible" },
      { status: errorStatus(error, 404) },
    );
  }
}
