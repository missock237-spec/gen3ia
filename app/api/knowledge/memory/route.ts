import { getGckeService } from "@/lib/gcke/service";
import { erreurCognitive, exigerAdmin } from "@/lib/gcke/api-auth";
import { lireMémoires, mémoriser } from "@/lib/gcke/memory-private";

/**
 * API ADMIN — Mémoire privée (Memory Explorer de la console cognitive).
 * GET  ?userId=u1  → mémoires de l'utilisateur (STRICTEMENT admin).
 * POST { userId, type, contenu, meta? } → enregistre (outillage/tests admin).
 * L'utilisateur final n'accède à SA mémoire QUE via son propre compte
 * (isolation vérifiée par peutLireMemoirePrivee côté lib).
 */
export async function GET(request: Request) {
  const refus = await exigerAdmin(request);
  if (refus) return refus;
  try {
    const userId = new URL(request.url).searchParams.get("userId") ?? "";
    if (!userId) return erreurCognitive(400, "user_requis", "paramètre userId requis");
    const mémoires = await lireMémoires(getGckeService().store, "admin-console", userId).catch(() => null);
    if (mémoires === null) return erreurCognitive(403, "acces_refuse", "isolation utilisateur : lecture refusée");
    return Response.json({ userId, mémoires: mémoires.map(({ embedding, ...reste }) => ({ ...reste, dimensions: embedding?.length ?? 0 })), nb: mémoires.length });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}

export async function POST(request: Request) {
  const refus = await exigerAdmin(request);
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { userId?: unknown; type?: unknown; contenu?: unknown; meta?: unknown };
    if (typeof corps.userId !== "string" || typeof corps.contenu !== "string" || corps.contenu.length < 3) {
      return erreurCognitive(400, "charge_invalide", "userId + contenu requis");
    }
    const typesValides = ["semantique", "episodique", "procedurale", "relationnelle", "temporelle"] as const;
    const type = typesValides.find((t) => t === corps.type) ?? "semantique";
    const mémoire = await mémoriser(getGckeService().store, corps.userId, type, corps.contenu, (corps.meta ?? {}) as Record<string, unknown>);
    return Response.json({ ok: true, id: mémoire.id, type: mémoire.type });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
