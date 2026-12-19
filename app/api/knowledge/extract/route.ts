import { dédupliquerBrutes, extraireAffirmations, matérialiser } from "@/lib/gcke/extraction";
import { embarquer } from "@/lib/gcke/embedding";
import { getGckeService } from "@/lib/gcke/service";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";
import { analyserTexteAcquis } from "@/lib/gcke/security";

/**
 * POST /api/knowledge/extract — extraction SPO d'un texte fourni.
 * Corps : { texte, langue?: "fr"|"en", persister?: boolean, documentId?: string }
 * Par défaut NE PERSISTE PAS (analyse sèche) ; persister=true crée les
 * affirmations au statut candidate (jamais plus) + embeddings.
 * Sécurité : secrets redactés, injection signalée dans la réponse.
 */
export async function POST(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { texte?: unknown; langue?: unknown; persister?: unknown; documentId?: unknown };
    if (typeof corps.texte !== "string" || corps.texte.length < 40) {
      return erreurCognitive(400, "texte_invalide", "texte requis (≥40 caractères)");
    }
    const langue = corps.langue === "en" ? "en" : "fr";
    const sécurité = analyserTexteAcquis(corps.texte);
    const brutes = dédupliquerBrutes(extraireAffirmations(sécurité.texte, langue)).slice(0, 100);
    const affirmations: Array<Record<string, unknown>> = [];
    for (const b of brutes) {
      const a = matérialiser(b, typeof corps.documentId === "string" ? corps.documentId : "do_extrait", "src_extrait", langue);
      if (corps.persister === true) {
        a.embedding = await embarquer(`${a.sujet} ${a.predCat.replace(/_/g, " ")} ${a.objet}`);
        await getGckeService().store.enregistrerAffirmation(a);
      }
      affirmations.push({ id: a.id, sujet: a.sujet, predicat: a.predCat, objet: a.objet, domaine: a.domaine, statut: a.statut, contexte: a.contexte });
    }
    return Response.json({ nb: affirmations.length, injectionDetectee: sécurité.injectionDetectee, labelsInjection: sécurité.labelsInjection, secretsRedactes: sécurité.secretsRedactes, affirmations, persisté: corps.persister === true });
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
