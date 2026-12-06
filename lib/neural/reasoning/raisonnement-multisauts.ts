/**
 * RAISONNEMENT MULTI-SAUTS — it.152 (capacité de synthèse au-delà du
 * rappel mono-paire).
 *
 * Doctrine du projet (100 % local, zéro invention) : le raisonnement est
 * un CHAÎNAGE DE FAITS APPRIS — chaque étape du discours provient d'une
 * paire réellement rappelée par le cortex, citée avec son thème. Le
 * module ne génère AUCUN fait : il ORDONNE et RELIE des connaissances
 * existantes pour répondre à des questions de synthèse (« comment… »,
 * « pourquoi… », « comparer… », « quelle architecture pour… ») qui
 * exigent la mise en commun de plusieurs sources.
 *
 * Différence avec composerDiscours (it.148) : celui-ci tisse un discours
 * fluidifié ; le raisonnement multi-sauts produit un DÉROULÉ ÉTAPE PAR
 * ÉTAPE (1. 2. 3.) avec le rôle de chaque source et une traçabilité
 * explicite — adapté aux questions procédurales/architecturales.
 *
 * Module PUR — aucune dépendance Node. Testé par
 * lib/neural/evaluation/eval-raisonnement-devweb.test.ts.
 */

/** Source rappelée par le cortex (paire passant les gardes). */
export interface FaitRappele {
  motif: string;
  reponse: string;
  theme: string;
  /** Score normalisé du rappel (décroissant = plus pertinent). */
  score: number;
}

/** Résultat du chaînage : déroulé étape par étape + traçabilité. */
export interface RaisonnementMultiSauts {
  texte: string;
  /** Nombre de sources DISTINCTES réellement utilisées dans le déroulé. */
  sourcesUtilisees: number;
  /** Thèmes cités, dans l'ordre du déroulé (traçabilité). */
  themesChaines: string[];
}

/** Questions de SYNTHÈSE qui justifient un chaînage multi-sauts. */
const MARQUEURS_SYNTHESE =
  /\b(comment|pourquoi|compare|comparer|quelle(s)? (architecture|approche|strategie|stratégie|solution|base de donnees|base de données)|quels (sont|outils|éléments)|ameliorer|améliorer|construire|creer|créer|structurer|mettre en place|resoudre|résoudre|choisir|planifier)\b/i;

/** Indices de discours à écarter (paires de dialogue, pas des faits). */
const THEMES_NON_FACTUELS = /^vocation:|salutation|identite|politesse|blague/i;

/** STOPWORDS du filtre de PERTINENCE (it.153) : un candidat doit partager
 *  au moins un token SUBSTANTIF avec la question — sinon il est du bruit
 *  (mesure : un panorama « datasets publics pour agriculture » était
 *  chaîné dans une question de vente d'outillage parce qu'il ne partageait
 *  que des mots vides — qualité du déroulé dégradée). */
const STOPWORDS_PERTINENCE = new Set([
  "cest", "est", "quoi", "comment", "pourquoi", "quelle", "quels", "quel",
  "pour", "les", "un", "une", "des", "de", "du", "et", "ou",
  "dans", "sur", "avec", "aux", "que", "qui", "sont", "datasets",
  "publics", "public", "dataset", "données", "donnee", "donnees", "tout",
  "plus", "bien", "faire", "cette", "elle", "nous", "vous", "cette",
  // Vocabulaire générique des catalogues de datasets (présent dans TOUTES
  // les réponses awesomedata — aucun pouvoir discriminant) :
  "catalogue", "awesomedata", "jeux", "référence", "référencé", "référencée",
]);

function tokensSubstantifs(texte: string): Set<string> {
  return new Set(
    (texte.toLowerCase().match(/[a-zà-öø-ÿ0-9]+/g) ?? []).filter(
      (t) => t.length >= 3 && !STOPWORDS_PERTINENCE.has(t),
    ),
  );
}

/**
 * Chaîne des faits rappelés en un déroulé de raisonnement traçable.
 *
 * @param question question de l'utilisateur (détermine l'ancrage).
 * @param faits paires rappelées par le cortex (≥ 2 pour un vrai chaînage).
 * @returns null si le chaînage n'est pas légitime (< 2 faits distincts ou
 * question non-synthèse) — l'appelant retombe alors sur le compositeur ou
 * le verbatim (comportement inchangé).
 */
export function composerRaisonnementMultiSauts(
  question: string,
  faits: readonly FaitRappele[],
): RaisonnementMultiSauts | null {
  if (faits.length < 2) return null;
  if (!MARQUEURS_SYNTHESE.test(question)) return null;

  // Faits utilisables : réponses substantielles, thèmes factuels.
  const utilisables = faits.filter(
    (f) =>
      f.reponse.trim().length >= 60 &&
      !THEMES_NON_FACTUELS.test(f.theme),
  );
  // Sources distinctes exigées : un chaînage mono-fait est un verbatim
  // habillé — refusé. Les réponses identiques (même fait repris) ne
  // comptent qu'une fois ; un chaînage procédural mono-DOMAINE (3 étapes
  // d'une même architecture) reste légitime — les ÉTAPES diffèrent.
  const reponsesVues = new Set<string>();
  const uniques = utilisables.filter((f) => {
    const cle = f.reponse.slice(0, 80);
    if (reponsesVues.has(cle)) return false;
    reponsesVues.add(cle);
    return true;
  });
  if (uniques.length < 2) return null;

  // FILTRE DE PERTINENCE (it.153) : chaque fait doit partager au moins UN
  // token substantif avec la question — le chaînage ne relie que des
  // connaissances réellement liées à la demande.
  const tokensQuestion = tokensSubstantifs(question);
  const pertinents = uniques.filter((f) => {
    const tokensFait = tokensSubstantifs(`${f.motif} ${f.reponse.slice(0, 120)}`);
    for (const t of tokensQuestion) {
      if (tokensFait.has(t)) return true;
    }
    return false;
  });
  if (pertinents.length < 2) return null;

  // Ordonnancement déterministe : score décroissant, puis thème (stabilité).
  const ordonnes = [...pertinents].sort(
    (a, b) => b.score - a.score || a.theme.localeCompare(b.theme),
  );

  const etapes: string[] = [];
  for (const [i, fait] of ordonnes.entries()) {
    // Chaque étape = le fait APPRIS, présenté comme un pas du raisonnement.
    etapes.push(`${i + 1}. ${fait.reponse.trim()} [source : ${fait.theme}]`);
  }

  const themesChaines = ordonnes.map((f) => f.theme);
  const texte =
    `Voici un raisonnement construit pas à pas à partir de mes connaissances apprises, ` +
    `en réponse à : « ${question.trim()} »\n\n${etapes.join("\n\n")}\n\n` +
    `Chaînage : ${themesChaines.length} domaines de connaissances mis en commun ` +
    `(${themesChaines.join(" → ")}). Chaque étape est une connaissance réellement ` +
    `rappelée — je n'invente rien au-delà de ces sources.`;

  return { texte, sourcesUtilisees: uniques.length, themesChaines };
}
