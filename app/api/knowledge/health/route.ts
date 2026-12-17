import { getGckeService } from "@/lib/gcke/service";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";
import { métriques } from "@/lib/gcke/metrics";

/**
 * GET /api/knowledge/health — santé du moteur cognitif : compteurs par
 * statut de vérification, pipeline (attente / dead-letter), RAM du
 * processus, latences moyennes des opérations cognitives.
 */
export async function GET(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request));
  if (refus) return refus;
  try {
    const service = getGckeService();
    métriques.échantillonner();
    const santé = await service.santé();
    return Response.json({ ...santé, performance: métriques.résumé(), horodatage: new Date().toISOString() });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
