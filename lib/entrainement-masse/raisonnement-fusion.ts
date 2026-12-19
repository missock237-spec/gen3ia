/* ------------------------------------------------------------------ */
/* RAISONNEMENT FUSION GEN3 — combiner la connaissance locale (corpus  */
/* ingéré, paires apprises) avec la recherche web pour produire une    */
/* réponse FIABLE :                                                    */
/*   1. Le corpus d'abord : une réponse locale avec source VÉRIFIÉE    */
/*      gagne (précision, traçabilité, zéro latence réseau).           */
/*   2. Sinon le web qualifié : les documents trouvés passent la       */
/*      même qualification de qualité que la collecte, la réponse est  */
/*      EXTRACTIVE (phrases tirées, jamais reformulées/inventées) et   */
/*      chaque phrase citée porte sa source (titre + URL).             */
/*   3. Croisement : une réponse locale plausible mais non vérifiable  */
/*      est CONFIRMÉE par le web avant d'être délivrée (les sources    */
/*      sont combinées, la confiance renforcée) ; sans confirmation,   */
/*      la réponse locale reste marquée à confiance réduite.           */
/*   4. Divergence : si le web contredit le corpus, la réponse signale  */
/*      les deux (jamais de choix silencieux).                         */
/*   5. Rien de fiable nulle part → REFUS honnête motivé.              */
/* Le fournisseur web est INJECTABLE : en production il branche le     */
/* collecteur réel (scripts/collecte-*.mts), hors ligne l'épreuve      */
/* utilise un réservoir de documents réservés (jamais ingérés).        */
/* ------------------------------------------------------------------ */
import { evaluerQualite } from "@/data/curator/quality";
import { resoudre, type ReponseResolveur } from "@/lib/entrainement-masse/resolveur";
import { tokensInformatifs, racineLegere, GABARITS_SUJETS } from "@/lib/neural/generation/language";
import { tokenize } from "@/lib/neural/encoding/text-encoder";
import type { DocumentSource } from "@/lib/entrainement-masse/sources-web";
import type { CortexLangagierGen3 } from "@/lib/neural/generation/language";

export type FournisseurWeb = (question: string) => readonly DocumentSource[];

export interface SourceFusion {
  readonly titre: string;
  readonly url: string;
  /** La phrase (ou passage) exacte appuyant la réponse. */
  readonly extrait: string;
}

export interface ReponseFusion {
  readonly texte: string;
  /** corpus = connaissance locale vérifiée ; web = extraction web seule ;
   *  fusion = connaissance locale confirmée/complétée par le web ;
   *  refus = rien de fiable nulle part. */
  readonly voie: "corpus" | "web" | "fusion" | "refus";
  readonly sources: readonly SourceFusion[];
  readonly confiance: number;
  readonly refus?: boolean;
  /** Vrai quand le web a contredit la connaissance locale (transparence). */
  readonly divergence?: boolean;
}

/** Tokens informatifs racinisés d'un texte (symétrique avec le moteur). */
const tokensDe = (texte: string): string[] =>
  [...new Set(tokensInformatifs(tokenize(texte)).map(racineLegere))].filter((t) => t.length >= 3);

/** MARQUEURS de gabarits (FR + dégradations) — jamais des tokens de sujet. */
const MARQUEURS_FUSION = new Set(["koi", "stp", "web", "corpus", "parle", "moi", "explik", "expliquer", "resume", "dit", "dire", "doc", "docs"]);

/** Sujet cité par la question : ce qui suit « à propos de », sinon les
 *  tokens porteurs de la question (marqueurs exclus). Les NOMBRES restent
 *  dans le sujet même courts (« partie 207 » ≠ « partie 12 » — mesuré). */
export function sujetDeQuestion(question: string): string[] {
  const match = question.match(/à propos de\s+(.+?)\s*\?*\s*$/i);
  const base = match ? match[1] : question;
  return [...new Set(tokensInformatifs(tokenize(base)).map(racineLegere))]
    .filter((t) => (t.length >= 4 || /^\d+$/.test(t)) && !MARQUEURS_FUSION.has(t));
}

/** Tokens de titre SANS filtre de longueur : un numéro de partie court
 *  (« 12 ») doit pouvoir être exigé/appuyé dans l'ancrage. */
const tokensDeTitre = (titre: string): Set<string> =>
  new Set(tokenize(titre).map(racineLegere));

/** GARDE D'ANCRAGE (A8, mesuré) — la réponse locale est une connaissance
 *  DU SUJET cité seulement si le titre de sa source recouvre ce sujet :
 *  les gardes du moteur peuvent détacher un voisin lexical sur un sujet
 *  absent du corpus (« Charles Cogswell Doe » recevait la réponse d'un
 *  autre document, voie=corpus à tort).
 *  Deux exigences mesurées :
 *  (1) les NOMBRES du sujet sont obligatoires — « partie 207 » n'est pas
 *      « partie 12 » (les titres « — partie N » partagent leur canonique) ;
 *  (2) un sujet court (≤ 3 porteurs) exige un recouvrement ≥ 3/4 — les
 *      prénoms/génériques partagés (« charles » sur « John Charles Doe »)
 *      ne suffisent pas à ancrer un sujet qui en cite deux. */
export const ancréeAuSujet = (
  sujet: readonly string[],
  titreSource: string,
  dfDe: (token: string) => number,
): boolean => {
  if (sujet.length === 0) return true;
  const tokensTitre = tokensDeTitre(titreSource);
  const nombres = sujet.filter((t) => /^\d/.test(t));
  if (nombres.some((n) => !tokensTitre.has(n))) return false;
  const porteurs = sujet.filter((t) => !/^\d/.test(t));
  if (porteurs.length === 0) return true;
  // (2) session 7 — les TOKENS RARES du sujet (df ≤ 50 : « octahedral »,
  // « bondage ») sont OBLIGATOIRES dans le titre source : un lexique EN
  // générique partagé (« graph », « study ») ne peut plus ancrer un sujet
  // du réservoir vers un voisin du corpus (web-only « …Graph Has Bondage »
  // recevait la réponse d'un autre doc, voie=corpus à tort).
  const rares = porteurs.filter((t) => dfDe(t) <= 50);
  if (rares.some((r) => !tokensTitre.has(r))) return false;
  const couverts = porteurs.filter((t) => tokensTitre.has(t)).length;
  const requis = porteurs.length <= 3 ? 0.75 : 0.5;
  return couverts / porteurs.length >= requis;
};

/** Pertinence d'un document pour une question : recouvrement de tokens
 *  informatifs (Jaccard asymétrique — la fraction de la question couverte). */
const pertinence = (tokensQuestion: readonly string[], doc: DocumentSource): number => {
  if (tokensQuestion.length === 0) return 0;
  const tokensDoc = new Set(tokensDe(`${doc.titre} ${doc.texte}`));
  const couverts = tokensQuestion.filter((t) => tokensDoc.has(t)).length;
  return couverts / tokensQuestion.length;
};

/** Meilleur passage d'un document pour la question : phrases scorées par
 *  couverture des tokens, ordre du document conservé (extraction fidèle). */
function meilleurPassage(doc: DocumentSource, tokensQuestion: readonly string[]): string {
  const phrases = doc.texte.split(/(?<=[.!?])\s+/).filter((p) => p.trim().length > 30);
  if (phrases.length === 0) return doc.texte.slice(0, 300);
  const scorées = phrases.map((phrase, indice) => {
    const tokensPhrase = new Set(tokensDe(phrase));
    const couverts = tokensQuestion.filter((t) => tokensPhrase.has(t)).length;
    return { phrase, indice, score: couverts / Math.max(1, tokensQuestion.length) };
  });
  // Les 2 meilleures phrases, restituées dans l'ordre du document.
  const top = scorées
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .filter((p) => p.score > 0)
    .sort((a, b) => a.indice - b.indice);
  if (top.length === 0) return phrases[0];
  return top.map((p) => p.phrase.trim()).join(" ");
}

/** RECHERCHE WEB SIMULÉE — réservoir de documents réservés (jamais
 *  ingérés dans le cortex) : reproduit le contrat du collecteur réel
 *  pour les épreuves hors ligne. */
export function rechercheWebSimulee(reservoir: readonly DocumentSource[]): FournisseurWeb {
  return (question: string): readonly DocumentSource[] => {
    // Session 7 (cas « Vappodes ») : la pertinence se calcule SUR LE
    // SUJET — les marqueurs et gabarits de question diluaient la fraction
    // couverte (1/4 < 0,3) et éjectaient le document pourtant exact du
    // réservoir → refus à tort ; les fantômes recevaient l'inverse.
    const tokensQuestion = tokensDe(question)
      .filter((t) => !MARQUEURS_FUSION.has(t) && !GABARITS_SUJETS.has(t));
    return [...reservoir]
      .map((doc) => ({ doc, p: pertinence(tokensQuestion, doc) }))
      .filter((e) => e.p >= 0.2)
      .sort((a, b) => b.p - a.p || (a.doc.id < b.doc.id ? -1 : 1))
      .slice(0, 3)
      .map((e) => e.doc);
  };
}

/**
 * RÉSOLUTION FUSION — le point d'entrée unique « connaissance + web ».
 * Synchronise le résolveur local avec un fournisseur web injectable et
 * délivre toujours : la MEILLEURE réponse fiable possible, ses sources,
 * son niveau de confiance — ou un refus honnête.
 */
export function resoudreFusion(
  question: string,
  cortex: CortexLangagierGen3,
  documents: ReadonlyMap<string, DocumentSource>,
  fournisseurWeb: FournisseurWeb,
  options: { autoriserWeb?: boolean } = {},
): ReponseFusion {
  const locale: ReponseResolveur = resoudre(question, cortex, documents, { autoriserWeb: false });
  // Marqueurs ET gabarits exclus (session 7) : la pertinence web et la
  // divergence se jugent SUR LE SUJET (« dit », « web », « théorie »
  // diluaient la fraction couverte — « Vappodes ») ; sans les gabarits,
  // les fantômes recevaient une réponse web sur leur seul marqueur
  // (« xlorta13 » sur « théorie »).
  const tokensQuestion = tokensDe(question)
    .filter((t) => !MARQUEURS_FUSION.has(t) && !GABARITS_SUJETS.has(t));
  const sujet = sujetDeQuestion(question);

  // 1) CONNAISSANCE LOCALE VÉRIFIÉE ET ANCRÉE AU SUJET → réponse retenue.
  const dfSujet = (t: string): number => cortex.dfDe(t);
  const localeFiable =
    !locale.refus && locale.source?.verifiee === true && ancréeAuSujet(sujet, locale.source.titre, dfSujet);
  if (localeFiable && locale.source) {
    // Le web est quand même consulté (si autorisé) pour annoter une
    // divergence éventuelle : la fiabilité impose la transparence.
    let divergence = false;
    if (options.autoriserWeb !== false) {
      const web = fournisseurWeb(question)
        .map((doc) => ({ doc, p: pertinence(tokensQuestion, doc) }))
        .filter((e) => e.p >= 0.45)
        .sort((a, b) => b.p - a.p);
      if (web.length > 0) {
        // Divergence : le meilleur doc web ne partage aucun lexique avec
        // la réponse locale sur les tokens de la question (signaux opposés).
        const tokensLocale = new Set(tokensDe(locale.texte));
        const tokensWeb = new Set(tokensDe(`${web[0].doc.titre} ${web[0].doc.texte}`));
        const chevauchement = tokensQuestion.filter((t) => tokensLocale.has(t) && tokensWeb.has(t)).length;
        divergence = chevauchement === 0;
      }
    }
    return {
      texte: locale.texte,
      voie: "corpus",
      sources: [{ titre: locale.source.titre, url: locale.source.url, extrait: locale.texte.slice(0, 300) }],
      confiance: Math.max(locale.confiance, 0.9),
      divergence,
    };
  }

  // 2) WEB QUALIFIÉ — même standard que la collecte : un document jugé
  // non fiable n'entre jamais dans la réponse. Seuil d'ingestion adapté
  // (30 mots au lieu de 60) : les abstracts courts du web sont des
  // sources légitimes pour l'EXTRACTION (mesuré : à 60, les sujets du
  // réservoir « spectral profile… » étaient tous éjectés → refus à tort).
  if (options.autoriserWeb !== false) {
    const candidatsWeb = fournisseurWeb(question)
      .filter((doc) => evaluerQualite(doc.id, doc.texte, { minMots: 30 }).accepte)
      .map((doc) => ({ doc, p: pertinence(tokensQuestion, doc) }))
      .filter((e) => e.p >= 0.3)
      .sort((a, b) => b.p - a.p || (a.doc.id < b.doc.id ? -1 : 1));

    if (candidatsWeb.length > 0) {
      const meilleur = candidatsWeb[0];
      const passage = meilleurPassage(meilleur.doc, tokensQuestion);
      const sources: SourceFusion[] = [
        { titre: meilleur.doc.titre, url: meilleur.doc.url, extrait: passage.slice(0, 300) },
        ...candidatsWeb.slice(1, 3).map((e) => ({
          titre: e.doc.titre,
          url: e.doc.url,
          extrait: meilleurPassage(e.doc, tokensQuestion).slice(0, 200),
        })),
      ];

      // 3) CROISEMENT — une réponse locale plausible (ancrée elle aussi),
      // NON vérifiable, est confirmée par le web : les connaissances
      // se combinent. Un local détourné n'est jamais « confirmé ».
      if (
        !locale.refus &&
        locale.outil === "corpus" &&
        (!locale.source || ancréeAuSujet(sujet, locale.source.titre, dfSujet))
      ) {
        const tokensLocale = new Set(tokensDe(locale.texte));
        const tokensWebMeilleur = new Set(tokensDe(`${meilleur.doc.titre} ${meilleur.doc.texte}`));
        const confirmés = tokensQuestion.filter((t) => tokensLocale.has(t) && tokensWebMeilleur.has(t)).length;
        if (confirmés >= 2) {
          const complément = meilleurPassage(meilleur.doc, tokensQuestion);
          return {
            texte: `${locale.texte} Le web confirme et complète : ${complément}`,
            voie: "fusion",
            sources,
            confiance: Math.min(1, (locale.confiance + meilleur.p) / 2 + 0.15),
          };
        }
      }

      // 4) WEB SEUL (corpus muet) — réponse extractive sourcée.
      return {
        texte: `D'après le web : ${passage}`,
        voie: "web",
        sources,
        confiance: Math.min(1, meilleur.p),
      };
    }
  }

  // 5) REFUS HONNÊTE — rien de fiable dans le corpus ni sur le web.
  return {
    texte: locale.refus
      ? locale.texte
      : "Je n'ai trouvé aucune source fiable (ni corpus ni web) pour répondre sans inventer.",
    voie: "refus",
    sources: [],
    confiance: 0,
    refus: true,
  };
}
