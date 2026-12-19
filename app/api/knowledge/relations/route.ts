import { assurerConcept, cheminEntre, voisinage } from "@/lib/gcke/graph";
import { idConcept } from "@/lib/gcke/ids";
import { getGckeService } from "@/lib/gcke/service";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";

/**
 * POST /api/knowledge/relations — exploration du graphe universel.
 * Corps :
 *   { sujet }                                   → conceptId du sujet
 *   { sujet, mode: "voisinage" }                → relations directes (défaut)
 *   { sujet, cible, mode: "chemin" }            → chemin multi-étapes (BFS borné)
 *   { sujet, cible, mode: "connecter" }         → crée les concepts et retourne les ids (admin)
 */
export async function POST(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { sujet?: unknown; cible?: unknown; mode?: unknown };
    if (typeof corps.sujet !== "string" || corps.sujet.length < 2) {
      return erreurCognitive(400, "sujet_invalide", "sujet requis (≥2 caractères)");
    }
    const service = getGckeService();
    const store = service.store;
    const sujetId = idConcept(corps.sujet);
    const mode = typeof corps.mode === "string" ? corps.mode : "voisinage";

    if (mode === "chemin") {
      if (typeof corps.cible !== "string") return erreurCognitive(400, "cible_requise", "mode chemin : cible requise");
      const cibleId = idConcept(corps.cible);
      const chemin = await cheminEntre(store, sujetId, cibleId, 3, 150);
      return Response.json({ mode: "chemin", sujetId, cibleId, chemin, trouvé: chemin.length > 0 });
    }

    if (mode === "connecter") {
      const cibleId = idConcept(String(corps.cible ?? ""));
      const s = await assurerConcept(store, corps.sujet);
      const o = await assurerConcept(store, String(corps.cible ?? ""));
      void cibleId;
      return Response.json({ mode: "connecter", sujetId: s.id, objetId: o.id });
    }

    const voisins = await voisinage(store, sujetId);
    const enrichis = await Promise.all(
      voisins.slice(0, 50).map(async (v) => {
        const c = await store.concept(v.conceptId);
        return { ...v, canonique: c?.canonique ?? v.conceptId };
      }),
    );
    return Response.json({ mode: "voisinage", sujetId, voisins: enrichis, nb: enrichis.length });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
