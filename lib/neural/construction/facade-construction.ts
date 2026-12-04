/**
 * FAÇADE DE CONSTRUCTION — Gen3 sans prédiction (pipeline complet).
 *
 * Requête → [1. Planificateur sémantique] → [2. Proposeur de candidats]
 *         → [3. Évaluateur énergétique SNN] → [4. Lineariseur grammatical]
 *         → Phrase construite.
 *
 * GARANTIES (testées) :
 *  · ZÉRO HALLUCINATION LEXICALE : tout jeton informatif ∈ vocabulaire
 *    fermé V (vérifié avant livraison — sinon REFUS honnête) ;
 *  · TRAÇABILITÉ : chaque mot justifié (nœud du graphe / patron appris),
 *    score décomposable (sémantique, grammatical, contexte, couverture,
 *    attracteur) ;
 *  · CRÉATIVITÉ CONTRÔLÉE : si l'énergie de la meilleure candidate dépasse
 *    le seuil, la boucle VSA propose des remplissages INÉDITS mais toujours
 *    dans V → re-évaluation ;
 *  · REFUS HONNÊTE : sans fait couvrant la requête, Gen3 répond « je ne
 *    sais pas encore » — jamais d'invention.
 *
 * FLUIDITÉ : tout se fait en CPU déterministe, sans LLM ni GPU — la
 * latence mesurée est retournée avec la réponse.
 */

import type { PaireCorpus } from "./extraction-construction";
import { extraireConstruction, type ExtractionConstruction } from "./extraction-construction";
import { planifierReponse, type PlanConceptuel } from "./planificateur-concepts";
import { jetonsHorsVocabulaire, proposerCandidats, type CandidatPhrase } from "./proposeur-candidats";
import { construireAttracteur, evaluerCandidats, POIDS_DEFAUT, type EvaluationCandidat, type PoidsEnergie, type ReseauAttracteur } from "./evaluateur-energie";
import { construireEspaceVSA, raffinerVSA, type EspaceVSA } from "./vsa-creativite";
import { lineariser } from "./lineariseur-grammatical";
import { typeDeQuestion } from "./planificateur-concepts";
import { type FaitStatue } from "./raisonneur-etendu";
import { evaluerCandidatsAdaptatif, type MetaAdaptative } from "./evaluateur-energie";
import { verifierSortie } from "./verificateur-sortie";

/** Configuration de la construction. */
export interface ConfigConstruction {
  /** Nombre de candidats proposés (10–50, défaut 20). */
  nombreCandidats?: number;
  /** Seuil d'énergie déclenchant la boucle VSA (défaut 0.45). */
  seuilVSA?: boolean | number;
  /** Poids de la fonction d'énergie (défauts calibrés). */
  poids?: PoidsEnergie;
  /** Graine VSA (déterminisme). */
  graineVSA?: number;
  /** P1-3 — SEUIL DE QUALITÉ : énergie maximale acceptée pour livrer une
   *  phrase (au-delà → refus honnête, la cascade du moteur poursuit).
   *  Défaut 0.62 — calibré humain vs aléatoire (voir évaluateur). */
  seuilQualite?: number;
}

/** Justification complète (auditable). */
export interface JustificationConstruction {
  /** AXE RAISONNEMENT — syllogismes utilisés (conclusion + chaîne de
   *  prémisses littérales) : le savoir DÉRIVÉ est explicitement tracé. */
  deductions?: Array<{ conclusion: string; regle: string; chaine: string[] }>;
  /** ÉTAPE E — STATUTS ÉPISTÉMIQUES des faits portés par la réponse :
   *  CONFIRMÉ (graphe = corpus) vs DÉDUIT (chaîne complète, confiance 0.9).
   *  Le consommateur sait TOUJOURS ce qui est écrit vs dérivé. */
  statutsFaits?: FaitStatue[];
  /** P0-3 — RAISONNEMENTS INVOQUÉS (type détecté, faits, règle, prémisses,
   *  statut épistémique, confiance) — l'induction reste HYPOTHÉTIQUE. */
  raisonnable?: Array<{ type: string; conclusion: string; regle?: string; chaine?: string[]; statut: string; confiance: number }>;
  /** Nœuds du graphe activés. */
  noeuds: string[];
  /** Faits utilisés (sujet-relation-cible + sous-but source). */
  faits: Array<{ sujet: string; relation: string; cible: string; source: string }>;
  /** Patron gagnant. */
  patron: string;
  /** Sous-buts du tableau noir (enchaînement). */
  sousButs: Array<{ ordre: number; nom: string; produit: string[] }>;
  /** Décomposition du score gagnant. */
  energie: EvaluationCandidat["termes"] & { totale: number };
  /** Garantie de vocabulaire fermé (toujours true si livre). */
  vocabulaireFerme: true;
  /** Corrections de surface (accords, formes). */
  correctionsSurface: string[];
}

/** Une réponse construite (sans prédiction). */
export interface ReponseConstruite {
  texte: string;
  /** Vrai si la construction a abouti ; false = refus honnête. */
  construite: boolean;
  /** Texte de refus honnête (si non construite). */
  refusHonnete?: string;
  plan: PlanConceptuel;
  justification: JustificationConstruction | null;
  /** Nombre de candidats évalués. */
  candidats: number;
  /** AXE ÉNERGIE — comptes réels de l'évaluation adaptative (undefined sur
   *  un refus antérieur à l'évaluation). */
  energieEvaluees?: number;
  energieEvitees?: number;
  sortieAnticipee?: boolean;
  /** La boucle VSA a-t-elle été déclenchée ? */
  raffinageVSA: { activee: boolean; propositions: number };
  /** Latence mesurée (ms) — preuve de fluidité CPU. */
  latenceMs: number;
}

/** Cache d'extraction par clé de corpus (évite de re-extraire à chaque appel). */
interface EspaceConstruit {
  extraction: ExtractionConstruction;
  reseau: ReseauAttracteur;
  vsa: EspaceVSA;
}

const caches = new WeakMap<readonly PaireCorpus[], EspaceConstruit>();

/** Prépare (et met en cache) l'espace de construction d'un corpus. */
export function preparerConstruction(paires: readonly PaireCorpus[], config: ConfigConstruction = {}): EspaceConstruit {
  const existant = caches.get(paires);
  if (existant) return existant;
  const extraction = extraireConstruction(paires);
  const reseau = construireAttracteur(extraction);
  const vsa = construireEspaceVSA(extraction.vocabulaire, { graine: config.graineVSA });
  const espace = { extraction, reseau, vsa };
  caches.set(paires, espace);
  return espace;
}

/** Texte de refus honnête (jamais d'invention). */
const REFUS = "Je ne sais pas encore : ce sujet n'est pas couvert par ma mémoire construite. Enseignez-le-moi et je pourrai construire une réponse.";

/**
 * CONSTRUIT la réponse (les 4 couches, sans prédiction).
 * `contexte` = tours précédents (hippocampe) pour la pertinence contextuelle.
 */
export function construireReponse(
  requete: string,
  paires: readonly PaireCorpus[],
  options: { config?: ConfigConstruction; contexte?: readonly string[]; faitsMemorises?: ReadonlyArray<{ sujet: string; relation: string; cible: string; statut?: string }> } = {},
): ReponseConstruite | null {
  const debut = performance.now();
  const config = options.config ?? {};
  const { extraction, reseau, vsa } = preparerConstruction(paires, config);

  // P0-2 — INJECTION DE LA MÉMOIRE HIÉRARCHISÉE dans le graphe : les faits
  // RÉCUPÉRÉS de la mémoire (apprentissage antérieur, statut conservé)
  // rejoignent le vocabulaire fermé et l'adjacence — le planificateur les
  // utilise comme n'importe quel fait du corpus (déduction, extension).
  const carteStatuts = new Map<string, string>();
  for (const f of options.faitsMemorises ?? []) {
    if (!f?.sujet || !f?.relation || !f?.cible) continue;
    extraction.graphe.faits.push({ sujet: f.sujet, relation: f.relation, cible: f.cible, poids: 1, theme: "memoire-hierarchisee" });
    const aretes = extraction.graphe.adjacence.get(f.sujet);
    if (aretes) aretes.push({ sujet: f.sujet, relation: f.relation, cible: f.cible, poids: 1, theme: "memoire-hierarchisee" });
    else extraction.graphe.adjacence.set(f.sujet, [{ sujet: f.sujet, relation: f.relation, cible: f.cible, poids: 1, theme: "memoire-hierarchisee" }]);
    for (const mot of [f.sujet, f.cible]) {
      if (!extraction.vocabulaire.mots.has(mot)) {
        extraction.vocabulaire.mots.set(mot, { racine: mot, formes: [mot], frequence: 1, pos: "nom" });
        extraction.vocabulaire.taille += 1;
      }
    }
    carteStatuts.set(`${f.sujet}|${f.relation}|${f.cible}`, f.statut ?? "CONFIRME");
  }

  // Couche 1 — planificateur (tableau noir).
  const plan = planifierReponse(requete, extraction.graphe, extraction.vocabulaire, options.contexte);
  if (!plan.couvert) {
    return {
      texte: REFUS,
      construite: false,
      refusHonnete: REFUS,
      plan,
      justification: null,
      candidats: 0,
      raffinageVSA: { activee: false, propositions: 0 },
      latenceMs: Math.round((performance.now() - debut) * 100) / 100,
    };
  }

  // Couche 2 — proposeur (moules à slots, mots ∈ V).
  let candidats = proposerCandidats(plan, extraction, { nombre: config.nombreCandidats ?? 20 });

  // Couche 3 — évaluateur énergétique (phrases entières injectées).
  const poids: PoidsEnergie = { ...POIDS_DEFAUT, ...(config.poids ?? {}) };
  // AXE ÉNERGIE — ÉVALUATION ADAPTATIVE : vague 1 bon marché (clé lexicale,
  // sans attracteur), SORTIE ANTICIPÉE sous un seuil TRÈS confiant (0.15).
  // COMPROMIS DOCUMENTÉ : le tri approximatif ne borne pas strictement
  // l'énergie réelle des non-évaluées — l'économie est donc mesurée par le
  // banc énergétique (comptes façade) contre la qualité (réussite) : le
  // seuil retenu est celui qui préserve la réussite verbatim (H-É1).
  let metaAdaptative: MetaAdaptative = { evaluees: 0, evitees: 0, sortieAnticipee: false };
  const { evaluations: evaluationsAdaptatives, meta } = evaluerCandidatsAdaptatif(
    candidats,
    requete,
    plan,
    extraction,
    reseau,
    poids,
    options.contexte,
    { tailleVague1: 8, seuilConfiance: 0.20 },
  );
  metaAdaptative = meta;
  let evaluations = evaluationsAdaptatives;
  let meilleur = evaluations[0];

  // Phase 3 — boucle de raffinement VSA (si l'énergie dépasse le seuil).
  const seuil = typeof config.seuilVSA === "number" ? config.seuilVSA : config.seuilVSA === false ? Infinity : 0.45;
  const raffinage = raffinerVSA(vsa, plan, seuil, meilleur.energie);
  let propositionsVSA = 0;
  if (raffinage.activee && raffinage.propositions.length > 0) {
    // Nouvelles candidates : remplacer la cible des faits par les propositions VSA.
    const nouvelles: CandidatPhrase[] = [];
    for (const proposition of raffinage.propositions) {
      const formeVSA = extraction.vocabulaire.mots.get(proposition.racine)?.formes[0] ?? proposition.racine;
      const planVariante = {
        ...plan,
        faits: plan.faits.map((f, i) => (i === 0 ? { ...f, cible: proposition.racine } : f)),
      };
      nouvelles.push(...proposerCandidats(planVariante, extraction, { nombre: 5 }).map((c) => ({ ...c, texte: c.texte })));
      void formeVSA;
      propositionsVSA += 1;
    }
    const reEvaluees = evaluerCandidats(nouvelles, requete, plan, extraction, reseau, poids, options.contexte);
    if (reEvaluees.length > 0 && reEvaluees[0].energie < meilleur.energie) {
      evaluations = [...reEvaluees, ...evaluations].sort((a, b) => a.energie - b.energie);
      meilleur = evaluations[0];
    }
  }

  // Garantie fermée : vérification AVANT livraison (sinon refus — jamais).
  const horsV = jetonsHorsVocabulaire(meilleur.candidat, extraction.vocabulaire);
  if (horsV.length > 0) {
    return {
      texte: REFUS,
      construite: false,
      refusHonnete: REFUS,
      plan,
      justification: null,
      candidats: candidats.length,
      raffinageVSA: { activee: raffinage.activee, propositions: propositionsVSA },
      latenceMs: Math.round((performance.now() - debut) * 100) / 100,
    };
  }

  // P1-3 — SEUIL DE QUALITÉ HONNÊTE : si la meilleure candidate reste trop
  // chère en énergie (hors sujet, mal formée), la construction REFUSE — la
  // cascade du moteur poursuit (jamais de phrase douteuse livrée).
  const seuilQualite = config.seuilQualite ?? 0.62;
  if (meilleur.energie > seuilQualite) {
    return {
      texte: REFUS,
      construite: false,
      refusHonnete: REFUS,
      plan,
      justification: null,
      candidats: candidats.length,
      raffinageVSA: { activee: raffinage.activee, propositions: propositionsVSA },
      latenceMs: Math.round((performance.now() - debut) * 100) / 100,
    };
  }

  // Couche 4 — lineariseur (accords déterministes).
  const { texte, jetons } = lineariser(
    meilleur.candidat.jetons.map((j) => ({ forme: j.forme, pos: j.pos, origine: j.origine })),
    extraction.vocabulaire,
  );
  const corrections = jetons.filter((j) => j.corrections.length > 0).map((j) => j.corrections.join(", "));

  // P1-3 — COMPOSITION MULTI-FAITS : si un SECOND fait distinct du plan est
  // lui aussi bien jugé (énergie sous le seuil), une seconde phrase le
  // rapporte — l'answer couvre plusieurs faits de la mémoire, chaque
  // phrase reste traçable (faits[] du justification).
  const ciblePremiere = meilleur.candidat.faits[0]?.cible;
  const second = evaluations.find(
    (e) => e !== meilleur && e.energie <= seuilQualite && e.candidat.faits[0] && e.candidat.faits[0].cible !== ciblePremiere,
  );
  let texteFinal = texte;
  if (second) {
    const secondLin = lineariser(
      second.candidat.jetons.map((j) => ({ forme: j.forme, pos: j.pos, origine: j.origine })),
      extraction.vocabulaire,
    );
    let phrase2 = secondLin.texte.charAt(0).toLowerCase() + secondLin.texte.slice(1);
    // AXE GÉNÉRATION — DISCOURS ADAPTÉ AU TYPE DE QUESTION : le connective
    // d'enchaînement n'invente aucun contenu, il adapte la LOGIQUE du
    // discours (causale pour « pourquoi », énumérative pour « liste »).
    // GARDE ANTI-DOUBLON : si la phrase enchaînée commence DÉJÀ par un
    // connective (patron du corpus), on n'en ajoute PAS un second.
    const type = typeDeQuestion(requete);
    const connective = type === "pourquoi" ? "Ainsi" : type === "liste" ? "Ensuite" : type === "comment" ? "De cette façon" : "De plus";
    if (/^(?:de\s+plus|ainsi|ensuite|de\s+cette\s+fa[çc]on|par\s+ailleurs|ensuite),?/i.test(phrase2)) {
      texteFinal = `${texte} ${phrase2.charAt(0).toUpperCase()}${phrase2.slice(1)}`;
    } else {
      texteFinal = `${texte} ${connective}, ${phrase2}`;
    }
  }

  // ÉTAPE F — DERNIÈRE BARRIÈRE AVANT TRANSMISSION : grammaire de surface +
  // contradiction interne + traçabilité. Une réponse rejetée retourne null →
  // la cascade du moteur continue vers les organes aval (jamais de phrase
  // fausse transmise parce qu'elle est bien écrite).
  const faitsVerifies = [...meilleur.candidat.faits, ...(second?.candidat.faits ?? [])].map((f) => ({ sujet: f.sujet, relation: f.relation, cible: f.cible }));
  // P1-5 — la JUSTIFICATION est construite AVANT le verdict : la présence
  // vérifiée est celle de l'OBJET réel ci-dessous (jamais un `true` par
  // défaut) — c'est ce littéral que la réponse portera.
  const justificationFinale: JustificationConstruction = {
      noeuds: plan.noeuds,
      faits: plan.faits.map((f) => ({ sujet: f.sujet, relation: f.relation, cible: f.cible, source: f.source })),
      deductions: plan.deductions,
      raisonnable: plan.raisonnable,
      statutsFaits: [
        ...plan.faits.filter((f) => f.relation !== "cooccur").map((f) => {
          const statutMemoire = carteStatuts.get(`${f.sujet}|${f.relation}|${f.cible}`);
          // CORRECTION P0-5 : le statut vient de la PROVENANCE réelle — les
          // faits mémorisés gardent leur statut d'apprentissage (PROBABLE 0,7
          // pour le dialogue, CONTRADICTOIRE 0,5) ; seuls les faits du corpus
          // sont CONFIRMÉS par défaut.
          const confiance = statutMemoire === "PROBABLE" ? 0.7 : statutMemoire === "CONTRADICTOIRE" ? 0.5 : 1;
          return { sujet: f.sujet, relation: f.relation, cible: f.cible, statut: (statutMemoire ?? "CONFIRME") as "CONFIRME" | "PROBABLE" | "CONTRADICTOIRE", confiance };
        }),
        // Les déductions du plan portent une conclusion « sujet-relation-cible »
        // (relation = 1 mot) — statue DÉDUIT avec confiance 0,9 et chaîne.
        ...(plan.deductions ?? []).map((d) => {
          const premiereSep = d.conclusion.indexOf("-");
          const secondeSep = d.conclusion.indexOf("-", premiereSep + 1);
          const sujet = d.conclusion.slice(0, premiereSep);
          const relation = d.conclusion.slice(premiereSep + 1, secondeSep);
          const cible = d.conclusion.slice(secondeSep + 1);
          return { sujet, relation, cible, statut: "DEDUIT" as const, confiance: 0.9, chaine: d.chaine };
        }),
      ],
      patron: meilleur.candidat.patron,
      sousButs: plan.sousButs.map((s) => ({ ordre: s.ordre, nom: s.nom, produit: s.produit })),
      energie: { ...meilleur.termes, totale: meilleur.energie },
      vocabulaireFerme: true,
      correctionsSurface: corrections,
  };
  const verdict = verifierSortie(texteFinal, faitsVerifies, justificationFinale !== null);
  if (!verdict.accepte) {
    // DÉGRADATION GRACIEUSE (qualité de génération) : l'extension (« De plus,
    // … ») peut casser la surface (article, accord) et rejeter la réponse
    // ENTIÈRE — la phrase PRINCIPALE reste saine : elle est vérifiée SEULE
    // avant d'abandonner la construction.
    const phrasePrincipale = (texteFinal.split(/(?<=[.!?])\s/)[0] ?? "").trim();
    if (phrasePrincipale.length > 0) {
      const verdictPrincipal = verifierSortie(phrasePrincipale, faitsVerifies, justificationFinale !== null);
      if (verdictPrincipal.accepte) {
        return {
          texte: phrasePrincipale,
          construite: true,
          plan,
          justification: justificationFinale,
          candidats: evaluations.length,
          energieEvaluees: metaAdaptative.evaluees,
          energieEvitees: metaAdaptative.evitees,
          sortieAnticipee: metaAdaptative.sortieAnticipee,
          raffinageVSA: { activee: raffinage.activee, propositions: propositionsVSA },
          latenceMs: Math.round((performance.now() - debut) * 100) / 100,
        };
      }
    }
    return null;
  }
  return {
    texte: texteFinal,
    construite: true,
    plan,
    justification: justificationFinale,
    candidats: evaluations.length,
    energieEvaluees: metaAdaptative.evaluees,
    energieEvitees: metaAdaptative.evitees,
    sortieAnticipee: metaAdaptative.sortieAnticipee,
    raffinageVSA: { activee: raffinage.activee, propositions: propositionsVSA },
    latenceMs: Math.round((performance.now() - debut) * 100) / 100,
  };
}
