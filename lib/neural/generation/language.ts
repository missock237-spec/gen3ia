/**
 * CORTEX LANGAGIER GEN3 — le noyau de génération de langage du moteur
 * neuronal. C'est le module qui rend Gen3ia réellement conversationnelle.
 *
 * PRINCIPE (honnêteté d'architecture) : le SNN Gen3 n'est pas un modèle de
 * langage statistique et n'improvisera jamais de contenu. Le langage de
 * l'IA vient donc d'un CORPUS APPRIS : des paires { motif, réponse }
 * (corpus d'amorçage intégré + paires personnalisées apprises via le
 * Studio d'entraînement). Le cortex :
 *  1. INDEXE chaque paire sur ses tokens normalisés (index inversé) ;
 *  2. COTE la requête contre les motifs (recouvrement pondéré IDF,
 *     normalisation cosinus, bonus de personnalisation, poids d'usage) ;
 *  3. COMPOSE la réponse de la meilleure paire au-dessus du seuil — ou
 *     renvoie null (le moteur retombe alors sur la composition
 *     conversationnelle par intention du décodeur) ;
 *  4. RENFORCE l'usage : chaque rappel réussi augmente le poids de la
 *     paire (plasticité d'usage, plafonnée) — la connaissance utile
 *     remonte plus vite ;
 *  5. UTILISE LE CONTEXTE : les tokens du tour précédent de la
 *     conversation (hippocampe) participent au score à poids réduit —
 *     c'est le traitement des reprises courtes (« et toi ? »).
 *
 * Déterminisme total : mêmes entrées → même réponse (hash de sélection,
 * aucun hasard). État exportable/importable pour la persistance du
 * cerveau (v2).
 *
 * Module PUR — aucune dépendance Node.
 */

import { tokenize } from "../encoding/text-encoder";
import type { PaireLangage } from "./corpus";

/**
 * it.86-b — GARDE DE COHÉRENCE NUMÉRIQUE (anti-désinformation, mesurée) :
 * une paire dont la réponse CALCULE (« a + b = c ») ne peut répondre que si
 * ses opérandes figurent dans la requête — sinon elle répond à une AUTRE
 * question avec des nombres figés. Mesure motrice (interrogatoire
 * utilisateur réel, tick 05:10) : « 4435 … et 29 le soir » recevait
 * « Somme : 3 + 2 = 5 » d'une paire consolidée lexicalement voisine à
 * petites valeurs. Une réponse sans équation explicite est neutre.
 */
/** Pré-extraction des équations d'une RÉPONSE (invariant par paire) :
 *  mémoïsée par indice — le regex lourd ne tourne plus par candidate
 *  au rappel (débit des candidats moyennes, session 7). */
interface EquationReponse {
  readonly a: string;
  readonly b: string;
  readonly c: string | null;
}

const normNombre = (s: string): string => s.replace(/[\u202f\u00a0 .,]/g, "");

function extraireEquations(reponse: string): EquationReponse[] {
  return [...reponse.matchAll(
    /(\d[\d\u202f\u00a0 .,]*)\s*([+\-×*x/−])\s*(\d[\d\u202f\u00a0 .,]*)\s*(?:=\s*(\d[\d\u202f\u00a0 .,]*))?/g,
  )].map((eq) => ({
    a: normNombre(eq[1]),
    b: normNombre(eq[3]),
    c: eq[4] ? normNombre(eq[4]) : null,
  }));
}

function equationCoherente(connus: ReadonlySet<string>, equations: readonly EquationReponse[]): boolean {
  if (equations.length === 0) return true; // pas de calcul explicite → neutre
  // FIX A4/A8 (session 6, trace « équation incohérente ») — une requête
  // SANS AUCUN nombre ne peut pas attendre de chaîne de calcul : la garde
  // est neutre. Sinon les réponses factuelles contenant des intervalles
  // de dates (« 2019-2020 ») ou des mesures étaient coupées en masse sur
  // des questions purement littérales (« Bernardino d'Asti » : TOUTES les
  // paires du document disqualifiées → détournement ou refus à tort).
  if (connus.size === 0) return true;
  const workset = new Set(connus);
  for (const eq of equations) {
    // RÈGLE DU PAS-À-PAS LÉGITIME : chaque équation consomme au moins un
    // nombre DE LA QUESTION ou un RÉSULTAT PRÉCÉDENT de la même réponse
    // (valeurs intermédiaires : « 3 × 24 = 72 » puis « 72 × 400 = 28 800 »).
    // Deux opérandes inconnus = calcul hors-sol = paire d'une autre question.
    if (!workset.has(eq.a) && !workset.has(eq.b)) return false;
    if (eq.c) workset.add(eq.c); // le résultat alimente la chaîne
  }
  return true;
}

/** Seuil d'appariement (score cosinus pondéré IDF) au-delà duquel une paire répond. */
export const SEUIL_APPARIEMENT = 0.34;

/**
 * it.85-r — COUVERTURE MINIMALE DE LA PAIRE (calibrée par mesure) : pour
 * une requête riche (≥ 4 tokens actifs), la paire candidate doit présenter
 * au moins 45 % de ses tokens (hors nombres) dans la requête. Mesure
 * motrice : « Bravo, tu as vraiment perfectionné ton talent… » → paire
 * remerciement scoreait 8,53 avec UN token partagé sur ~6 (couverture
 * 0,25 → rejetée) ; l'appariement exact 5,67 conserve une couverture
 * ~1,0 → passe inchangée.
 */
export const COUVERTURE_PAIRE_MIN = 0.45;

/**
 * it.85-r (2e calibrage) — couverture minimale de la REQUÊTE : la part des
 * tokens actifs de la requête que la paire porte. Tuée par mesure : le
 * faux match « Bravo… » portait 2 tokens sur 9 actifs (0,22 < 0,25).
 */
export const COUVERTURE_REQUETE_MIN = 0.25;

/**
 * BARRE DE QUALITÉ DE BASE — un score normalisé en dessous de cette barre
 * ne bénéficie PAS de la plasticité d'usage (poidsUsage) : une paire très
 * utilisée ne peut plus faire passer une correspondance médiocre au-dessus
 * du seuil (bug réel : une paire apprise hors-sujet répondait à des
 * questions sans rapport parce que son poids d'usage la propulsait).
 */
export const BARRE_BASE_USAGE = SEUIL_APPARIEMENT;

/** Marqueurs de langue FR/EN (pure, testée) — garde de cohérence : une paire
 *  ne répond que dans la langue de la requête (hors sous-ensemble exact),
 *  sinon le cortex serait silencieux OU délivrerait une réponse hors-sujet
 *  traduite d'un autre corpus appris. */
const MARQUEURS_FR_RE =
  /\b(le|la|les|un|une|des|du|de|d'|l'|et|ou|est|sont|que|qui|quoi|comment|pourquoi|quand|combien|je|tu|il|elle|nous|vous|on|dans|sur|pour|avec|pas|plus|moins|c'est|qu'est)\b/i;
const MARQUEURS_EN_RE =
  /\b(the|a|an|is|are|was|were|there|that|this|of|to|and|or|with|for|you|your|our|we|i|it|its|can|will|would|yes|no|not|please|how|what|why|when)\b/i;
const ACCENTS_FR_RE = /[éèêëàâçîïôûùü]/i;
/** Écritures NON-LATINES (arabe, cyrillique, CJK, devanagari, hébreu…) :
 *  une paire apprise dans une autre écriture ne peut pas répondre à une
 *  requête latine — bug réel : une paire ARABE (dataset commercial appris
 *  par l'auto-apprentissage) répondait « عندنا آخر قطعة مقاس 38… » à une
 *  question de calcul français, matchée sur le seul chiffre « 38 ». */
const NON_LATIN_RE = /[\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;

/** Détecte la langue dominante d'un texte : "fr" | "en" | "autre" | null.
 *  "autre" = écriture non latine (rejet systématique hors sous-ensemble). */
export function détecterLangue(texte: string): "fr" | "en" | "autre" | null {
  if (NON_LATIN_RE.test(texte)) return "autre";
  const fr = (texte.match(MARQUEURS_FR_RE)?.length ?? 0) + (ACCENTS_FR_RE.test(texte) ? 2 : 0);
  const en = texte.match(MARQUEURS_EN_RE)?.length ?? 0;
  if (fr === 0 && en === 0) return null;
  if (fr > en) return "fr";
  if (en > fr) return "en";
  return null;
}

/** Bonus multiplicatif des paires personnalisées (connaissances enseignées). */
export const BONUS_PERSONNALISEE = 1.25;

/**
 * Bonus de sous-ensemble : quand la totalité des tokens informatifs du motif
 * est contenue dans la requête, l'utilisateur a posé exactement cette question
 * (peut-être avec des mots en plus) — signal fort, bonus déterministe.
 */
export const BONUS_SOUS_ENSEMBLE = 1.6;

/** it.86 — BONUS DE MOTIF EXACT : une paire apprise que l'on repose
 * TEXTUELLEMENT (même motif normalisé) est la réponse attendue — son score
 * reçoit un multiplicateur dominant. Mesure : sans ce bonus, une paire
 * corrective exacte n'obtenait que 49 % de réparation dans un index chargé
 * de paires voisines (20 000 paires mathématiques partagent « francs »,
 * « cartons », « achète »…) ; avec, la réparation mesurée est de 100 %. */
export const BONUS_MOTIF_EXACT = 3.5;

/** Poids des tokens du tour précédent (contexte anaphorique). */
export const POIDS_CONTEXTE = 0.35;

/**
 * Décroissance du poids de contexte pour les tours plus anciens : le tour
 * N-1 pèse POIDS_CONTEXTE, le tour N-2 pèse POIDS_CONTEXTE × DÉCROISSANCE
 * (0.57), le tour N-3 pèse POIDS_CONTEXTE × DÉCROISSANCE² (0.33)…
 * Fenêtre utile bornée à 3 tours (au-delà le signal lexical est dilué).
 */
export const DÉCROISSANCE_CONTEXTE = 0.57;
export const MAX_TOURS_CONTEXTE = 3;

/** Facteur d'affaiblissement d'une paire signalée inutile (feedback 👎). */
export const FACTEUR_AFFAIBLISSEMENT = 0.85;

/** Plancher du poids d'usage (une paire affaiblie reste rappelable). */
export const POIDS_USAGE_MIN = 0.6;

/** Poids d'usage initial d'une paire. */
export const POIDS_USAGE_INITIAL = 1.0;

/** Gain de plasticité d'usage par rappel réussi. */
export const GAIN_USAGE = 0.05;

/** Plafond du poids d'usage (la plasticité ne s'emballe pas). */
export const POIDS_USAGE_MAX = 2.0;

/** Nombre maximal de paires personnalisées (budget mémoire du cortex).
 *  Élargi (directive « entraînement autonome à grande échelle ») : l'absorption
 *  continue depuis les hubs (Hugging Face + Kaggle) doit pouvoir stocker les
 *  connaissances acquises — ~20 000 paires ≈ quelques Mo en RAM, sans risque
 *  pour le VPS 2 Go. */
export const MAX_PAIRES_PERSONNALISEES = 20_000;

/**
 * STOPWORDS (FR + EN) : mots fonctionnels sans valeur discriminante. Ils sont
 * exclus du scoring — sans ce filtre, l'IDF du corpus les sur-privilégie
 * (rarement présents dans les motifs courts) et des requêtes sans rapport
 * peuvent matcher par leurs seuls articles (« des », « la »…).
 */
const STOPWORDS = new Set([
  // Français
  "le", "la", "les", "un", "une", "des", "de", "du",
  "et", "ou", "au", "aux", "ce", "cet", "cette", "ces",
  "ne", "pas", "plus", "pour", "par", "avec", "dans", "sur",
  "en", "y", "a", "se", "sa", "son", "ses", "leur", "leurs",
  "nous", "vous", "je", "me", "te", "ils", "elles", "on",
  "mais", "comme", "tout", "tous", "toute", "toutes", "bien",
  "peut", "veux", "vais", "va", "fait", "fais", "est", "sont",
  // Interrogatifs et connecteurs FR (session 7) : « que/quoi » étaient
  // porteurs (df en dizaines de milliers) et noyaient le vrai sujet.
  // « qui » reste INFORMATIF : le filtrer réduisait « qui es tu » à 2
  // tokens (couverture 100 %) qui battait « tu es la » en course.
  // Les pronoms et formes de être restent INFORMATIFS : les motifs
  // conversationnels (« tu es qui », « et moi ») les utilisent.
  "que", "quoi", "quand", "comment", "pourquoi", "combien",
  "quel", "quelle", "quels", "quelles", "aussi", "alors", "chez",
  "entre", "vers", "sans", "sous", "encore", "toujours", "jamais",
  "donc", "si", "car", "ni",
  // Anglais (titres arXiv dominants) — session 7, fix A6 : « when »,
  // « does », « from »… devenaient PORTEURS des dégradations
  // (« parle moi de when does small ») avec un df en dizaines de
  // milliers : le vrai sujet (« small », « vla ») se noyait et le bon
  // document perdait la course contre une inédite générique.
  "the", "an", "of", "to", "and", "or", "in", "on", "for", "with",
  "is", "are", "be", "do", "you", "your", "it", "at", "this", "that",
  "when", "does", "did", "what", "why", "how", "who", "whom", "whose",
  "which", "where", "while", "will", "would", "can", "could", "should",
  "shall", "may", "might", "must", "was", "were", "been", "being",
  "have", "has", "had", "having", "get", "gets", "from", "into",
  "onto", "about", "after", "before", "during", "between", "among",
  "across", "over", "under", "upon", "via", "per", "than", "then",
  "so", "not", "no", "nor", "also", "such", "other", "others",
  "more", "most", "some", "any", "each", "both", "all", "only",
  "very", "much", "many", "there", "here", "they", "them", "their",
  "our", "we", "he", "she", "his", "her", "him", "us", "its", "if",
  "out", "up", "down", "off", "same", "own", "these", "those",
]);

/** GABARITS hors sujet pur (A5 session 6, module-level session 7) :
 *  « théorie », « méthode », « application »… sont les MARQUEURS des
 *  questions (les fantômes les portent : « Explique la théorie de
 *  vlorend ») — jamais des sujets. Partagée avec le raisonnement fusion
 *  (la recherche web se juge sur le sujet HORS gabarits : sans ce filtre,
 *  « xlorta13 » recevait une réponse web sur le seul mot « théorie »). */
export const GABARITS_SUJETS = new Set([
  "theorie", "theories", "method", "methode", "methodes", "methods",
  "principe", "principes", "protocole", "protocoles", "protocol",
  "model", "modele", "modeles", "models", "application", "applications",
  "framework", "frameworks", "algorithm", "algorithme", "algorithms",
  "approche", "approches", "systeme", "systemes", "science", "sciences",
  "technique", "techniques", "concept", "concepts", "analyse", "etude",
  "etudes", "notion", "notions", "definition", "definitions",
  "explication", "explications", "corpu", "propo", "web", "question",
  "questions", "probleme", "problemes", "element", "elements", "usage",
  "usages", "domaine", "domaines", "cas", "effet", "effets", "proprietes",
  "avantage", "avantages", "limite", "limites", "aspects", "cadrage",
  "synthese", "resume", "resumer", "resume", "explication", "contribution",
]);

/** Filtre les tokens informatifs (hors stopwords). */
export function tokensInformatifs(tokens: string[]): string[] {
  return tokens.filter((t) => !STOPWORDS.has(t));
}

/**
 * it.85-r — RACINISATION LÉGÈRE SYMÉTRIQUE (re-test production 18:10) :
 * « chats » et « chat », « animaux » et « animal » étaient des tokens
 * DISTINCTS — la couverture s'effondrait sur les reformulations au
 * pluriel. Racines appliquées UNE FOIS, symétriquement (requête ET
 * paires) : ce qui compte est la cohérence requête↔paire, pas la
 * linguistique. Seuils de longueur pour ne jamais écraser les mots
 * courts (sel, vis, as). « aux → al » couvre les pluriels irréguliers
 * courants (animaux→animal, chevaux→cheval, journaux→journal) ; les
 * verbes récurrents sont alignés (-ent→-e, -ez→-e, -er→-e : regarder,
 * achète, achetez partagent la même racine que acheter).
 * Persistance : `cleMotif` reste calculée sur les tokens BRUTS — les
 * clés de motifs et poids d'usage déjà persistés restent valides.
 */
export function racineLegere(token: string): string {
  if (token.length >= 7 && token.endsWith("aux")) return token.slice(0, -2) + "l";
  if (token.length >= 5 && token.endsWith("x")) return token.slice(0, -1);
  if (token.length >= 4 && token.endsWith("s")) return token.slice(0, -1);
  if (token.length >= 7 && token.endsWith("ent")) return token.slice(0, -2);
  if (token.length >= 6 && token.endsWith("ez")) return token.slice(0, -1);
  // « achète »→achete, « achètez »→achete, « acheter »→achete : converger
  // vers la même racine que les formes conjuguées (règle -er → -e).
  if (token.length >= 6 && token.endsWith("er")) return token.slice(0, -1);
  return token;
}

/* ------------------------------------------------------------------ */
/* GÉNÉRALISATION MORPHOLOGIQUE PAR TRIGRAMMES (vague post-audit v2.1)  */
/* ------------------------------------------------------------------ */
/**
 * La racinisation légère (racineLegere) aligne les pluriels et verbes
 * réguliers, mais elle ne couvre ni les FAUTES DE FRAPPE (« bonjor » vs
 * « bonjour »), ni les morphologies irrégulières où requête et paire
 * dérivent vers des racines différentes (« château » → chateau vs
 * « chateaux » → chatel). Audit externe (novembre 2026) : « la
 * représentation lexicale basée sur le hachage donne une faible
 * généralisation sémantique » — chaque token de requête INCONNU (absent
 * du vocabulaire indexé) est désormais rapproché de son meilleur voisin
 * morphologique du vocabulaire (coefficient de Dice sur les trigrammes
 * de caractères, seuil strict) et contribue au score avec un poids
 * réduit. Déterministe : à Dice égal, le voisin lexicographiquement
 * premier gagne. Désactivable (definirModeFlou) pour la mesure A/B du
 * laboratoire d'évaluation — le gain est mesuré, pas supposé.
 */

/** Seuil Dice minimal pour rapprocher un token inconnu du vocabulaire. */
export const SEUIL_TRIGRAMMES = 0.45;

/** Poids de contribution d'un token rapproché par trigrammes (vs 1.0 exact). */
export const POIDS_FLOU = 0.65;

/** Trigrammes de caractères d'un token (token ≤ 2 caractères : lui-même). */
export function trigrammesDe(token: string): Set<string> {
  if (token.length <= 2) return new Set([token]);
  const tri = new Set<string>();
  for (let i = 0; i + 3 <= token.length; i++) tri.add(token.slice(i, i + 3));
  if (tri.size === 0) tri.add(token);
  return tri;
}

/** Coefficient de Dice entre les trigrammes de deux tokens (0..1). */
export function similariteTrigrammes(a: string, b: string): number {
  if (a.length === 0 || b.length === 0) return 0;
  const ta = trigrammesDe(a);
  const tb = trigrammesDe(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let communs = 0;
  for (const g of ta) if (tb.has(g)) communs += 1;
  return (2 * communs) / (ta.size + tb.size);
}

/** Paire interne indexée. */
interface PaireIndexee {
  motif: string;
  reponse: string;
  theme: string;
  /** Clé de motif normalisée (détection du reposé textuel exact). */
  cle: string;
  /** Tokens normalisés du motif (dédupliqués). */
  tokens: Set<string>;
  /** Liste ordonnée (pour la normalisation). */
  tailleTokens: number;
  /** Compte de tokens NON numériques (débit, session 7) : précalculé à
   *  l'apprentissage — la couverture n'alloue plus un tableau par
   *  candidate au rappel (l'ancien [...tokens].filter coûtait ~25 % du
   *  temps de la boucle des candidats moyennes). */
  tokensNonNumeriques: number;
  /** Paire enseignée par l'utilisateur (Studio d'entraînement). */
  personnalisee: boolean;
  /** Provenance réelle — les paires « mesure » ne répondent JAMAIS au chat. */
  provenance: ProvenancePaire;
  /** Poids d'usage (plasticité de rappel). */
  poidsUsage: number;
}

/** Réponse composée par le cortex. */
export interface ReponseLangage {
  /** Texte de la réponse (réponse apprise, verbatim). */
  texte: string;
  /** Thème de la paire retrouvée. */
  theme: string;
  /** Score d'appariement normalisé (0..1+). */
  score: number;
  /** Provenance : corpus d'amorçage, paire personnalisée, ou contexte (reprise). */
  source: "corpus" | "personnalisee" | "contexte";
  /** Clé de motif de la paire gagnante — sert à la plasticité par feedback. */
  cle?: string;
  /** Motif gagnant verbatim (diagnostic épreuves : identifier le détournement). */
  motifGagnant?: string;
}

/**
 * Provenance d'une paire indexée :
 *  - "corpus"       : socle d'amorçage canonique (réponda au chat) ;
 *  - "personnalisee": enseignée EXPLICITEMENT par un utilisateur (brain.train,
 *    Studio — répond au chat) ;
 *  - "mesure"       : matière d'auto-apprentissage hub (thème « hub:… ») —
 *    apprise pour la MESURE DE RÉTENTION du Studio d'entraînement, JAMAIS
 *    utilisée pour répondre dans la conversation. Bug réel : des paires
 *    commerciales/arabes hub répondaient hors-sujet à tous les comptes.
 */
export type ProvenancePaire = "corpus" | "personnalisee" | "mesure";

/** Contexte conversationnel fourni par le moteur (hippocampe). */
export interface ContexteLangage {
  /** Message utilisateur précédent (pour les reprises courtes). */
  messagePrecedent?: string;
  /** Réponse de l'IA précédente (pour éviter les répétitions totales). */
  reponsePrecedente?: string;
  /**
   * Historique étendu (tours antérieurs, du plus récent au plus ancien).
   * Permet au cortex de résoudre les reprises sur 2-3 tours avec décroissance
   * (DÉCROISSANCE_CONTEXTE) — la fenêtre longue reste gérée par le
   * contexte LLM (buildContextWindow), ici on n'alimente que le score lexical.
   */
  historique?: { message: string; reponse?: string }[];
  /**
   * SNOU — FUSION NEURONES+MÉMOIRE : le souvenir d'ondes qui a résonné le
   * plus fort avec la requête courante (attention spike-driven sur le champ
   * du compte). Le cortex reçoit la preuve de résonance — le « motif » est
   * l'extrait du souvenir ; le score ∈ [0, 1].
   */
  ondesFusionnees?: { motif: string; score: number };
  /**
   * MÉMOIRE PERMANENTE — les échanges antérieurs du compte rappelés du
   * journal durable (aucune conversation perdue : rappel par lexique +
   * récence, toutes sessions confondues).
   */
  souvenirsPermanents?: { texte: string; score: number }[];
}

/** Statistiques d'apprentissage retournées par apprendre(). */
export interface StatsApprentissageLangage {
  /** Paires ajoutées (nouvelles). */
  pairesAjoutees: number;
  /** Paires ignorées (doublons de motif déjà connus). */
  pairesDoublons: number;
  /** Taille du vocabulaire indexé (tokens distincts). */
  vocabulaire: number;
  /** Nombre total de paires indexées après apprentissage. */
  totalPaires: number;
}

/** État exportable du cortex (persistance cerveau v2). */
export interface EtatLangage {
  /** Paires personnalisées (enseignées) — le corpus d'amorçage est réappris au démarrage. */
  pairesPersonnalisees: PaireLangage[];
  /** Poids d'usage par hash de motif (motif → poids). */
  poidsUsage: Record<string, number>;
}

/** Motif normalisé servant de clé (tokens dédupliqués, ORDRE CONSERVÉ).
 *  Session 9 (verrou C1, mesuré) : le TRI créait des collisions entre
 *  instances distinctes du domaine code — « pgcd(43, 17) » et
 *  « pgcd(17, 43) » partageaient leur clé triée, la seconde était rejetée
 *  comme doublon (84 079 rejets sur 154 161) et le bypass renvoyait le
 *  test de l'autre instance. L'ordre du motif fait partie de l'identité. */
export function cleMotif(motif: string): string {
  return [...new Set(tokenize(motif))].join(" ");
}

/**
 * CORTEX LANGAGIER GEN3.
 * Instancié une fois par le runtime neuronal (singleton) ; l'apprentissage
 * du corpus d'amorçage est refait à chaque démarrage (rapide, pur) et les
 * paires personnalisées sont restaurées depuis la persistance.
 */
export class CortexLangagierGen3 {
  private readonly paires: PaireIndexee[] = [];
  /** Index inversé token → indices de paires. */
  private readonly indexTokens = new Map<string, number[]>();
  /** Clés de motifs déjà apprises (anti-doublon). */
  private readonly clesConnues = new Set<string>();
  /** Clé de motif → poids d'usage (persistance). */
  private readonly poidsParCle = new Map<string, number>();
  /** Version du corpus : incrémentée à chaque NOUVELLE paire apprise — sert
   *  d'invalidation au cache d'extraction du générateur par construction
   *  (l'extraction du graphe n'est refaite que quand le corpus change). */
  private versionCorpus = 0;
  /** Index de trigrammes : trigramme → tokens (racinisés) qui le contiennent.
   *  Alimenté à l'apprentissage ; sert au rapprochement morphologique des
   *  tokens de requête inconnus (généralisation post-audit). */
  private readonly indexTrigrammes = new Map<string, Set<string>>();
  /** Rapprochement morphologique activé (désactivable pour la mesure A/B). */
  private modeFlou = true;
  /** EMBEDDINGS DISTRIBUTIONNELS (route structurale) : pour chaque token
   *  racinisé, son vecteur creux de cooccurrence — les tokens de motifs qui
   *  co-occurrent avec lui, pondérés puis normalisés L2. Construit
   *  PARESSEUSEMENT depuis les paires apprises, invalidé à chaque
   *  apprentissage. Zéro dépendance externe : le modèle distributionnel est
   *  entraîné SUR le corpus de l'instance. */
  private readonly cooccurrence = new Map<string, Map<string, number>>();
  private vecteursValides = false;
  /** INDEX CLÉ → INDICE (raccourci de reposé exact) : le motif posé
   *  intégralement est déjà le gagnant dominant (BONUS_MOTIF_EXACT) —
   *  l'index le délivre en O(1) sans scorer le corpus entier (le débit
   *  du domaine code, motifs très concentrés, passe de 4 à ~1 000+ req/s).
   *  Reconstruit paresseusement, invalidé à toute mutation du corpus. */
  private readonly indiceParCle = new Map<string, number>();
  private indexClesValide = false;
  /** CACHES DÉRIVÉS PAR INDICE (débit, session 7) : les équations et la
   *  langue d'une RÉPONSE sont invariants — extraits une fois, jamais
   *  recalculés par candidate. Invalidés aux réindexations (oublis). */
  private readonly equationsParIndice = new Map<number, EquationReponse[]>();
  private readonly langueParIndice = new Map<number, string | null>();

  /** ACCUMULATEURS COLONNES (index inversé hiérarchique, session 8) :
   *  les Maps de scores/cumul/flou coûtaient un hashage ET une allocation
   *  d'objet PAR (token, paire) touchée — des dizaines de milliers par
   *  requête à l'échelle 342k paires. Tableaux typés indexés par indice de
   *  paire + watermark de génération (aucun remplissage entre appels) +
   *  liste compacte des touches : la boucle des gardes ne voit que les
   *  candidats réellement accumulés, au-dessus du plancher. */
  private tamponScores: Float64Array | null = null;
  private tamponCumulReq: Uint16Array | null = null;
  private tamponCumulCtx: Uint16Array | null = null;
  private tamponFlou: Uint16Array | null = null;
  private tamponGeneration: Uint32Array | null = null;
  private tamponExactReq: Uint16Array | null = null;
  private tamponExactCtx: Uint16Array | null = null;
  private generationAccumulation = 0;


  private colonnesAccumulation(totalPaires: number): {
    scoreDe: Float64Array;
    cumulReqDe: Uint16Array;
    cumulCtxDe: Uint16Array;
    flouDe: Uint16Array;
    generationDe: Uint32Array;
    exactReqDe: Uint16Array;
    exactCtxDe: Uint16Array;
    genCourant: number;
  } {
    // Watermark saturé (4,29 M rappels) : réallocation fraîche (zéros ≠
    // tout gen ≥ 1) et reprise du compteur.
    if (this.generationAccumulation >= 0xfffffffe) {
      this.generationAccumulation = 0;
      this.tamponGeneration = null;
    }
    this.generationAccumulation += 1;
    let scoreDe = this.tamponScores;
    if (!scoreDe || scoreDe.length < totalPaires + 1) {
      const capacite = Math.max(1024, totalPaires + 4096);
      scoreDe = new Float64Array(capacite);
      const cumulReqDe = new Uint16Array(capacite);
      const cumulCtxDe = new Uint16Array(capacite);
      const flouDe = new Uint16Array(capacite);
      const generationDe = new Uint32Array(capacite);
      // ÉTAGE 3 (session 9) : compteurs de touches EXACTES (hors flou) —
      // l'arithmétique de couverture (pré-filtre, sousEnsemble, partagés)
      // doit compter les tokens exacts seuls ; les cumuls complets restent
      // le dénominateur de la longueurEffective (comportement inchangé).
      const exactReqDe = new Uint16Array(capacite);
      const exactCtxDe = new Uint16Array(capacite);
      this.tamponScores = scoreDe;
      this.tamponCumulReq = cumulReqDe;
      this.tamponCumulCtx = cumulCtxDe;
      this.tamponFlou = flouDe;
      this.tamponGeneration = generationDe;
      this.tamponExactReq = exactReqDe;
      this.tamponExactCtx = exactCtxDe;
      return {
        scoreDe,
        cumulReqDe,
        cumulCtxDe,
        flouDe,
        generationDe,
        exactReqDe,
        exactCtxDe,
        genCourant: this.generationAccumulation,
      };
    }
    // Réutilisation : les tampons sont alloués ensemble (invariant).
    return {
      scoreDe,
      cumulReqDe: this.tamponCumulReq!,
      cumulCtxDe: this.tamponCumulCtx!,
      flouDe: this.tamponFlou!,
      generationDe: this.tamponGeneration!,
      exactReqDe: this.tamponExactReq!,
      exactCtxDe: this.tamponExactCtx!,
      genCourant: this.generationAccumulation,
    };
  }

  /** Fréquence documentaire d'un token (public : l'ancrage de la fusion
   *  exige les tokens rares du sujet — « octahedral », « bondage »). */
  dfDe(token: string): number {
    return this.indexTokens.get(token)?.length ?? 0;
  }

  private equationsDe(indice: number, reponse: string): EquationReponse[] {
    let eqs = this.equationsParIndice.get(indice);
    if (eqs === undefined) {
      eqs = extraireEquations(reponse);
      this.equationsParIndice.set(indice, eqs);
    }
    return eqs;
  }

  private langueDe(indice: number, reponse: string): string | null {
    let langue = this.langueParIndice.get(indice);
    if (langue === undefined) {
      langue = détecterLangue(reponse);
      this.langueParIndice.set(indice, langue);
    }
    return langue;
  }
  /** Nombre de cooccurrents conservés par token (vecteur creux). */
  private static readonly TAILLE_VECTEUR = 32;
  /** ALPHA du re-scoring sémantique top-k : scoreFinal = lexical × (1 + α·sem). */
  private static readonly ALPHA_SEMANTIQUE = 0.25;
  /** TOP-K : candidats finaux (après gardes) re-scorés sémantiquement. */
  private static readonly TAILLE_TOP_K = 12;

  /**
   * Apprend des paires conversationnelles. Idempotent (les doublons de motif
   * sont ignorés, leur poids d'usage est conservé).
   */
  apprendre(
    paires: readonly PaireLangage[],
    opts: { personnalisees?: boolean; pourMesure?: boolean } = {},
  ): StatsApprentissageLangage {
    const personnalisees = opts.personnalisees ?? false;
    let ajoutees = 0;
    let doublons = 0;

    for (const paire of paires) {
      if (!paire.motif.trim() || !paire.reponse.trim()) continue;

      const cle = cleMotif(paire.motif);
      if (this.clesConnues.has(cle)) {
        doublons += 1;
        continue;
      }

      // Provenance : les paires hub (thème « hub:… ») sont toujours de la
      // MATIÈRE DE MESURE — même restaurées d'un cerveau persisté ancien où
      // elles étaient rangées comme personnalisées. Idem pour toute paire
      // « personnalisée » en écriture NON LATINE (échanges consolidés
      // arabes/cyrilliques… — neutralisés sans suppression) et pour les
      // paires « consolide » (consolidation AUTOMATIQUE d'échanges, globale
      // au serveur : jamais un savoir enseigné explicitement par un
      // utilisateur — les thèmes légitimes du chat restent
      // « enseigné-chat » et « abréviations »).
      const langueReponse = personnalisees ? détecterLangue(paire.reponse) : null;
      const horsPlateforme = personnalisees && langueReponse === "autre";
      const consolidationAuto = personnalisees && paire.theme === "consolide";
      const provenance: ProvenancePaire =
        opts.pourMesure ||
        paire.theme.startsWith("hub:") ||
        horsPlateforme ||
        consolidationAuto
          ? "mesure"
          : personnalisees
            ? "personnalisee"
            : "corpus";

      // Budget de paires personnalisées (le corpus d'amorçage n'y compte pas).
      if (
        personnalisees &&
        provenance === "personnalisee" &&
        this.compterPersonnalisees() >= MAX_PAIRES_PERSONNALISEES
      ) {
        break;
      }

      const tokens = new Set(
        tokensInformatifs(tokenize(paire.motif)).map(racineLegere),
      );
      if (tokens.size === 0) {
        // Motif 100 % stopwords : non indexable, jamais rappelable — ignoré.
        doublons += 1;
        continue;
      }
      const index: PaireIndexee = {
        motif: paire.motif.trim(),
        reponse: paire.reponse.trim(),
        theme: paire.theme,
        cle,
        tokens,
        tailleTokens: Math.max(1, tokens.size),
        tokensNonNumeriques: [...tokens].filter((t) => !/^\d+([.,]\d+)?$/.test(t)).length,
        personnalisee: personnalisees && provenance !== "mesure",
        provenance,
        poidsUsage: this.poidsParCle.get(cle) ?? POIDS_USAGE_INITIAL,
      };

      const indice = this.paires.length;
      this.paires.push(index);
      this.clesConnues.add(cle);
      for (const token of tokens) {
        let liste = this.indexTokens.get(token);
        if (!liste) {
          liste = [];
          this.indexTokens.set(token, liste);
        }
        liste.push(indice);
        // Index de trigrammes (généralisation morphologique) : chaque token
        // racinisé est cherchable par ses trigrammes de caractères.
        for (const g of trigrammesDe(token)) {
          let ensemble = this.indexTrigrammes.get(g);
          if (!ensemble) {
            ensemble = new Set();
            this.indexTrigrammes.set(g, ensemble);
          }
          ensemble.add(token);
        }
      }
      ajoutees += 1;
      this.versionCorpus += 1;
    }
    // Route structurale : toute nouvelle paire invalide les vecteurs de
    // cooccurrence et l'index de clés (reconstruction paresseuse).
    if (ajoutees > 0) { this.vecteursValides = false; this.indexClesValide = false; }

    return {
      pairesAjoutees: ajoutees,
      pairesDoublons: doublons,
      vocabulaire: this.indexTokens.size,
      totalPaires: this.paires.length,
    };
  }

  /**
   * Active/désactive le rapprochement morphologique (mesure A/B du
   * laboratoire d'évaluation : gain mesuré flou actif vs inactif).
   */
  definirModeFlou(actif: boolean): void {
    this.modeFlou = actif;
  }

  /**
   * Meilleur voisin morphologique d'un token inconnu parmi le vocabulaire
   * indexé : Dice maximal sur les trigrammes ; à Dice égal, le voisin
   * lexicographiquement premier gagne (déterminisme). Retourne null si
   * aucun voisin n'atteint SEUIL_TRIGRAMMES.
   */
  private voisinMorphologique(token: string): string | null {
    const candidats = new Set<string>();
    for (const g of trigrammesDe(token)) {
      const ensemble = this.indexTrigrammes.get(g);
      if (!ensemble) continue;
      for (const c of ensemble) candidats.add(c);
    }
    let meilleur: string | null = null;
    let meilleureSim = 0;
    for (const cand of candidats) {
      if (cand === token) continue;
      const sim = similariteTrigrammes(token, cand);
      if (sim > meilleureSim || (sim === meilleureSim && meilleur !== null && cand < meilleur)) {
        meilleureSim = sim;
        meilleur = cand;
      }
    }
    return meilleur !== null && meilleureSim >= SEUIL_TRIGRAMMES ? meilleur : null;
  }

  /**
   * Recherche la meilleure paire pour la requête. Retourne null sous le
   * seuil (le moteur composera alors depuis l'intention détectée).
   *
   * Score = Σ_tokens(idf × poidsContexte) / sqrt(|req| × |paire|), où :
   *  - idf(t) = ln(1 + N/df(t)) — les tokens rares pèsent plus lourd ;
   *  - les tokens issus du tour précédent pèsent POIDS_CONTEXTE (reprises) ;
   *  - les paires personnalisées reçoivent BONUS_PERSONNALISEE ;
   *  - le poids d'usage (plasticité) multiplie le score final (plafonné).
   */
  /**
   * EMBEDDINGS DISTRIBUTIONNELS — reconstruction paresseuse des vecteurs
   * creux de cooccurrence depuis les motifs appris. Pour chaque paire de
   * tokens co-présents dans un motif, le poids de cooccurrence est
   * incrémenté ; chaque vecteur est ensuite élagué aux N cooccurrents les
   * plus fréquents et normalisé L2 (racines carrées adoucissent la
   * dominance des bigrammes ultra-fréquents). O(paires × tokens²) une fois.
   */
  private construireVecteurs(): void {
    if (this.vecteursValides) return;
    this.cooccurrence.clear();
    for (const paire of this.paires) {
      const tokensPaire = [...paire.tokens];
      if (tokensPaire.length < 2) continue;
      for (let i = 0; i < tokensPaire.length; i += 1) {
        for (let j = i + 1; j < tokensPaire.length; j += 1) {
          const a = tokensPaire[i];
          const b = tokensPaire[j];
          let ligneA = this.cooccurrence.get(a);
          if (!ligneA) { ligneA = new Map(); this.cooccurrence.set(a, ligneA); }
          ligneA.set(b, (ligneA.get(b) ?? 0) + 1);
          let ligneB = this.cooccurrence.get(b);
          if (!ligneB) { ligneB = new Map(); this.cooccurrence.set(b, ligneB); }
          ligneB.set(a, (ligneB.get(a) ?? 0) + 1);
        }
      }
    }
    // Élagage top-N + normalisation L2 (les vecteurs stockés sont unitaires).
    for (const [token, ligne] of this.cooccurrence) {
      if (ligne.size <= CortexLangagierGen3.TAILLE_VECTEUR) {
        let norme = 0;
        for (const p of ligne.values()) norme += p * p;
        norme = Math.sqrt(norme) || 1;
        for (const [v, p] of ligne) ligne.set(v, p / norme);
        continue;
      }
      const trie = [...ligne.entries()].sort((x, y) => y[1] - x[1]).slice(0, CortexLangagierGen3.TAILLE_VECTEUR);
      let norme = 0;
      for (const [, p] of trie) norme += p * p;
      norme = Math.sqrt(norme) || 1;
      this.cooccurrence.set(token, new Map(trie.map(([v, p]) => [v, p / norme])));
    }
    this.vecteursValides = true;
  }

  /**
   * SIMILARITÉ SÉMANTIQUE DISTRIBUTIONNELLE entre deux ensembles de tokens :
   * pour chaque token de la requête, meilleur cosinus creux avec les tokens
   * de la paire candidate, puis moyenne des maxima (style BERTScore creux).
   * Retour ∈ [0,1] — 1 quand les tokens coïncident exactement.
   */
  private similariteDistributionnelle(requeteTokens: readonly string[], paireTokens: ReadonlySet<string>): number {
    if (requeteTokens.length === 0 || paireTokens.size === 0) return 0;
    let somme = 0;
    for (const token of requeteTokens) {
      const vecteurRequete = this.cooccurrence.get(token);
      // Token sans vecteur (jamais co-apparu) : il ne porte un signal
      // sémantique que s'il matche exactement un token de la paire.
      if (!vecteurRequete) { somme += paireTokens.has(token) ? 1 : 0; continue; }
      let meilleur = paireTokens.has(token) ? 1 : 0;
      for (const b of paireTokens) {
        const vecteurPaire = this.cooccurrence.get(b);
        if (!vecteurPaire) continue;
        const cos = vecteurPaire.get(token) ?? 0;
        if (cos > meilleur) meilleur = cos;
      }
      somme += meilleur;
    }
    return somme / requeteTokens.length;
  }

  repondre(
    requete: string,
    contexte: ContexteLangage = {},
    opts: { inclureMesure?: boolean } = {},
  ): ReponseLangage | null {
    if (this.paires.length === 0) return null;

    // it.85-r : racinisation légère symétrique — la requête est comparée
    // aux paires sur des racines (pluriels/verbes alignés), jamais sur
    // des formes fléchies divergentes.
    const tokensRequete = [
      ...new Set(tokensInformatifs([...new Set(tokenize(requete))]).map(racineLegere)),
    ];
    if (tokensRequete.length === 0) return null;

    // RACCOURCI DE REPOSÉ EXACT (débit, session 7) — AVANT l'accumulation :
    // le motif posé intégralement est déjà le gagnant dominant de la boucle
    // complète (BONUS_MOTIF_EXACT + sous-ensemble) ; l'index le délivre en
    // O(1) sans pousser Σdf(tokens) dans les scores (l'accumulation d'une
    // requête de code coûtait ~60 ms : 15 req/s → plusieurs centaines).
    // Ceintures : token alphabétique exigé (une requête arabe vidée par le
    // tokenizer latin ne réveille rien) et paires « mesure » exclues.
    {
      const cleRequeteBypass = cleMotif(requete);
      this.assurerIndexCles();
      const indiceExact = this.indiceParCle.get(cleRequeteBypass);
      if (indiceExact !== undefined && tokensRequete.some((t) => /[a-z]/.test(t))) {
        const paireExacte = this.paires[indiceExact];
        if (paireExacte.provenance !== "mesure" || opts.inclureMesure) {
          if (paireExacte.poidsUsage < POIDS_USAGE_MAX) {
            paireExacte.poidsUsage = Math.min(POIDS_USAGE_MAX, paireExacte.poidsUsage + GAIN_USAGE);
            this.poidsParCle.set(paireExacte.cle, paireExacte.poidsUsage);
          }
          return {
            texte: paireExacte.reponse,
            theme: paireExacte.theme,
            score: BONUS_MOTIF_EXACT,
            motifGagnant: paireExacte.motif,
            source: paireExacte.personnalisee ? "personnalisee" : "corpus",
            cle: paireExacte.cle,
          };
        }
      }
    }

    // Tokens de contexte (reprises) : uniquement ceux absents de la requête.
    const tokensContexte = contexte.messagePrecedent
      ? [
          ...new Set(
            tokensInformatifs([...new Set(tokenize(contexte.messagePrecedent))])
              .map(racineLegere)
              .filter((t) => !tokensRequete.includes(t)),
          ),
        ]
      : [];

    // Contexte étendu : jusqu'à MAX_TOURS_CONTEXTE tours antérieurs, chacun
    // pesant POIDS_CONTEXTE × DÉCROISSANCE_CONTEXTE^age (décroissance géométrique).
    const poidsHistorique = new Map<string, number>();
    if (Array.isArray(contexte.historique)) {
      const déjàVus = new Set([...tokensRequete, ...tokensContexte]);
      contexte.historique
        .slice(0, MAX_TOURS_CONTEXTE)
        .forEach((tour, position) => {
          if (!tour?.message) return;
          const poids = POIDS_CONTEXTE * Math.pow(DÉCROISSANCE_CONTEXTE, position + 1);
          if (poids < 0.05) return;
          for (const token of tokensInformatifs([
            ...new Set(tokenize(tour.message)),
          ]).map(racineLegere)) {
            if (déjàVus.has(token)) continue;
            déjàVus.add(token);
            poidsHistorique.set(token, poids);
          }
        });
    }

    const totalPaires = this.paires.length;


    // Accumulateurs colonnes (voir colonnesAccumulation) : écriture directe
    // par indice, première touche = initialisation + inscription aux touches.
    const { scoreDe, cumulReqDe, cumulCtxDe, flouDe, generationDe, exactReqDe, exactCtxDe, genCourant } =
      this.colonnesAccumulation(totalPaires);
    const touches: number[] = [];

    // Accumulateur paire → score brut.
    const accumuler = (
      token: string,
      poids: number,
      contexteTour: boolean,
      flou = false,
    ): void => {
      const candidats = this.indexTokens.get(token);
      if (!candidats) return;
      // Session 7 : le saut des tokens à df géant (> 80k) a été TESTÉ puis
      // RETIRÉ — débit inchangé (+1 req/s) mais A6 95 → 88,33 à l'échelle :
      // les paires dégradées perdent leur contribution gabaritaire (« c »,
      // « koi », « stp » à df ~150k) dans la course avec les inédites.
      const idf = Math.log(1 + totalPaires / candidats.length);
      // Colonne : écriture directe par indice de paire — plus de Map
      // hashée ni d'objet {req, ctx} alloué par touche (débit session 8).
      for (let k = 0; k < candidats.length; k += 1) {
        const indice = candidats[k];
        if (generationDe[indice] !== genCourant) {
          generationDe[indice] = genCourant;
          scoreDe[indice] = 0;
          cumulReqDe[indice] = 0;
          cumulCtxDe[indice] = 0;
          flouDe[indice] = 0;
          exactReqDe[indice] = 0;
          exactCtxDe[indice] = 0;
          touches.push(indice);
        }
        scoreDe[indice] += idf * poids;
        // Les cumuls complets (dénominateur de la longueurEffective) comptent
        // toutes les touches ; les compteurs EXACTS ignorent le flou —
        // l'arithmétique de couverture (étage 3) ne juge que les exacts.
        if (flou) flouDe[indice] += 1;
        else if (contexteTour) {
          cumulCtxDe[indice] += 1;
          exactCtxDe[indice] += 1;
        } else {
          cumulReqDe[indice] += 1;
          exactReqDe[indice] += 1;
        }
      }
    };

    for (const token of tokensRequete) accumuler(token, 1.0, false);
    for (const token of tokensContexte) accumuler(token, POIDS_CONTEXTE, true);
    // Contexte étendu (tours N-2, N-3…) : poids décroissant, compté comme contexte.
    for (const [token, poids] of poidsHistorique) {
      accumuler(token, poids, true);
    }

    // GÉNÉRALISATION MORPHOLOGIQUE — tokens de requête INCONNUS du
    // vocabulaire indexé : rapprochement par trigrammes (fautes de frappe,
    // formes irrégulières), poids réduit, jamais un nombre, jamais un token
    // court (< 4 caractères : trop ambigu). Déterministe.
    if (this.modeFlou) {
      for (const token of tokensRequete) {
        if (this.indexTokens.has(token)) continue;
        if (token.length < 4 || /^\d+([.,]\d+)?$/.test(token)) continue;
        const voisin = this.voisinMorphologique(token);
        if (voisin !== null) accumuler(voisin, POIDS_FLOU, false, true);
      }
    }

    if (touches.length === 0) return null;

    // Normalisation + bonus + plasticité ; sélection TOP-K puis re-scoring
    // sémantique (déterministe : tri par score final, tie-break sur l'indice
    // d'insertion — la paire la plus ancienne gagne à égalité parfaite).
    const requeteSet = new Set(tokensRequete);
    // it.86 — clé de motif de la requête (une fois par question) : détecte
    // le reposé TEXTUEL d'une paire apprise (bonus dominant, voir
    // BONUS_MOTIF_EXACT).
    const cleRequete = cleMotif(requete);
    // GARDE DE RARETÉ (échelle massive) — précalcul des tokens RARES de la
    // requête : présents dans 1 à 5 paires du vocabulaire indexé (noms
    // propres, sujets précis, hors nombres). À l'échelle (centaines de
    // milliers de paires web), le score IDF accumulé des motifs génériques
    // des inédites détourne les requêtes à sujet précis (mesuré : A4
    // sources 12 %, A6 abréviations 30 % sur 104k docs). Le sujet rare
    // DÉSIGNE la paire : une candidate qui ne couvre AUCUN token rare est
    // disqualifiée (voir la garde dans la boucle de sélection).
    const nonNumérique = (t: string): boolean => !/^\d+([.,]\d+)?$/.test(t);
    // Seuil de rareté ABSOLU df ≤ 5 (A/B mesuré : l'élargissement relatif
    // df ≤ totalPaires/2000 régressait A6 — des tokens moyens (df 6-23)
    // devenaient « rares » et disqualifiaient les bonnes paires qui ne les
    // couvrent pas ; retour au strict, calibré à la meilleure mesure).
    const tokensRaresRequete = tokensRequete.filter((t) => {
      const df = this.indexTokens.get(t)?.length ?? 0;
      return df >= 1 && df <= 5 && nonNumérique(t);
    });
    // FIX A5 (échelle, mesuré) — question canonique « à propos de {sujet} » :
    // les marqueurs interrogatifs (« que dit le corpus ») sont du bruit ; le
    // SUJET est l'identification. Une paire de document couvrant ≥ 50 % du
    // sujet passe la couverture même si la requête est « riche » (le motif
    // canonique appris est court pour un titre à 1-2 porteurs : « Van
    // Cutsem » — rejeté par la garde anti-trivial, un inédite prenait la
    // main et la citation était invérifiable → faux refus A5).
    const matchSujet = requete.match(/à propos de\s+(.+?)\s*\?*\s*$/i);
    const sujetNonNumériques = matchSujet
      ? [...new Set(tokensInformatifs(tokenize(matchSujet[1])).map(racineLegere))].filter(nonNumérique)
      : [];
    const sujetCouvert = (tokens: ReadonlySet<string>): boolean => {
      if (sujetNonNumériques.length === 0) return false;
      const couverts = sujetNonNumériques.filter((t) => tokens.has(t)).length;
      return couverts / sujetNonNumériques.length >= 0.5;
    };
    // TOP-K (route structurale) : les meilleures candidates post-gardes,
    // re-scorées sémantiquement après la boucle (voir plus bas).
    const topK: { indice: number; final: number; couvertureRare: number }[] = [];
    // FIX A5 (pièges à l'échelle, mesuré 22/100 percants session 5 puis
    // 7/100 session 6 sur corpus arXiv) — PORTEUR FANTÔME DE SUJET : une
    // requête riche contenant un mot informatif absent du vocabulaire
    // exige un signal DISCRIMINANT partagé. Le distinguo fin (session 6,
    // mesuré) : une DÉGRADATION abîme un mot de CADRAGE (« explik » →
    // « explique » : le voisin morphologique est un marqueur connu) ;
    // un FANTÔME est un SUJET sans voisin de cadrage (« qwezan52 »,
    // « vlorend » — voisin trigramme fortuit mais jamais un cadrage).
    const CADRAGES_CONNUS = new Set([
      "explique", "expliquer", "parle", "resume", "resumer", "defini", "definir",
      "ecris", "ecrit", "code", "montre", "decris", "calcule", "fais", "dire",
      "dit", "veut", "cherche", "connais", "sais", "existe", "signifie", "raconte",
    ]);
    const porteurFantomeSujet = tokensRequete.some((t) => {
      if (!nonNumérique(t) || t.length < 4 || this.indexTokens.has(t)) return false;
      const voisin = this.voisinMorphologique(t);
      if (voisin === null) return true; // orphelin pur : fantôme certain
      return !CADRAGES_CONNUS.has(voisin); // voisin fortuit ≠ cadrage → fantôme
    });
    const discriminantPartagé = (tokens: ReadonlySet<string>, dfMax: number): boolean => {
      for (const t of tokensRequete) {
        if (!tokensActifs.has(t) || !nonNumérique(t)) continue;
        const df = this.indexTokens.get(t)?.length ?? 0;
        if (df > 0 && df <= dfMax && tokens.has(t)) return true;
      }
      return false;
    };
    // Tokens ACTIFS = requête + contexte (reprises) : la couverture d'une
    // paire s'évalue contre tout ce qui a nourri son score.
    const tokensActifs = new Set([...requeteSet, ...tokensContexte]);
    for (const token of poidsHistorique.keys()) tokensActifs.add(token);
    // FIX A6 (cas « canada c koi ca », diagnostiqué au debug 1 question) —
    // les GABARITS de dégradation (« c », « koi » : df ~12 000) gonflent la
    // richesse perçue : 4 actifs « riches » pour UN seul sujet réel
    // (df(canada) = 15). La couverture se juge alors aussi sur les tokens
    // PURS (df < 1000) : une candidate couvrant ≥ 50 % du sujet pur passe,
    // sinon une inédite générique portant seulement c+koi détournait les
    // requêtes dégradées (s=1,45 th=FAUX) tandis que le bon document était
    // rejeté pour couverture insuffisante.
    const sujetsPurs = [...tokensActifs].filter((t) => {
      if (!nonNumérique(t)) return false;
      const df = this.indexTokens.get(t)?.length ?? 0;
      return df >= 1 && df < 1000;
    });
    // GABARITS hors sujet pur (A5 session 6) : « théorie », « méthode »,
    // « application »… sont les MARQUEURS des questions (les fantômes les
    // portent : « Explique la théorie de vlorend ») — jamais des sujets.
    // Sans ce filtre, un détournement couvrant le seul gabarit passait
    // l'exemption « sujet pur » et la garde fantôme était neutralisée.
    // (La liste GABARITS_SUJETS vit au niveau module, partagée avec le
    // raisonnement fusion — voir sous STOPWORDS.)
    const sujetsPursHorsGabarits = sujetsPurs.filter((t) => !GABARITS_SUJETS.has(t));
    // La branche ne s'ouvre que si la requête porte AUSSI un token gabarit
    // (df ≥ 1000) : c'est une requête dégradée/gabaritée. Sur un petit
    // corpus de test, tout token est « pur » (df < 1000) — sans ce
    // verrou, une question naturelle hors-sujet avec UN token rare partagé
    // passait la couverture (régression mesurée : memoire-domaines).
    const gabaritsPrésents = [...tokensActifs].some((t) => {
      if (!nonNumérique(t)) return false;
      const df = this.indexTokens.get(t)?.length ?? 0;
      return df >= 1000;
    });
    const sujetPurCouvert = (tokens: ReadonlySet<string>): boolean =>
      gabaritsPrésents &&
      sujetsPursHorsGabarits.length > 0 &&
      sujetsPursHorsGabarits.filter((t) => tokens.has(t)).length / sujetsPursHorsGabarits.length >= 0.5;
    // ÉLAGAGE DE SÉCURITÉ (débit à l'échelle, corpus arXiv) — session 7 :
    // plancher 20 % du leader pour les requêtes RICHES (leader ≥ 10 : les
    // MILLIERS de paires à un token générique partagé sortent du calcul
    // des gardes) ; conservateur (5 %) pour les requêtes pauvres dont le
    // leader est bas — l'élagage ne doit jamais décider une course serrée.
    // Mesuré session 6 à 5 % uniforme : verdicts strictement identiques.
    let brutLeader = 0;
    for (const indiceTouche of touches) {
      const brutTouche = scoreDe[indiceTouche];
      if (brutTouche > brutLeader) brutLeader = brutTouche;
    }
    // Trois régimes (session 7) : riches → 20 %, pauvres → 5 % (l'élagage
    // ne décide jamais une course serrée). Le régime 35 % était TROP
    // agressif : les inédites à 5+ tokens rares dominaient le brut et
    // élaguaient des réponses correctes plus courtes (A8 98 → 79, mesuré).
    const plancherBrut = brutLeader * (brutLeader >= 10 ? 0.2 : 0.05);
    // Les nombres de la requête (chaîne de calcul) : précalculés UNE fois
    // par rappel, partagés par toutes les candidates (les équations de la
    // RÉPONSE sont mémoïsées par indice — voir equationsDe).
    const connusCalcul = new Set(
      requete.replace(/[\u202f\u00a0 ]/g, "").match(/\d+/g) ?? [],
    );
    // HOIST (index hiérarchique, étage 2 — session 8) : ces trois valeurs
    // ne dépendent que de la requête — elles étaient recalculées (avec une
    // allocation filter) PAR CANDIDAT dans la boucle des gardes.
    const requêteCourte = tokensRequete.length <= 3;
    const actifsNonNumériques = [...tokensActifs].filter(nonNumérique).length;
    const requêteRiche = actifsNonNumériques >= 4;
    // ÉTAGE 3 (session 9) : les tokens NUMÉRIQUES actifs (0-3) — sert à
    // déduire `partagés` de la borne arithmétique sans itérer paire.tokens
    // par candidat (voir la garde de couverture).
    const nombresActifs = [...tokensActifs].filter((t) => !nonNumérique(t));
    // HOIST (session 8) : le flag de trace de diagnostic est calculé UNE
    // fois par rappel (il servait intra-boucle ; le trace du podium lexical
    // après topK le réutilise hors de la portée de la boucle).
    const traceActif = process.env.GEN3_TRACE_TOKEN !== undefined;
    for (const indice of touches) {
      const brut = scoreDe[indice];
      if (brut < plancherBrut) continue;
      const paire = this.paires[indice];
      // TRACE DE DIAGNOSTIC (inerte par défaut : GEN3_TRACE_TOKEN=mot) —
      // décompresse les gardes pour UNE paire donnée (debug-1q). Jamais
      // activé en production (variable d'environnement explicite).
      const trace =
        traceActif && paire.motif.toLowerCase().includes(process.env.GEN3_TRACE_TOKEN as string);
      // COUPER PARESSEUX (session 9) : l'argument est une fabrique — les
      // templates (toFixed + interpolation) ne sont évalués QUE si la trace
      // est active. Sans cela, chaque candidat coupé construisait une
      // chaîne inutilement (mesuré : le couper de couverture dominait le
      // coût des gardes sur les reprises).
      const couper = (garde: () => string): void => {
        if (trace) console.info(`[TRACE] "${paire.motif.slice(0, 50)}" Coupé par : ${garde()}`);
      };
      // GARDE DE PROVENANCE — les paires « mesure » (matière hub de
      // l'auto-apprentissage) servent UNIQUEMENT à la mesure de rétention du
      // Studio : elles ne répondent JAMAIS dans la conversation.
      if (paire.provenance === "mesure" && !opts.inclureMesure) { couper(() => "provenance=mesure"); continue; }
      // PRÉ-FILTRE ARITHMÉTIQUE DE COUVERTURE (index hiérarchique, étage 2
      // — session 8 ; étendu au CONTEXTE — session 9, étage 3) : réplique
      // la garde de couverture SANS une seule op Map/Set ni allocation
      // quand le rejet est CERTAIN. Fondements :
      //  · cumulReq + cumulCtx = borne HAUTE de `partagés` (les tokens de
      //    la requête ET du contexte touchés ; `partagés` est cette somme
      //    privée des nombres) — tout échec de seuil avec la borne vaut
      //    échec réel (aucun faux refus possible) ;
      //  · sousEnsemble ⟺ cumulReq (requête SEULE) === paire.tokens.size
      //    (exact : requeteSet ne contient pas le contexte) ;
      //  · les branches « requête courte » sont mortes par constante sur
      //    requête riche NON courte (requêteCourte épargnée : partagés ≥ 1
      //    reste possible dès cumulArith ≥ 1) ; les exemptions sujet (1-4
      //    has) sont re-testées avant de déclarer le rejet certain.
      const cumulReqSeul = exactReqDe[indice];
      const cumulArith = cumulReqSeul + exactCtxDe[indice];
      const flouArith = flouDe[indice];
      const taillePaireArith = paire.tokens.size;
      const nombreTokensPaireArith =
        paire.tokensNonNumeriques ?? [...paire.tokens].filter(nonNumérique).length;
      const couverturePaireArith =
        nombreTokensPaireArith > 0 ? cumulArith / nombreTokensPaireArith : 0;
      const couvertureRequeteArith =
        actifsNonNumériques > 0 ? cumulArith / actifsNonNumériques : 0;
      const partageArith = cumulArith + flouArith;
      if (
        requêteRiche &&
        !requêteCourte &&
        (partageArith < 2 ||
          couverturePaireArith < COUVERTURE_PAIRE_MIN ||
          couvertureRequeteArith < COUVERTURE_REQUETE_MIN)
      ) {
        let rejetCertain = true;
        if (
          cumulReqSeul === taillePaireArith &&
          (taillePaireArith >= 3 || requêteCourte)
        ) {
          rejetCertain = false; // sous-ensemble exact possible → gardes
        }
        if (rejetCertain && sujetNonNumériques.length > 0 && sujetCouvert(paire.tokens)) {
          rejetCertain = false;
        }
        if (rejetCertain && sujetPurCouvert(paire.tokens)) {
          rejetCertain = false;
        }
        if (rejetCertain) { couper(() => "pré-filtre de couverture (arithmétique)"); continue; }
      }
      const longueurEffective = Math.max(
        1,
        cumulReqDe[indice] + POIDS_CONTEXTE * cumulCtxDe[indice],
      );
      const normalise =
        brut / Math.sqrt(longueurEffective * paire.tailleTokens);
      const bonifie = normalise * (paire.personnalisee ? BONUS_PERSONNALISEE : 1);
      // Sous-ensemble exact : le motif entier est posé dans la requête —
      // ⟺ cumulReq (requête SEULE, dédup des deux côtés) === paire.tokens
      // .size (étage 2 : requeteSet ne contient ni contexte ni historique)
      // : zéro allocation ni itération par candidat (session 9).
      const sousEnsemble = cumulReqSeul === taillePaireArith;
      // GARDE DE COUVERTURE — un verbe générique partagé (« écris ») ne suffit
      // plus à faire répondre une paire sur une demande riche : il faut ≥ 2
      // tokens partagés, OU une requête courte (suivi conversationnel), OU le
      // motif posé intégralement. Les NOMBRES PURS (« 38 ») ne comptent PAS
      // dans la couverture : un chiffre isolé d'un calcul n'est jamais un
      // sujet. Bug réel : une paire commerciale matchée sur « 38 ».
      // (nonNumérique est précalculé au-dessus de la boucle pour la garde
      // de rareté — une seule définition.)
      // Session 9 (étage 3) : `partagés` déduit de la borne arithmétique —
      // cumulArith = |tokensActifs ∩ paire.tokens| (dédup des deux côtés),
      // partagés = cette somme privée des NOMBRES (0-3 has au lieu d'une
      // allocation + itération de paire.tokens par candidat).
      const partagés =
        cumulArith - nombresActifs.filter((t) => paire.tokens.has(t)).length;
      // Couverture EFFECTIVE = tokens exacts + tokens rapprochés par
      // trigrammes (généralisation morphologique). Les ratios stricts de
      // couverture (couverturePaire / couvertureRequete) restent mesurés
      // sur les tokens EXACTS seuls — un voisin flou ne peut pas faire
      // passer une paire que la garde it.85-r jugerait hors-sujet.
      const flouPaire = flouDe[indice];
      const partagésEffectifs =
        partagés + flouPaire;
      // it.85-r — COUVERTURE DE LA PAIRE (faux matchs tués par mesure) :
      // « Bravo, tu as vraiment perfectionné ton talent… » scoreait 8,53
      // contre la paire remerciement — UN seul token rare (« bravo ») sur
      // une question longue dictait la réponse. Désormais, une requête
      // riche exige que la paire soit substantiellement COUVERTE : ≥ 45 %
      // de ses tokens (hors nombres) doivent être présents, ET porter ≥ 25
      // % des tokens actifs de la requête. Une paire exacte reprise en
      // quasi-totalité passe (~1,0) ; un token isolé sur une paire de 8
      // tokens (0,12) est rejeté — la méthode de famille ou le pont
      // vocation prend alors la main. Requêtes courtes exemptées.
      // Compte précalculé à l'apprentissage ; les cerveaux persistés sans
      // ce champ retombent sur le calcul (défense en profondeur).
      // Session 9 : une SEULE évaluation par candidat (le doublon avec le
      // pré-filtre arithmétique a été supprimé).
      const nombreTokensPaire = nombreTokensPaireArith;
      const couverturePaire =
        nombreTokensPaire > 0
          ? partagés / nombreTokensPaire
          : 0;
      // it.85-r (2e itération de calibrage) : une paire COURTE est facile à
      // « couvrir » côté paire (2 tokens sur 3 = 0,67) — le faux match
      // « Bravo… » (8,53) survivait à la seule couverture paire. Critère
      // conjoint pour les requêtes riches : la paire doit être couverte
      // (≥ 45 % d'elle-même) ET porter une part réelle de la requête
      // (≥ 25 % des tokens actifs) — un token isolé dictant la réponse
      // d'une question à 9 tokens (0,22) est rejeté des deux côtés.
      const couvertureRequete =
        actifsNonNumériques > 0 ? partagés / actifsNonNumériques : 0;
      const couvertureOK =
        // Sous-ensemble exact : le motif ENTIER est posé. Deux limites
        // mesurées : (1) une paire à 1-2 tokens (« bravo ») est un
        // sous-ensemble trivial de toute question longue — IDF rare ×
        // bonus sous-ensemble scoreait 8,53 → seules les paires
        // SUBSTANTIELLES (≥ 3 tokens hors nombres) sont sauvées sur une
        // requête riche ; (2) une paire 100 % NUMÉRIQUE (« 38 ») n'est
        // jamais un sujet — bug réel : une paire commerciale réveillée
        // par un chiffre isolé d'un calcul (les nombres sont exclus de
        // `partagés`, ils ne sauvent pas le sous-ensemble non plus).
        (sousEnsemble &&
          (nombreTokensPaire >= 3 ||
            (requêteCourte && nombreTokensPaire >= 1))) ||
        (partagésEffectifs >= 2 &&
          (!requêteRiche ||
            (couverturePaire >= COUVERTURE_PAIRE_MIN &&
              couvertureRequete >= COUVERTURE_REQUETE_MIN))) ||
        // it.v21-f — un rapprochement FLOU ne crée JAMAIS un match seul sur
        // une paire qui dépasse la moitié de ses tokens. Sans AUCUN token
        // exact, l'évidence floue doit couvrir au moins la MOITIÉ des tokens
        // informatifs DE LA PAIRE (la connaissance rappelée) : une sonde
        // courte « bonjor, tu es là ? » invoque légitimement la paire courte
        // « bonjour » (1 flou / 1 token), tandis qu'une paire « cause à
        // effet » de 6 tokens ne peut pas être réveillée par le seul voisin
        // flou frequence~consequence (Dice 0,57 — parenté morphologique SANS
        // lien sémantique ; cas réel mesuré : 1 flou / 6 tokens → rejeté,
        // la voie mémorisée reprend la main).
        (requêteCourte &&
          (partagés >= 1 ||
            (flouPaire >= 1 && flouPaire * 2 >= nombreTokensPaire))) ||
        // FIX A5 : la paire couvre la majorité du SUJET de « à propos de X »
        // — c'est l'identification du document, pas un match trivial.
        (sujetNonNumériques.length > 0 && sujetCouvert(paire.tokens)) ||
        // FIX A6 : la paire couvre la majorité du sujet PUR de la requête
        // (hors gabarits de dégradation — voir le précalcul ci-dessus).
        sujetPurCouvert(paire.tokens);
      if (!couvertureOK) { couper(() => `couverture (partagés=${partagésEffectifs} paire=${couverturePaire.toFixed(2)} requête=${couvertureRequete.toFixed(2)} riche=${requêteRiche} courte=${requêteCourte} sousEns=${sousEnsemble} sujetPur=${sujetsPurs.length})`); continue; }
      // FIX A5 : garde du porteur inconnu (voir le précalcul ci-dessus).
      // FIX A5 : garde du porteur fantôme de sujet (voir le précalcul).
      // L'exemption « sujet pur couvert » ne sauve que les candidates qui
      // couvrent un VRAI sujet pur — hors gabarits (théorie/méthode/...)
      // qui sont des marqueurs, jamais des sujets.
      if (
        porteurFantomeSujet &&
        requêteRiche &&
        !discriminantPartagé(paire.tokens, 50) &&
        !sujetsPursHorsGabarits.some((t) => paire.tokens.has(t))
      ) { couper(() => "porteur fantôme de sujet"); continue; }
      // GARDE DE LANGUE — une paire d'une autre langue que la requête ne
      // répond QUE si son motif est posé intégralement (sous-ensemble exact) :
      // jamais de réponse hors-sujet héritée d'un corpus d'une autre langue.
      // EXCEPTION (échelle massive, mesurée) : quand la requête porte un
      // SUJET RARE (tokens df ≤ 5 couverts par la candidate), le sujet
      // précis EST l'identification — un titre anglais posé via un cadre
      // français (« qu'est-ce que self-induced livelock ») doit trouver son
      // document anglais, pas être disqualifié par la langue de la réponse.
      // EXCEPTION 2 (A/B mesuré, cas « canada c koi ca ») : idem quand la
      // candidate porte un DISCRIMINANT partagé (df ≤ 50) ou couvre le
      // sujet d'une question « à propos de » — sinon la paire du document
      // (réponse EN) est disqualifiée par un cadre FR et une inédite
      // générique FR détournait la requête (s=1,37 contre 2,9 : le bon
      // document sortait de la course pour la seule langue).
      if (
        !sousEnsemble &&
        tokensRaresRequete.length === 0 &&
        // Seuil 2000 : tout token NON-GABARIT partagé identifie le sujet
        // (« canada » df ~250-400 à 50k paires) ; les gabarits (df en
        // milliers : « explique », « protocol ») ne suffisent pas seuls.
        // Les fantômes restent coupés par la garde porteur-inconnu.
        !discriminantPartagé(paire.tokens, 2000) &&
        !sujetCouvert(paire.tokens)
      ) {
        const langueRequête = détecterLangue(requete);
        const langueRéponse = this.langueDe(indice, paire.reponse);
        if (
          langueRequête !== null &&
          langueRéponse !== null &&
          langueRequête !== langueRéponse
        ) {
          couper(() => `langue req=${langueRequête} rep=${langueRéponse}`);
          continue;
        }
      }
      // it.86-b — GARDE DE COHÉRENCE NUMÉRIQUE : une paire de calcul dont
      // les opérandes ne figurent pas dans la requête est ignorée — la
      // méthode de famille ou la réponse instanciée prend alors la main.
      if (!equationCoherente(connusCalcul, this.equationsDe(indice, paire.reponse))) { couper(() => "équation incohérente"); continue; }
      // GARDE DE RARETÉ (échelle massive) — si la requête porte des tokens
      // rares (df ≤ 5 : noms propres, sujets précis), la candidate doit en
      // couvrir la MAJORITÉ (≥ 1/2 ; mesuré au diagnostic : couvrir UN seul
      // rare sur trois laissait une paire voisine « pixel game » détourner
      // « evolving pixel-based game » — score 2,98, thème FAUX). Le score
      // arbitre ensuite entre les paires qui couvrent le sujet.
      if (tokensRaresRequete.length > 0) {
        const requis = Math.max(1, Math.ceil(tokensRaresRequete.length / 2));
        const couverts = tokensRaresRequete.filter((t) => paire.tokens.has(t)).length;
        if (couverts < requis) { couper(() => `rareté ${couverts}/${tokensRaresRequete.length} < ${requis}`); continue; }
      }
      // La plasticité d'usage NE SECOURS PAS une correspondance médiocre :
      // le multiplicateur ne s'applique que si la paire passe déjà la barre
      // de base en score normalisé (sinon poids 1 — zéro inflation).
      const usageQualifié = normalise >= BARRE_BASE_USAGE ? paire.poidsUsage : 1;
      // BONUS DE COUVERTURE RARE — l'IDF s'effondre à l'échelle (un token
      // partagé par 30k paires pèse presque rien) et des paires qui
      // couvrent ENTIÈREMENT le sujet rare de la requête tombaient sous le
      // seuil (refus = faux refus ; mesuré A5 29/60, A6 33/60 à 9k docs).
      // La rareté EST l'identification : une paire qui couvre le sujet
      // rare est bonifiée proportionnellement à sa couverture du sujet
      // (×1,35 max — la barre anti-hallucination reste en vigueur : une
      // paire à 0,30 normalisé n'est pas sauvée).
      const couvertureRare =
        tokensRaresRequete.length > 0
          ? tokensRaresRequete.filter((t) => paire.tokens.has(t)).length /
            tokensRaresRequete.length
          : 0;
      // Plancher MAJORITAIRE : seule une couverture ≥ 2/3 du sujet rare
      // mérite la bonification — un token rare isolé partagé par hasard
      // (inédite échantillonnée sur le même mot) ne doit pas faire gagner
      // une paire hors-sujet (mesuré : bonus à 1/3 → A4 valides 91→61).
      const final =
        bonifie *
        usageQualifié *
        (sousEnsemble ? BONUS_SOUS_ENSEMBLE : 1) *
        (paire.cle === cleRequete ? BONUS_MOTIF_EXACT : 1) *
        (couvertureRare >= 0.67 ? 1 + 0.6 * couvertureRare : 1);
      // TOP-K : collecte des candidates survivantes (score lexical final
      // ≥ seuil), plafonnée aux TAILLE_TOP_K meilleures par final.
      if (final >= SEUIL_APPARIEMENT) {
        if (topK.length < CortexLangagierGen3.TAILLE_TOP_K) {
          topK.push({ indice, final, couvertureRare });
          topK.sort((a, b) => b.final - a.final);
        } else if (final > topK[topK.length - 1].final) {
          topK.pop();
          topK.push({ indice, final, couvertureRare });
          topK.sort((a, b) => b.final - a.final);
        }
      }
    }

    if (topK.length === 0) return null;
    // Trace : les gagnantes du stade lexical (avant re-scoring) — l'ordre
    // du podium et les scores bruts/finaux pour le verrou A6 à l'échelle.
    if (traceActif) {
      for (const c of topK.slice(0, 3)) {
        const gagnante = this.paires[c.indice];
        console.info(
          `[TRACE] top="${gagnante.motif.slice(0, 60)}" brut=${scoreDe[c.indice].toFixed(2)} final=${c.final.toFixed(2)} prov=${gagnante.provenance}`,
        );
      }
    }
    // RE-SCORING SÉMANTIQUE DISTRIBUTIONNEL (route structurale) : chaque
    // candidate est re-score par son épouse distributionnelle avec la
    // requête — similarité cosinus creuse entre les vecteurs de
    // cooccurrence appris sur les motifs du corpus. Le bon document arrivé
    // 2e au lexique (voisin lexical très proche) peut gagner si son
    // contexte distributionnel correspond mieux (mesuré : détourneurs
    // « c koi espace pour stp » sur « canada c koi ca »). La priorité SUJET
    // RARE est conservée : une candidate couvrant majoritairement le sujet
    // rare prime sur tout score d'un imposteur (calibrage it.échelle).
    this.construireVecteurs();
    let meilleurIndice = -1;
    let meilleurScore = 0;
    let meilleureCouvertureRare = -1;
    for (const candidat of topK) {
      const paire = this.paires[candidat.indice];
      const sem = this.similariteDistributionnelle(tokensRequete, paire.tokens);
      const scoreFinal = candidat.final * (1 + CortexLangagierGen3.ALPHA_SEMANTIQUE * sem);
      const prioritaire = candidat.couvertureRare >= 0.67;
      const selectionPrioritaire = meilleureCouvertureRare >= 0.67;
      const gagne = prioritaire
        ? (!selectionPrioritaire || scoreFinal > meilleurScore + 1e-9)
        : (!selectionPrioritaire && scoreFinal > meilleurScore + 1e-9);
      if (gagne) {
        meilleurIndice = candidat.indice;
        meilleurScore = scoreFinal;
        meilleureCouvertureRare = candidat.couvertureRare;
      }
    }
    if (meilleurIndice < 0) return null;

    const gagnante = this.paires[meilleurIndice];

    // Plasticité d'usage : le rappel réussi renforce la paire (plafonné).
    if (gagnante.poidsUsage < POIDS_USAGE_MAX) {
      gagnante.poidsUsage = Math.min(
        POIDS_USAGE_MAX,
        gagnante.poidsUsage + GAIN_USAGE,
      );
      this.poidsParCle.set(
        cleMotif(gagnante.motif),
        gagnante.poidsUsage,
      );
    }

    const source: ReponseLangage["source"] = gagnante.personnalisee
      ? "personnalisee"
      : tokensContexte.length > 0 && tokensRequete.length <= 3
        ? "contexte"
        : "corpus";
    return {
      texte: gagnante.reponse,
      theme: gagnante.theme,
      score: Number(meilleurScore.toFixed(4)),
      motifGagnant: gagnante.motif,
      source,
      cle: cleMotif(gagnante.motif),
    };
  }

  /**
   * PLASTICITÉ PAR FEEDBACK — renforce une paire (👍) : signal qualité
   * humain qui s'ajoute au comptage de rappels. Idempotent et plafonné.
   */
  renforcer(cle: string): boolean {
    const paire = this.trouverParCle(cle);
    if (!paire) return false;
    paire.poidsUsage = Math.min(POIDS_USAGE_MAX, paire.poidsUsage + GAIN_USAGE * 2);
    this.poidsParCle.set(cle, paire.poidsUsage);
    return true;
  }

  /**
   * PLASTICITÉ PAR FEEDBACK — affaiblit une paire (👎) : la réponse jugée
   * inutile régresse (facteur FACTEUR_AFFAIBLISSEMENT, plancher POIDS_USAGE_MIN)
   * sans jamais disparaître (le corpus d'amorçage reste la base honnête).
   */
  affaiblir(cle: string): boolean {
    const paire = this.trouverParCle(cle);
    if (!paire) return false;
    paire.poidsUsage = Math.max(
      POIDS_USAGE_MIN,
      paire.poidsUsage * FACTEUR_AFFAIBLISSEMENT,
    );
    this.poidsParCle.set(cle, paire.poidsUsage);
    return true;
  }

  /** Retrouve une paire indexée par sa clé de motif. */
  private trouverParCle(cle: string): PaireIndexee | null {
    if (!cle) return null;
    const indice = this.paires.findIndex((p) => cleMotif(p.motif) === cle);
    return indice >= 0 ? this.paires[indice] : null;
  }

  /** Nombre de paires personnalisées indexées. */
  compterPersonnalisees(): number {
    return this.paires.filter((p) => p.personnalisee).length;
  }

  /** Construit l'index clé → premier indice (bypass de reposé exact). */
  private assurerIndexCles(): void {
    if (this.indexClesValide) return;
    this.indiceParCle.clear();
    this.paires.forEach((p, i) => {
      if (!this.indiceParCle.has(p.cle)) this.indiceParCle.set(p.cle, i);
    });
    this.indexClesValide = true;
  }

  /** DIAGNOSTIC (session 9) : la clé de ce motif est-elle apprise ET
   *  pointe-t-elle vers ce thème ? Les épreuves tirent leurs cas parmi les
   *  documents RÉELLEMENT représentés — un document évincé au profit d'un
   *  jumeau de titre (les mêmes porteurs de dégradation) n'est pas
   *  restituable comme identité distincte : le tirage ne doit jamais
   *  reposer sur un cas indéterminé par construction du corpus. */
  representeDoc(motif: string, theme: string): boolean {
    this.assurerIndexCles();
    const indice = this.indiceParCle.get(cleMotif(motif));
    return indice !== undefined && this.paires[indice].theme === theme;
  }

  /**
   * RÉÉDUCATION D'UNE PAIRE — remplace la réponse d'un motif déjà connu
   * (l'arène d'interférence corrige ainsi un élève qui répond à côté :
   * `apprendre` refuserait le motif en doublon). Le poids d'usage est
   * réinitialisé : la nouvelle réponse doit regagner sa plasticité.
   * Retourne true si une paire existante a été mise à jour.
   */
  reeducer(motif: string, nouvelleReponse: string, theme: string): boolean {
    const reponse = nouvelleReponse.trim();
    if (!motif.trim() || !reponse) return false;
    const cle = cleMotif(motif);
    if (!this.clesConnues.has(cle)) return false;
    const indice = this.paires.findIndex((p) => cleMotif(p.motif) === cle);
    if (indice < 0) return false;
    this.paires[indice] = {
      ...this.paires[indice],
      reponse,
      theme,
      poidsUsage: POIDS_USAGE_INITIAL,
    };
    this.poidsParCle.set(cle, POIDS_USAGE_INITIAL);
    return true;
  }

  /** Nombre total de paires indexées. */
  get nbPaires(): number {
    return this.paires.length;
  }

  /** Taille du vocabulaire indexé (tokens distincts des motifs). */
  get tailleVocabulaire(): number {
    return this.indexTokens.size;
  }

  /** Thèmes couverts (télémétrie / page Cerveau). */
  themes(): string[] {
    return [...new Set(this.paires.map((p) => p.theme))].sort();
  }

  /** Version du corpus (invalidation du cache du générateur par construction). */
  versionDeCorpus(): number {
    return this.versionCorpus;
  }

  /** Clé de motif publique (tokens triés — même calcul que la persistance) :
   *  sert aux modules de consolidation pour lire les poids d'usage réels. */
  cleDeMotif(motif: string): string {
    return cleMotif(motif);
  }

  /** PAIRES POUR LE GÉNÉRATEUR PAR CONSTRUCTION : toutes les paires vivantes
   *  du cortex (corpus d'amorçage + paires enseignées), dédupliquées par
   *  clé de motif. Le graphe de concepts du générateur est extrait DE CES
   *  paires — la construction ne connaît que les mots de la mémoire. */
  pairesPourConstruction(): Array<{ motif: string; reponse: string; theme: string }> {
    const vues = new Set<string>();
    const sortie: Array<{ motif: string; reponse: string; theme: string }> = [];
    for (const p of this.paires) {
      if (vues.has(p.cle)) continue;
      vues.add(p.cle);
      sortie.push({ motif: p.motif, reponse: p.reponse, theme: p.theme });
    }
    return sortie;
  }

  /** Exporte l'état du cortex (persistance cerveau v2). */
  exporterEtat(): EtatLangage {
    const pairesPersonnalisees: PaireLangage[] = this.paires
      .filter((p) => p.personnalisee)
      .map((p) => ({ motif: p.motif, reponse: p.reponse, theme: p.theme }));

    const poidsUsage: Record<string, number> = {};
    for (const [cle, poids] of this.poidsParCle) {
      if (poids !== POIDS_USAGE_INITIAL) {
        poidsUsage[cle] = Number(poids.toFixed(4));
      }
    }

    return { pairesPersonnalisees, poidsUsage };
  }

  /** Restaure un état exporté (paires personnalisées + poids d'usage). */
  importerEtat(etat: Partial<EtatLangage>): StatsApprentissageLangage {
    if (etat.poidsUsage) {
      for (const [cle, poids] of Object.entries(etat.poidsUsage)) {
        if (typeof poids === "number" && poids > 0) {
          this.poidsParCle.set(cle, poids);
        }
      }
    }
    if (Array.isArray(etat.pairesPersonnalisees)) {
      const valides = etat.pairesPersonnalisees.filter(
        (p) =>
          p &&
          typeof p.motif === "string" &&
          typeof p.reponse === "string" &&
          p.motif.trim().length > 0 &&
          p.reponse.trim().length > 0,
      );
      return this.apprendre(valides, { personnalisees: true });
    }
    return {
      pairesAjoutees: 0,
      pairesDoublons: 0,
      vocabulaire: this.indexTokens.size,
      totalPaires: this.paires.length,
    };
  }

  /**
   * P0-4 — OUBLI PAR CLÉS : retire EXACTEMENT les paires dont la clé de
   * motif est listée, quel que soit leur THÈME (rollback multi-thèmes de
   * l'apprentissage sécurisé — même reconstruction compacte que
   * `oublierParTheme` ; les savoirs hors liste sont INTACTS).
   */
  oublierPaires(cles: readonly string[]): number {
    const aSupprimer = new Set(cles);
    const indicesASupprimer = new Set<number>();
    this.paires.forEach((p, i) => {
      if (aSupprimer.has(cleMotif(p.motif))) indicesASupprimer.add(i);
    });
    if (indicesASupprimer.size === 0) return 0;

    const restantes = this.paires.filter((_, i) => !indicesASupprimer.has(i));
    this.paires.length = 0;
    this.indexTokens.clear();
    this.clesConnues.clear();

    for (const paire of restantes) {
      const cle = cleMotif(paire.motif);
      const indice = this.paires.length;
      this.paires.push({ ...paire });
      this.clesConnues.add(cle);
      for (const token of paire.tokens) {
        let liste = this.indexTokens.get(token);
        if (!liste) {
          liste = [];
          this.indexTokens.set(token, liste);
        }
        liste.push(indice);
      }
    }
    this.versionCorpus += 1;
    this.indexClesValide = false;
    this.vecteursValides = false;
    // Réindexation : les indices ont bougé → caches dérivés obsolètes.
    this.equationsParIndice.clear();
    this.langueParIndice.clear();
    return indicesASupprimer.size;
  }

  /**
   * Oublie les paires personnalisées d'un THÈME donné (rollback ciblé de
   * l'apprentissage sécurisé — ÉTAPE G). Même mécanisme de reconstruction
   * compacte que `oublierPersonnalisees`, filtré par thème : les savoirs
   * enseignés sous d'autres thèmes sont INTACTS.
   */
  oublierParTheme(theme: string): number {
    const indicesASupprimer = new Set<number>();
    this.paires.forEach((p, i) => {
      if (p.personnalisee && p.theme === theme) indicesASupprimer.add(i);
    });
    if (indicesASupprimer.size === 0) return 0;

    const restantes = this.paires.filter((_, i) => !indicesASupprimer.has(i));
    this.paires.length = 0;
    this.indexTokens.clear();
    this.clesConnues.clear();

    for (const paire of restantes) {
      const cle = cleMotif(paire.motif);
      const indice = this.paires.length;
      this.paires.push({ ...paire });
      this.clesConnues.add(cle);
      for (const token of paire.tokens) {
        let liste = this.indexTokens.get(token);
        if (!liste) {
          liste = [];
          this.indexTokens.set(token, liste);
        }
        liste.push(indice);
      }
    }
    this.versionCorpus += 1;
    this.indexClesValide = false;
    this.vecteursValides = false;
    // Réindexation : les indices ont bougé → caches dérivés obsolètes.
    this.equationsParIndice.clear();
    this.langueParIndice.clear();
    return indicesASupprimer.size;
  }

  /** Oublie toutes les paires personnalisées (reset pédagogique). */
  oublierPersonnalisees(): number {
    const indicesASupprimer = new Set<number>();
    this.paires.forEach((p, i) => {
      if (p.personnalisee) indicesASupprimer.add(i);
    });
    if (indicesASupprimer.size === 0) return 0;

    // Reconstruction compacte (index inclus) — opération rare, coût OK.
    const restantes = this.paires.filter((_, i) => !indicesASupprimer.has(i));
    this.paires.length = 0;
    this.indexTokens.clear();
    this.clesConnues.clear();

    for (const paire of restantes) {
      const cle = cleMotif(paire.motif);
      const indice = this.paires.length;
      this.paires.push({ ...paire, personnalisee: false });
      this.clesConnues.add(cle);
      for (const token of paire.tokens) {
        let liste = this.indexTokens.get(token);
        if (!liste) {
          liste = [];
          this.indexTokens.set(token, liste);
        }
        liste.push(indice);
      }
    }
    return indicesASupprimer.size;
  }
}
