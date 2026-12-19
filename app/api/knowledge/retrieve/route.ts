import { getGckeService } from "@/lib/gcke/service";
import { routerComplet } from "@/lib/gcke/router";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";
import { métriques } from "@/lib/gcke/metrics";

/**
 * POST /api/knowledge/retrieve — récupération COGNITIVE complète pour un
 * agent : décision du Knowledge Intelligence Router (nécessité, sûreté,
 * difficulté), concepts mobilisés, plan de modèles experts, résultats
 * hybrides, raisonnement multi-étapes et déclaration honnête d'insuffisance.
 * Corps : { question: string, userId?: string }
 *   userId (optionnel) : rappel de mémoire privée strictement isolée.
 */
export async function POST(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { question?: unknown; userId?: unknown; raisonner?: unknown };
    const question = typeof corps.question === "string" ? corps.question.trim() : "";
    if (question.length < 2 || question.length > 1000) {
      return erreurCognitive(400, "question_invalide", "question requise (2..1000 caractères)");
    }
    const service = getGckeService();

    const concepts = await service.recherche.conceptsPertinents(question, 8);
    const décision = await routerComplet(question, concepts.map((c) => ({ canonique: c.canonique, embedding: c.embedding })));
    if (!décision.sûre) {
      return Response.json({ décision, mobilisation: "refusée", raison: "motifs d'injection détectés", résultats: [], raisonnement: null });
    }
    if (!décision.nécessiteConnaissances) {
      return Response.json({ décision, mobilisation: "non_nécessaire", résultats: [], raisonnement: null });
    }

    const résultats = await métriques.chronométrer("retrieve", () => service.chercher(question));
    const termePrincipal = concepts[0]?.canonique ?? résultats[0]?.sujet ?? question.split(/\s+/).slice(0, 3).join(" ");
    const raisonnement = corps.raisonner === false
      ? null
      : await métriques.chronométrer("raisonner", () => service.raisonner(termePrincipal));

    const preuvesInsuffisantes = résultats.length === 0 || (résultats.every((r) => r.statut === "candidate") && résultats.length < 2);

    const mémoirePrivée = typeof corps.userId === "string" && corps.userId
      ? await service.mémoire.rappeler(corps.userId, question, 3).catch(() => [])
      : [];

    return Response.json({
      décision,
      conceptsMobilisés: concepts.map((c) => c.canonique),
      résultats,
      raisonnement,
      preuvesInsuffisantes,
      avisInsuffisance: preuvesInsuffisantes ? "PREUVES INSUFFISANTES : aucune connaissance corroborée ne répond à cette question — l'agent doit le dire, ne pas inventer." : null,
      mémoirePrivée,
      rechercheComplémentaire: décision.rechercheComplémentaire,
    });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
