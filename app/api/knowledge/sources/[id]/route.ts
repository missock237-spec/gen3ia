import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";
import { getGckeService } from "@/lib/gcke/service";
import type { DocumentConnaissance, Source } from "@/lib/gcke/types";

/**
 * GET /api/knowledge/sources/{id} — fiche d'une source : état, fiabilité,
 * licence, suspension + documents acquis (résumés). POST suspend/reprend.
 */
export async function GET(request: Request, contexte: { params: Promise<{ id: string }> }) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request));
  if (refus) return refus;
  try {
    const { id } = await contexte.params;
    const store = getGckeService().store;
    const source = await store.source(id);
    if (!source) return erreurCognitive(404, "introuvable", "source inconnue");
    const docs = await store.rechercher<DocumentConnaissance>("documents", "sourceId", id, 50);
    return Response.json({
      source,
      documents: docs.map((d) => ({ id: d.id, url: d.url, titre: d.titre, empreinte: d.empreinte.slice(0, 12), acquisLe: d.acquisLe, domaines: d.domaines })),
      nbDocuments: docs.length,
    });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}

export async function POST(request: Request, contexte: { params: Promise<{ id: string }> }) {
  const refus = await exigerAdmin(request);
  if (refus) return refus;
  try {
    const { id } = await contexte.params;
    const corps = (await request.json()) as { suspendre?: unknown };
    const store = getGckeService().store;
    const source = await store.source(id);
    if (!source) return erreurCognitive(404, "introuvable", "source inconnue");
    const maj: Source = { ...source, suspendue: corps.suspendre === true, updatedAt: new Date().toISOString() };
    await store.enregistrerSource(maj);
    return Response.json({ source: maj });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
