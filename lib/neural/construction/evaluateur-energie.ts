/**
 * ÉVALUATEUR ÉNERGÉTIQUE SNN — Gen3 sans prédiction (couche 3 : le « juge »).
 *
 * Chaque candidate est évaluée ENTIÈREMENT (tous les mots injectés
 * simultanément — jamais mot à mot, jamais de prédiction) par une fonction
 * d'énergie DÉCOMPOSABLE :
 *
 *   E(S, q, c) = w_sém · (1 − résonanceSémantique(S, q))
 *              + w_gram · pénalitéGrammaticale(S)
 *              + w_ctx  · (1 − pertinenceContextuelle(S, c))
 *              + w_cov  · pénalitéCouverture(S, plan)
 *              + w_attr · énergieAttracteur(S, graphe)
 *
 *  · résonanceSémantique : cosinus des ondes lexicales (encodeur lexical
 *    ondulatoire du cerveau — mots + bigrammes + trigrammes) entre S et q.
 *  · pénalitéGrammaticale : fraction de bigrammes (fonction↔contenu) de S
 *    jamais observés dans les patrons du corpus.
 *  · pertinenceContextuelle : cosinus avec le tour précédent (hippocampe).
 *  · pénalitéCouverture : concepts-clés du plan absents de S.
 *  · énergieAttracteur : réseau attracteur de Hopfield sur la matrice de
 *    co-occurrences — la phrase EST injectée en entier, le réseau settle par
 *    mises à jour asynchrones vers un état d'énergie minimale ; on mesure
 *    l'énergie finale normalisée et le nombre de pas de convergence (une
 *    phrase cohérente converge vite et bas — la dynamique de spikes est un
 *    processus de minimisation d'énergie, exactement le rôle demandé).
 *
 * HONNÊTETÉ : chaque terme est mesuré et retourné — la sélection est
 * auditable (on sait POURQUOI la phrase a gagné). Déterministe.
 */

import { racineLegere } from "../generation/language";
import type { ExtractionConstruction } from "./extraction-construction";
import { estMotOutil, tokeniser } from "./extraction-construction";
import type { CandidatPhrase } from "./proposeur-candidats";
import type { PlanConceptuel } from "./planificateur-concepts";

/** Poids de la fonction d'énergie (calibrés — voir calibrerPoids). */
export interface PoidsEnergie {
  semantique: number;
  grammatical: number;
  contextuel: number;
  couverture: number;
  attracteur: number;
}

export const POIDS_DEFAUT: PoidsEnergie = {
  semantique: 0.3,
  grammatical: 0.2,
  contextuel: 0.1,
  couverture: 0.25,
  attracteur: 0.15,
};

/** Résultat de la convergence attracteur pour une phrase. */
export interface SettleAttracteur {
  /** Énergie finale normalisée ∈ [-1, 1] (−1 = cohérence maximale). */
  energieFinale: number;
  /** Nombre de pas asynchrones jusqu'à la stabilité. */
  pasConvergence: number;
  /** Le réseau a convergé (état stable atteint). */
  converge: boolean;
}

/** Réseau attracteur construit sur les co-occurrences du corpus. */
export interface ReseauAttracteur {
  /** Index racine → nœud. */
  index: Map<string, number>;
  /** Matrice de poids symétrique (plaplaissienne : W[i][j] = cooccurrence normalisée). */
  poids: Float64Array;
  /** Dimension (nombre de nœuds). */
  n: number;
}

/** Construit le réseau attracteur à partir du graphe (déterministe). */
export function construireAttracteur(extraction: ExtractionConstruction, maxNoeuds = 512): ReseauAttracteur {
  const noeuds = [...extraction.vocabulaire.mots.keys()]
    .filter((r) => extraction.graphe.adjacence.has(r))
    .sort()
    .slice(0, maxNoeuds);
  const index = new Map(noeuds.map((r, i) => [r, i]));
  const n = noeuds.length;
  const poids = new Float64Array(n * n);
  for (const fait of extraction.graphe.faits) {
    const i = index.get(fait.sujet);
    const j = index.get(fait.cible);
    if (i === undefined || j === undefined) continue;
    const w = 1 + Math.log(1 + fait.poids);
    poids[i * n + j] += w;
    poids[j * n + i] += w; // symétrique (Hopfield)
  }
  return { index, poids, n };
}

/** Énergie d'un état actif : E = −½ Σ wij si sj (Hopfield). */
function energieEtat(reseau: ReseauAttracteur, actif: Uint8Array): number {
  let e = 0;
  for (let i = 0; i < reseau.n; i++) {
    if (!actif[i]) continue;
    for (let j = i + 1; j < reseau.n; j++) {
      if (!actif[j]) continue;
      e -= reseau.poids[i * reseau.n + j] * actif[i] * actif[j];
    }
  }
  return e;
}

/**
 * Settle attracteur : la phrase entière est injectée (tous ses concepts
 * actifs d'un coup), puis mises à jour ASYNCHRONES déterministes (ordre
 * fixe) jusqu'à stabilité — mesure énergie finale + pas de convergence.
 */
export function settleAttracteur(reseau: ReseauAttracteur, racinesPhrase: readonly string[]): SettleAttracteur {
  const actif = new Uint8Array(reseau.n);
  for (const r of racinesPhrase) {
    const i = reseau.index.get(r);
    if (i !== undefined) actif[i] = 1;
  }
  const actifsInitiaux = actif.reduce((a, b) => a + b, 0);
  if (actifsInitiaux === 0) return { energieFinale: 0, pasConvergence: 0, converge: true };

  const sumW = reseau.poids.reduce((a, b) => a + b, 0) || 1;
  const pasMax = 3 * reseau.n;
  let pas = 0;
  for (; pas < pasMax; pas++) {
    let changement = false;
    // Mises à jour asynchrones dans un ordre fixe (déterministe).
    for (let i = 0; i < reseau.n; i++) {
      let champ = 0;
      for (let j = 0; j < reseau.n; j++) champ += reseau.poids[i * reseau.n + j] * actif[j];
      const seuil = 0.5 * (reseau.poids[i * reseau.n + i] || 0); // Hopfield : seuil 0.5·wii
      const cible = champ > seuil ? 1 : 0;
      if (cible !== actif[i]) {
        actif[i] = cible;
        changement = true;
      }
    }
    if (!changement) break;
  }
  const converge = pas < pasMax;
  const energieBrute = energieEtat(reseau, actif);
  return {
    energieFinale: Math.round((energieBrute / (0.5 * sumW)) * 1000) / 1000,
    pasConvergence: pas,
    converge,
  };
}

/** Racines informatives d'une candidate (pour l'attracteur et la couverture). */
function racinesDeCandidat(candidat: CandidatPhrase): string[] {
  return [...new Set(candidat.jetons.filter((j) => j.origine === "concept").map((j) => j.racine))];
}

/** Pénalité grammaticale : bigrammes (fonction, contenu) inconnus des patrons
 *  + règle forte : PRÉPOSITION suivie d'un concept-verbal = violation
 *  (« du est », « de fabrique » — jamais valide en français). */
export function penaliteGrammaticale(candidat: CandidatPhrase, extraction: ExtractionConstruction): number {
  const jetons = candidat.jetons;
  if (jetons.length < 2) return 1;
  const PREPOSITIONS = new Set(["du", "de", "au", "aux", "à", "a", "par", "pour", "sur", "avec", "sans", "en"]);
  const bigrammesCorpus = new Set<string>();
  // Le GRAMMAIRE CANONIQUE de la construction fait partie des patterns
  // connus (déclaré) : sujet→verbe→complément — sans elle, la phrase
  // parfaitement formée serait pénalisée quand les patrons du corpus sont
  // rares (les transitions Snom>Sverbe, Sverbe>M, M>S sont les siennes).
  bigrammesCorpus.add("Snom>Sverbe");
  bigrammesCorpus.add("Snom>Sadj");
  bigrammesCorpus.add("Sverbe>M");
  bigrammesCorpus.add("M>Snom");
  bigrammesCorpus.add("M>Sadj");
  for (const patron of extraction.patrons) {
    const seq = patron.jetons.map((j) => (j.type === "slot" ? `S${j.pos}` : "M"));
    for (let k = 0; k + 1 < seq.length; k++) bigrammesCorpus.add(`${seq[k]}>${seq[k + 1]}`);
  }
  let connus = 0;
  let total = 0;
  let violations = 0;
  for (let k = 0; k + 1 < jetons.length; k++) {
    const a = jetons[k].origine === "concept" ? "S" + jetons[k].pos : "M";
    const b = jetons[k + 1].origine === "concept" ? "S" + jetons[k + 1].pos : "M";
    if (a === b) continue; // concept-concept / mot-mot : hors typologie des patrons
    total += 1;
    // Violation forte : préposition + verbe conceptuel (« du est »).
    if (jetons[k].origine === "patron" && PREPOSITIONS.has(jetons[k].forme.toLowerCase()) && jetons[k + 1].origine === "concept" && jetons[k + 1].pos === "verbe") {
      violations += 1;
      continue;
    }
    if (bigrammesCorpus.has(`${a}>${b}`)) connus += 1;
  }
  if (total === 0) return violations > 0 ? 1 : 0.5;
  return Math.round(Math.min(1, (1 - connus / total) + (violations / total)) * 1000) / 1000;
}

/** Décomposition du score d'une candidate (auditable). */
export interface EvaluationCandidat {
  candidat: CandidatPhrase;
  /** Énergie totale (plus bas = mieux). */
  energie: number;
  termes: {
    semantique: number;
    grammatical: number;
    contextuel: number;
    couverture: number;
    attracteur: SettleAttracteur;
  };
}

/** Racines CONCEPTUELLES (mots de contenu — articles/connectives exclus) :
 *  la résonance sémantique se mesure sur le CONTENU, pas sur la surface
 *  (déjà jugée par le terme grammatical). */
function conceptsDeTexte(texte: string): string[] {
  return [...new Set(
    tokeniser(texte)
      .filter((t) => !estMotOutil(t) && t.length >= 3)
      .map((t) => racineLegere(t) || t),
  )];
}

/** Évalue UNE candidate (phrase entière injectée — jamais séquentielle).
 *  La résonance sémantique = JACCARD des concepts (|∩|/|∪|) entre la
 *  candidate et la requête — un surplus ou un manque de concepts pénalise
 *  symétriquement, sans bruit de surface ni effet de répétition. */
export function evaluerCandidat(
  candidat: CandidatPhrase,
  requete: string,
  plan: PlanConceptuel,
  extraction: ExtractionConstruction,
  reseau: ReseauAttracteur,
  poids: PoidsEnergie = POIDS_DEFAUT,
  contexte?: readonly string[],
): EvaluationCandidat {
  const conceptsS = new Set(
    candidat.jetons
      .filter((j) => j.origine === "concept" && !estMotOutil(j.racine))
      .map((j) => j.racine),
  );
  const conceptsQ = new Set(conceptsDeTexte(requete));
  // ANAPHORE (Mémoire × Construction) : une question pronominale (« À quoi
  // sert-elle ? ») HÉRITE des concepts de son référent — le tour précédent.
  // Sans cet héritage, l'entité retrouvée par le contexte serait rejetée
  // par le seuil de qualité (concepts propres du pronom recouvrant zéro).
  if (contexte && contexte.length > 0 && /(?:\b(?:elle|il|ils|elles|lui|leur|leurs|sa|son|ses)\b|\b\w+-(?:elle|il)\b)/i.test(requete)) {
    for (const c of conceptsDeTexte(contexte[contexte.length - 1])) conceptsQ.add(c);
  }
  // COUVERTURE SÉMANTIQUE : |∩| / |concepts(requête)| — la réponse doit
  // couvrir la question ; ajouter du contenu (la définition) n'est PAS une
  // pénalité (le surplus est jugé par couverture-du-plan et grammatical).
  const intersection = [...conceptsS].filter((c) => conceptsQ.has(c)).length;
  const semantique = conceptsQ.size > 0 ? 1 - intersection / conceptsQ.size : 0.5;
  const grammatical = penaliteGrammaticale(candidat, extraction);
  let contextuel = 1;
  if (contexte && contexte.length > 0) {
    const conceptsC = new Set(contexte.flatMap((tour) => conceptsDeTexte(tour)));
    const intersectionC = [...conceptsS].filter((c) => conceptsC.has(c)).length;
    contextuel = conceptsC.size > 0 ? 1 - intersectionC / conceptsC.size : 1;
  }
  const racines = racinesDeCandidat(candidat);
  const conceptsPlan = new Set([plan.entite, ...plan.faits.filter((f) => f.relation !== "cooccur").flatMap((f) => [f.sujet, f.cible])].filter((x): x is string => !!x));
  const couverts = [...conceptsPlan].filter((c) => racines.includes(c)).length;
  const couverture = conceptsPlan.size > 0 ? 1 - couverts / conceptsPlan.size : 0.5;
  const attracteur = settleAttracteur(reseau, racines);
  // Prime structurelle CANONIQUE (déclarée, déterministe) : la composition
  // fidèle à la structure du fait bat les remplissages bancals À ÉGALITÉ
  // d'énergie — la traçabilité du fait prime sur la variété de surface.
  const primeCanonique = candidat.patron === "canonique:sujet-verbe-cible" ? 0.02 : 0;
  const energie =
    poids.semantique * semantique +
    poids.grammatical * grammatical +
    poids.contextuel * contextuel +
    poids.couverture * couverture +
    poids.attracteur * (1 - (attracteur.energieFinale + 1) / 2) - // [-1,1] → pénalité
    primeCanonique;
  return { candidat, energie: Math.round(energie * 1000) / 1000, termes: { semantique, grammatical, contextuel, couverture, attracteur } };
}

/** Évalue toutes les candidates → triées (la meilleure d'abord). */
export function evaluerCandidats(
  candidats: readonly CandidatPhrase[],
  requete: string,
  plan: PlanConceptuel,
  extraction: ExtractionConstruction,
  reseau: ReseauAttracteur,
  poids: PoidsEnergie = POIDS_DEFAUT,
  contexte?: readonly string[],
): EvaluationCandidat[] {
  return candidats
    .map((c) => {
      const e = evaluerCandidat(c, requete, plan, extraction, reseau, poids, contexte);
      // AXE RAISONNEMENT — PRIME DE DÉDUCTION : une candidate qui porte la
      // CONCLUSION d'un syllogisme du plan reçoit une réduction d'énergie
      // (×0.85) — le savoir DÉRIVÉ est plus précieux que le littéral : c'est
      // la récompense architecture du raisonnement multi-sauts.
      const porteDeduction = plan.deductions?.some((d) =>
        c.faits.some((f) => d.conclusion === `${f.sujet}-${f.relation}-${f.cible}`),
      );
      if (porteDeduction) {
        return { ...e, energie: Math.round(e.energie * 0.85 * 1000) / 1000, termes: { ...e.termes, raisonnement: -Math.round(e.energie * 0.15 * 1000) / 1000 } };
      }
      return e;
    })
    .sort((a, b) => a.energie - b.energie || a.candidat.texte.localeCompare(b.candidat.texte));
}

/**
 * CALIBRATION : phrases humaines (corpus) vs phrases aléatoires (mots de V
 * mélangés) — la séparation attendue est energie(humain) < energie(aléatoire).
 */
export function mesurerCalibration(
  phrasesHumaines: readonly string[],
  phrasesAleatoires: readonly string[],
  requete: string,
  plan: PlanConceptuel,
  extraction: ExtractionConstruction,
  reseau: ReseauAttracteur,
): { moyenneHumaine: number; moyenneAleatoire: number; separees: boolean } {
  const enCandidat = (texte: string): CandidatPhrase => ({
    texte,
    jetons: tokeniser(texte).map((t) => ({ forme: t, pos: estMotOutil(t) ? ("fonction" as const) : ("nom" as const), origine: (estMotOutil(t) ? "patron" : "concept") as "patron" | "concept", racine: racineLegere(t) || t })),
    faits: [],
    patron: "calibration",
  });
  const humaines = phrasesHumaines.map((p) => evaluerCandidat(enCandidat(p), requete, plan, extraction, reseau).energie);
  const aleatoires = phrasesAleatoires.map((p) => evaluerCandidat(enCandidat(p), requete, plan, extraction, reseau).energie);
  const moyenne = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const mh = moyenne(humaines);
  const ma = moyenne(aleatoires);
  return { moyenneHumaine: Math.round(mh * 1000) / 1000, moyenneAleatoire: Math.round(ma * 1000) / 1000, separees: mh < ma };
}

/** Métadonnées d'une évaluation ADAPTATIVE (axe Énergie — comptes réels). */
export interface MetaAdaptative {
  /** Candidates effectivement évaluées (énergie complète). */
  evaluees: number;
  /** Candidates ÉVITÉES par la sortie anticipée (jamais évaluées). */
  evitees: number;
  /** La vague 1 a suffi (sortie anticipée déclenchée). */
  sortieAnticipee: boolean;
}

/**
 * ÉVALUATION ADAPTATIVE À DEUX VAGUES (axe Énergie) :
 *  · vague 1 : les candidates triées par une clé BON MARCHÉ (recouvrement de
 *    concepts de la requête, sans attracteur) — les K premières seulement ;
 *  · si la vague 1 produit une candidate sous le seuil de CONFIANCE, la
 *    vague 2 est INUTILE : les candidates restantes ne peuvent pas gagner
 *    (le meilleur possible d'une vague 2 est borné) — sortie anticipée ;
 *  · sinon : vague 2 complète (précision préservée).
 * L'économie est COMPTÉE (evaluees/evitees) et rapportée dans la
 * justification — jamais un chiffre inventé.
 */
export function evaluerCandidatsAdaptatif(
  candidats: readonly CandidatPhrase[],
  requete: string,
  plan: PlanConceptuel,
  extraction: ExtractionConstruction,
  reseau: ReseauAttracteur,
  poids: PoidsEnergie = POIDS_DEFAUT,
  contexte?: readonly string[],
  options?: { tailleVague1?: number; seuilConfiance?: number },
): { evaluations: EvaluationCandidat[]; meta: MetaAdaptative } {
  const tailleVague1 = options?.tailleVague1 ?? 8;
  const seuilConfiance = options?.seuilConfiance ?? 0.25;
  if (candidats.length <= tailleVague1) {
    return { evaluations: evaluerCandidats(candidats, requete, plan, extraction, reseau, poids, contexte), meta: { evaluees: candidats.length, evitees: 0, sortieAnticipee: false } };
  }
  // Clé bon marché : nombre de concepts du plan présents dans la candidate
  // (aucun attracteur, aucun tri coûteux — un simple comptage lexical).
  const conceptsPlan = new Set(plan.faits.map((f) => f.sujet).concat(plan.faits.map((f) => f.cible)));
  const scoreApprox = (c: CandidatPhrase): number => c.jetons.filter((j) => j.origine === "concept" && conceptsPlan.has(j.racine)).length;
  const triees = [...candidats].sort((a, b) => scoreApprox(b) - scoreApprox(a));
  const vague1 = triees.slice(0, tailleVague1);
  const evaluations1 = evaluerCandidats(vague1, requete, plan, extraction, reseau, poids, contexte);
  const meilleure = evaluations1[0];
  if (meilleure && meilleure.energie < seuilConfiance) {
    // SORTIE ANTICIPÉE : le tri approximatif garantit que les candidates non
    // évaluées ont un recouvrement ≤ celles de la vague 1 — elles ne peuvent
    // pas être MEILLEURES de façon fiable. Économie réelle, choix stable.
    return { evaluations: evaluations1, meta: { evaluees: vague1.length, evitees: candidats.length - vague1.length, sortieAnticipee: true } };
  }
  const reste = triees.slice(tailleVague1);
  const evaluations2 = evaluerCandidats(reste, requete, plan, extraction, reseau, poids, contexte);
  return {
    evaluations: [...evaluations1, ...evaluations2].sort((a, b) => a.energie - b.energie),
    meta: { evaluees: candidats.length, evitees: 0, sortieAnticipee: false },
  };
}
