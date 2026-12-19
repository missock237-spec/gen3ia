import { getGckeService } from "@/lib/gcke/service";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";

/**
 * POST /api/knowledge/verify — relance la vérification multi-sources d'une
 * affirmation (recensement d'hosts indépendants, conflits, fraîcheur,
 * statut, consolidation graphe). Accès : admin ou service.
 * Corps : { affirmationId } | { sujet } → vérifie toutes les affirmations du sujet.
 */
export async function POST(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { affirmationId?: unknown; sujet?: unknown };
    const service = getGckeService();

    if (typeof corps.affirmationId === "string") {
      const a = await service.store.affirmation(corps.affirmationId);
      if (!a) return erreurCognitive(404, "introuvable", "affirmation inconnue");
      const rapport = await service.vérifierEtConsolider(a);
      return Response.json({ affirmationId: corps.affirmationId, ...rapport });
    }

    if (typeof corps.sujet === "string" && corps.sujet.length > 1) {
      const traitées: Array<{ id: string; statut: string; hosts: number; conflits: number }> = [];
      for (const statut of ["candidate", "corroborated", "verified", "disputed"] as const) {
        for (const a of await service.store.affirmationsParStatut(statut, 200)) {
          if (a.sujet !== corps.sujet) continue;
          traitées.push({ id: a.id, ...(await service.vérifierEtConsolider(a)) });
        }
      }
      return Response.json({ sujet: corps.sujet, traitées, nb: traitées.length });
    }

    return erreurCognitive(400, "charge_invalide", "fournir affirmationId ou sujet");
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
