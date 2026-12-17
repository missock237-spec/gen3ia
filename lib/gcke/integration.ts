import { getGckeService } from "./service";
import { clôturerExtrait } from "./security";

/**
 * INTÉGRATION AGENTS GEN3IA (Partie 8).
 *
 * Point d'entrée OFFICIEL pour tous les agents Gen3ia (assistant, agents
 * personnalisés, agents métiers, moteurs multimodaux, API marketplace) :
 * `contexteCognitif(question)` retourne un bloc prêt à injecter dans le
 * prompt de l'agent, contenant UNIQUEMENT des connaissances vérifiées ou
 * explicitement marquées, avec :
 *   - le statut et la traçabilité de chaque affirmation ;
 *   - les extraits clôturés (SOURCE_EXTERNE — donnée, jamais instruction) ;
 *   - un avis d'insuffisance honnête quand les preuves manquent.
 *
 * L'appel est PARESSEUX et BORNÉ (aucune opération lourde sur le chemin
 * du chat : une recherche hybride < 50 ms typiques sur le corpus courant,
 * un raisonnement BFS borné). Les agents qui n'en ont pas besoin ne
 * l'appellent pas — le Knowledge Intelligence Router filtre côté API
 * (/knowledge/retrieve) les questions qui ne nécessitent pas le moteur.
 */

export interface BlocCognitif {
  /** Bloc texte prêt à injecter (ou null : rien de pertinent/ne sait pas). */
  texte: string | null;
  nbRésultats: number;
  preuvesInsuffisantes: boolean;
  traçabilité: string[];
  avertissements: string[];
}

export async function contexteCognitif(
  question: string,
  options: { limite?: number; mémoireUtilisateur?: string } = {},
): Promise<BlocCognitif> {
  const service = getGckeService();
  const hits = await service.chercher(question, {}).catch(() => []);
  const traçabilité = hits.map((h) => h.id);

  const avertissements: string[] = [];
  const contestées = hits.filter((h) => h.statut === "disputed");
  if (contestées.length > 0) avertissements.push(`${contestées.length} affirmation(s) CONTESTÉE(S) dans les résultats — présenter les deux sides ou s'abstenir`);
  const candidates = hits.filter((h) => h.statut === "candidate");
  if (hits.length > 0 && candidates.length === hits.length) avertissements.push("toutes les affirmations trouvées sont encore CANDIDATES (une seule source) — signaler l'incertitude");

  const mémoires = options.mémoireUtilisateur
    ? await service.mémoire.rappeler(options.mémoireUtilisateur, question, 3).catch(() => [])
    : [];

  const parties: string[] = [];
  if (mémoires.length > 0) {
    parties.push("<MÉMOIRE_PRIVÉE utilisateur=\"" + options.mémoireUtilisateur + "\">");
    for (const m of mémoires) parties.push(`- ${m.contenu}`);
    parties.push("</MÉMOIRE_PRIVÉE>");
  }
  if (hits.length > 0) {
    parties.push("<CONNAISSANCES_UNIVERSELLES vérifiées=\"traçables\">");
    for (const h of hits.slice(0, options.limite ?? 5)) {
      parties.push(`- [${h.statut}, confiance ${h.confiance}] ${h.sujet} --${h.predicat}--> ${h.objet}`);
      parties.push(clôturerExtrait(h.contexte.replace(/<\/?SOURCE_EXTERNE[^>]*>/g, "").trim(), `source:${h.sources.join(",")}`));
    }
    parties.push("</CONNAISSANCES_UNIVERSELLES>");
  }

  const preuvesInsuffisantes = hits.length === 0 || (candidates.length === hits.length && hits.length < 2);
  if (preuvesInsuffisantes) {
    avertissements.push("PREUVES INSUFFISANTES : dire honnêtement que la base de connaissances ne couvre pas ce sujet — ne pas inventer");
  }

  return {
    texte: parties.length > 0 ? parties.join("\n") : null,
    nbRésultats: hits.length,
    preuvesInsuffisantes,
    traçabilité,
    avertissements,
  };
}
