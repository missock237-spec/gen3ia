import { getGckeService } from "@/lib/gcke/service";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";

/**
 * POST /api/knowledge/learn — enfile une acquisition dans le pipeline
 * continu (NON bloquant : le worker traite ; reprise automatique).
 * Corps :
 *   { sourceUrl }                          → déclare la source + découverte + acquisition
 *   { sourceId, url }                      → acquisition directe d'une URL d'une source connue
 *   { contenu, titre }                     → apprentissage manuel (admin) — contenu traité
 *                                            comme contenu externe (sécurité + extraction)
 * Réponse : { tacheId } — statut via GET /api/knowledge/jobs/{id}.
 */
export async function POST(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { sourceUrl?: unknown; sourceId?: unknown; url?: unknown; contenu?: unknown; titre?: unknown };
    const service = getGckeService();

    if (typeof corps.sourceUrl === "string" && corps.sourceUrl.startsWith("http")) {
      const source = await service.déclarerSource(corps.sourceUrl);
      const tache = await service.pipeline.enfiler("decouverte_source", `dec:${source.id}`, { sourceId: source.id }, 3);
      return Response.json({ tacheId: tache.id, sourceId: source.id, mode: "source_nouvelle" }, { status: 202 });
    }

    if (typeof corps.sourceId === "string" && typeof corps.url === "string") {
      const tache = await service.pipeline.enfiler("acquisition", `acq:${corps.sourceId}:${corps.url}`, { sourceId: corps.sourceId, url: corps.url }, 4);
      return Response.json({ tacheId: tache.id, mode: "acquisition" }, { status: 202 });
    }

    if (typeof corps.contenu === "string" && corps.contenu.length >= 80) {
      // Apprentissage manuel : on réutilise le pipeline de traitement interne
      // en passant par une source « manuel » réutilisée (id déterministe).
      const source = await service.déclarerSource("https://manuel.gen3ia.internal/contributions", "manuel", "Contributions administrateur");
      const tache = await service.pipeline.enfiler(
        "acquisition",
        `manuel:${Buffer.from(String(corps.contenu)).toString("base64url").slice(0, 40)}`,
        { sourceId: source.id, url: "https://manuel.gen3ia.internal/contributions", texteBrut: String(corps.contenu).slice(0, 200_000) },
        2,
      );
      return Response.json({ tacheId: tache.id, mode: "manuel" }, { status: 202 });
    }

    return erreurCognitive(400, "charge_invalide", "fournir sourceUrl | (sourceId+url) | contenu (≥80 caractères)");
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
