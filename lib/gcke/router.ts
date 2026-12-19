import { embarquer, similarite } from "./embedding";
import { sélectionnerModèle } from "./expert-router";
import { détecterInjectionsQuestion } from "./security";

/**
 * KNOWLEDGE INTELLIGENCE ROUTER (Partie 8 de la mission).
 *
 * Décide, AVANT de mobiliser le moteur cognitif :
 *  1. la question nécessite-t-elle des connaissances ? (sinon → pas de
 *     surcoût — les opérations simples restent rapides) ;
 *  2. quels domaines sont concernés ?
 *  3. quels concepts mobiliser ? (renseigné par le MoteurRecherche) ;
 *  4. quels modèles experts mobiliser ? (routeur expert) ;
 *  5. une recherche complémentaire (web) est-elle recommandée ?
 *  6. la preuve est-elle insuffisante ? (honnêteté : dire « je ne sais
 *     pas » plutôt qu'inventer).
 *
 * Déterministe, sans LLM, < 5 ms typiques : ne ralentit jamais le chat.
 */

export interface DécisionRoute {
  nécessiteConnaissances: boolean;
  /** false si la question contient des motifs d'injection → refus de mobilisation. */
  sûre: boolean;
  motifsRejet: string[];
  difficulté: number;
  rechercheComplémentaire: boolean;
  justification: string;
}

/** Signaux qu'une requête a besoin du moteur de connaissances. */
const SIGNAUX_CONNAISSANCE: RegExp[] = [
  /\b(qu'est-ce que|qu'est-ce qu'|qui est|qui sont|comment fonctionne|pourquoi|d'où vient|définition|d[ée]finir|signifie)\b/iu,
  /\b(what is|who is|how does|why|define|definition|meaning)\b/iu,
  /\b(explique[- ]moi|expliquez|raconte|compare|diff[ée]rence entre)\b/iu,
  /\b(causes?|cons[ée]quences?|avantages?|inconv[ée]nants?|history|histoire de)\b/iu,
  /\?\s*$/,
];

const SIGNAUX_SIMPLE: RegExp[] = [
  /^(bonjour|salut|merci|ok|d'accord|hi|hello|thanks|bye)\b/iu,
  /^(continue|vas-y|va-y|plus|encore|oui|non)\s*[.!]?$/iu,
];

export async function routerQuestion(question: string): Promise<DécisionRoute> {
  const motifsRejet: string[] = [];
  const injection = détecterInjectionsQuestion(question);
  if (injection.détectée) motifsRejet.push(...injection.labels);

  const court = question.trim().length < 8;
  const simple = SIGNAUX_SIMPLE.some((r) => r.test(question.trim()));
  const riche = SIGNAUX_CONNAISSANCE.some((r) => r.test(question));
  const nécessite = riche || (!court && !simple);

  // Difficulté heuristique : longueur, termes techniques, comparaison, causalité.
  let difficulté = 0.3;
  if (question.length > 120) difficulté += 0.15;
  if (/compare|diff[ée]rence|versus|vs\b/iu.test(question)) difficulté += 0.2;
  if (/pourquoi|cause|cons[ée]quence/iu.test(question)) difficulté += 0.2;
  if (/d[ée]tail|approfondi|exhaustif|complet/iu.test(question)) difficulté += 0.15;
  difficulté = Math.min(1, difficulté);

  const rechercheComplémentaire = riche && difficulté > 0.6;
  const justification = nécessite
    ? `question cognitive (richesse=${riche ? "forte" : "moyenne"}, difficulté≈${difficulté.toFixed(2)})`
    : "interaction simple — moteur cognitif non mobilisé";

  return {
    nécessiteConnaissances: nécessite,
    sûre: !injection.détectée,
    motifsRejet,
    difficulté,
    rechercheComplémentaire,
    justification,
  };
}

/** Décision complète : + concepts pertinents + plan d'experts. */
export async function routerComplet(
  question: string,
  concepts: Array<{ canonique: string; embedding?: number[] }>,
): Promise<DécisionRoute & { conceptsMobilisés: string[]; modèleRecommandé: string; justificationModèle: string }> {
  const base = await routerQuestion(question);
  if (!base.nécessiteConnaissances || !base.sûre) {
    return { ...base, conceptsMobilisés: [], modèleRecommandé: "gen3-langage-interne", justificationModèle: base.sûre ? "pas de mobilisation" : "question non sûre — mobilisation refusée" };
  }
  const v = await embarquer(question);
  const proches = concepts
    .filter((c) => c.embedding)
    .map((c) => ({ c, s: similarite(v, c.embedding!) }))
    .filter((x) => x.s > 0.4)
    .sort((x, y) => y.s - x.s)
    .slice(0, 5)
    .map((x) => x.c.canonique);

  const plan = sélectionnerModèle({ domaine: "*", tâche: "recherche", difficulté: base.difficulté });
  return {
    ...base,
    conceptsMobilisés: proches,
    modèleRecommandé: plan.modèle?.id ?? "gen3-langage-interne",
    justificationModèle: plan.justification,
  };
}
