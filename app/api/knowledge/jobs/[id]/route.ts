import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";
import { getGckeService } from "@/lib/gcke/service";

/**
 * GET /api/knowledge/jobs/{id} — état d'une tâche du pipeline
 * (essais, erreur, verrou, backoff) + événements liés.
 * POST { action: "retenter" } → réactive une dead-letter (admin).
 */
export async function GET(request: Request, contexte: { params: Promise<{ id: string }> }) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request));
  if (refus) return refus;
  try {
    const { id } = await contexte.params;
    const service = getGckeService();
    const tache = await service.store.tache(id);
    if (!tache) return erreurCognitive(404, "introuvable", "tâche inconnue");
    const events = (await service.store.evenements(200)).filter((e) => e.cible === id).slice(-20);
    return Response.json({ tache, evenements: events });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}

export async function POST(request: Request, contexte: { params: Promise<{ id: string }> }) {
  const refus = await exigerAdmin(request);
  if (refus) return refus;
  try {
    const { id } = await contexte.params;
    const corps = (await request.json()) as { action?: unknown };
    const service = getGckeService();
    if (corps.action === "retenter") {
      const tache = await service.store.tache(id);
      if (!tache) return erreurCognitive(404, "introuvable", "tâche inconnue");
      await service.store.enregistrerTache({ ...tache, etat: "en_attente", essais: 0, erreur: null, retenterApres: 0, verrou: null, verrouJusquA: 0, majLe: new Date().toISOString() });
      return Response.json({ ok: true, tacheId: id, etat: "en_attente" });
    }
    return erreurCognitive(400, "action_inconnue", "action attendue : retenter");
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
