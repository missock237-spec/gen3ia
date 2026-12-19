import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";
import { getGckeService } from "@/lib/gcke/service";

/**
 * GET /api/knowledge/concepts/{id} — fiche d'un concept : canonique, alias,
 * domaines, nombre de liens, relations sortantes/entrantes résumées.
 */
export async function GET(request: Request, contexte: { params: Promise<{ id: string }> }) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request));
  if (refus) return refus;
  try {
    const { id } = await contexte.params;
    const store = getGckeService().store;
    const concept = await store.concept(id);
    if (!concept) return erreurCognitive(404, "introuvable", "concept inconnu");
    const relations = await store.relationsDe(id);
    const entrantes = await store.rechercher<import("@/lib/gcke/types").Relation>("relations", "objetId", id, 50);
    const enrichir = async (rid: string) => (await store.concept(rid))?.canonique ?? rid;
    return Response.json({
      concept,
      sortantes: await Promise.all(relations.slice(0, 50).map(async (r) => ({ type: r.type, vers: await enrichir(r.objetId), poids: r.poids, affirmations: r.affirmationIds }))),
      entrantes: await Promise.all(entrantes.slice(0, 50).map(async (r) => ({ type: r.type, depuis: await enrichir(r.sujetId), poids: r.poids }))),
    });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
