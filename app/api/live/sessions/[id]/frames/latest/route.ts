import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyFirebaseAuth } from "@/lib/firebase/auth-server";
import { getLiveSession } from "@/lib/live/repository";

type Params = { params: Promise<{ id: string }> };

/**
 * RELAIS DE FRAMES POUR LE « VOIR EN DIRECT » — pont HTTP interne entre le
 * gateway WebSocket (pm2 :8787) et le navigateur du propriétaire.
 *
 * POST  : le gateway pousse la DERNIÈRE frame reçue du client (desktop ou
 *         android) — authentifiée par le jeton interne partagé
 *         GEN3IA_LIVE_RELAY_TOKEN (jamais exposé publiquement).
 * GET   : le propriétaire (Firebase) relève la dernière frame (~1 image/s,
 *         même cadence que le flux du client) pour le composant
 *         LiveVisionDirecte.
 *
 * Stockage : Map process-local, UNE frame par session, TTL 30 s — aucune
 * donnée d'écran n'est persistée (privacy : le flux est éphémère).
 */

interface FrameEphemere {
  jpegBase64: string;
  width: number;
  height: number;
  timestamp: number;
  deviceId: string;
  recuAt: number;
}

const TTL_MS = 30_000;
const dernieresFrames = new Map<string, FrameEphemere>();

// Nettoyage périodique (fuite bornée : au pire une entrée par session).
if (typeof setInterval === "function") {
  const nettoyeur = setInterval(() => {
    const maintenant = Date.now();
    for (const [id, frame] of dernieresFrames) {
      if (maintenant - frame.recuAt > TTL_MS) dernieresFrames.delete(id);
    }
  }, 30_000);
  // Ne retient pas le process Next en vie inutilement.
  (nettoyeur as unknown as { unref?: () => void }).unref?.();
}

const PushSchema = z.object({
  sessionId: z.string().min(1).max(128),
  jpegBase64: z.string().min(1).max(2_000_000),
  width: z.number().int().min(1).max(8192),
  height: z.number().int().min(1).max(8192),
  timestamp: z.number().int().positive(),
  deviceId: z.string().min(1).max(256),
});

export async function POST(request: Request, { params }: Params) {
  const jeton = process.env.GEN3IA_LIVE_RELAY_TOKEN;
  if (!jeton || request.headers.get("x-live-relay-token") !== jeton) {
    return NextResponse.json({ error: "Relais Live non autorisé." }, { status: 401 });
  }
  const { id } = await params;
  const corps = PushSchema.safeParse(await request.json().catch(() => null));
  if (!corps.success || corps.data.sessionId !== id) {
    return NextResponse.json({ error: "Frame Live invalide." }, { status: 400 });
  }
  dernieresFrames.set(id, { ...corps.data, recuAt: Date.now() });
  return new NextResponse(null, { status: 204 });
}

export async function GET(request: Request, { params }: Params) {
  try {
    const token = await verifyFirebaseAuth(request);
    const { id } = await params;
    const session = await getLiveSession(id);
    if (!session) return NextResponse.json({ error: "Session Live introuvable." }, { status: 404 });
    if (session.ownerId !== token.uid) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
    const frame = dernieresFrames.get(id);
    if (!frame || Date.now() - frame.recuAt > TTL_MS) {
      return NextResponse.json({ frame: null });
    }
    return NextResponse.json({
      frame: { jpegBase64: frame.jpegBase64, width: frame.width, height: frame.height, timestamp: frame.timestamp, deviceId: frame.deviceId },
      deviceKind: session.clientDeviceKind ?? session.deviceKind ?? "desktop",
      status: session.status,
      pendingAction: session.pendingAction ?? null,
      inFlightAction: session.inFlightAction ?? null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Frame Live indisponible";
    const status = /unauthorized|token/i.test(message) ? 401 : /not found/i.test(message) ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
