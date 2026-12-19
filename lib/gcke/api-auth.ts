import { createHmac, timingSafeEqual } from "node:crypto";

import { requireAdminAccess } from "@/lib/access/platform";

/**
 * AUTH API COGNITIVE (Partie 7).
 *
 * Deux niveaux :
 *  1. `exigerAdmin` — console d'administration : session Gen3ia admin
 *     existante (requireAdminAccess — conventions du dépôt).
 *  2. `exigerService` — auth service-à-service entre le backend Next.js
 *     (ou un worker pm2) et l'API cognitive : HMAC-SHA256 du corps
 *     (timestamp + signature) avec GCKE_SERVICE_SECRET partagé — jamais
 *     de secret dans le code ni dans Git ; environ 50 lignes, révocable
 *     par rotation de la variable d'environnement.
 */

export function erreurCognitive(status: number, code: string, message: string): Response {
  return Response.json({ erreur: { code, message } }, { status });
}

export async function exigerAdmin(request: Request): Promise<Response | null> {
  try {
    await requireAdminAccess(request);
    return null;
  } catch {
    return erreurCognitive(403, "acces_refuse", "administrateur Gen3ia requis");
  }
}

const FENETRE_MS = 5 * 60 * 1000;

export async function exigerService(request: Request): Promise<Response | null> {
  const secret = process.env.GCKE_SERVICE_SECRET;
  if (!secret || secret.length < 16) {
    return erreurCognitive(503, "service_non_configure", "GCKE_SERVICE_SECRET non configuré côté serveur");
  }
  const timestamp = request.headers.get("x-gcke-timestamp");
  const signature = request.headers.get("x-gcke-signature");
  if (!timestamp || !signature) return erreurCognitive(401, "signature_absente", "en-têtes x-gcke-* requis");

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > FENETRE_MS) {
    return erreurCognitive(401, "timestamp_invalide", "horodatage hors fenêtre anti-rejeu");
  }

  let corps = "";
  if (request.method !== "GET" && request.method !== "HEAD") {
    corps = await request.text();
  }
  const attendu = createHmac("sha256", secret).update(`${timestamp}|${corps}`).digest("hex");
  const fourni = Buffer.from(signature, "utf8");
  const voulu = Buffer.from(attendu, "utf8");
  if (fourni.length !== voulu.length || !timingSafeEqual(fourni, voulu)) {
    return erreurCognitive(401, "signature_invalide", "signature HMAC invalide");
  }
  return null;
}

/** Re-signe une charge utile côté appelant interne (scripts/worker pm2). */
export function signerCharge(secret: string, corps: string): { timestamp: string; signature: string } {
  const timestamp = String(Date.now());
  const signature = createHmac("sha256", secret).update(`${timestamp}|${corps}`).digest("hex");
  return { timestamp, signature };
}
