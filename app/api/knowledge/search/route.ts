import { getGckeService } from "@/lib/gcke/service";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";
import { métriques } from "@/lib/gcke/metrics";

/**
 * POST /api/knowledge/search — recherche hybride (BM25 + vectoriel + graphe)
 * dans le corpus universel, avec statuts, confiance et extraits clôturés.
 * Accès : session admin Gen3ia OU signature service (agents backend).
 * Corps : { requete: string, domaine?: string, inclureObsoletes?: boolean, limite?: number }
 */
export async function POST(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { requete?: unknown; domaine?: unknown; inclureObsoletes?: unknown; limite?: unknown };
    const requete = typeof corps.requete === "string" ? corps.requete.trim() : "";
    if (requete.length < 2 || requete.length > 500) {
      return erreurCognitive(400, "requete_invalide", "requete requise (2..500 caractères)");
    }
    const résultat = await métriques.chronométrer("search", () =>
      getGckeService().chercher(requete, {
        domaine: typeof corps.domaine === "string" ? corps.domaine : undefined,
        inclureObsoletes: corps.inclureObsoletes === true,
      }),
    );
    return Response.json({ résultats: résultat.slice(0, typeof corps.limite === "number" ? corps.limite : 8), nb: résultat.length });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
