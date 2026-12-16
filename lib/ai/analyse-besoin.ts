/**
 * ANALYSE DU BESOIN — compréhension TOTALE du prompt reçu (demande
 * propriétaire 2026-12-16 : « gen3 doit savoir avec précision ce que
 * l'utilisateur a besoin ou veut »).
 *
 * Miroir de `lib/ai/creation-intent.ts` (module pur, garde-fous unicode
 * \p{L}, FR+EN). Là où le classifieur LLM produit une compréhension en une
 * phrase, ce module décompose DÉTERMINISTEMENT chaque intervention en
 * dimensions du besoin : action attendue, livrable concret, sujet, contraintes
 * énoncées (format, langue, ton, longueur, thème, quantité), audience,
 * urgence. Il produit une reformulation fidèle, liste ce qui manque pour agir
 * avec précision et formule LA question cible (au plus une) quand le besoin
 * est trop vague pour être exécuté correctement.
 *
 * Le moteur l'utilise pour : enrichir la compréhension affichée (timeline du
 * plan), renforcer la directive de reformulation du classifieur, et poser la
 * bonne question (livrable inconnu ≠ question générique).
 *
 * Module PUR : aucune dépendance, aucun import — directement testable.
 */

/* ────────────────────────────────────────────────────────────────────────
 * FRONTIÈRES DE MOT UNICODE (même cause racine que creation-intent.ts).
 * ──────────────────────────────────────────────────────────────────────── */

/** Garde-fou gauche : le caractère précédent n'est PAS une lettre/chiffre.
 *  (Les motifs se terminent tous par des groupes fermés : U_END inutile.) */
const U_START = "(?<![\\p{L}\\p{N}_])";

/* ────────────────────────────────────────────────────────────────────────
 * TYPES — les dimensions du besoin compris.
 * ──────────────────────────────────────────────────────────────────────── */

/** Ce que l'utilisateur veut QUE GEN3 FASSE (verbe d'action). */
export type TypeAction =
  | "creer"
  | "corriger"
  | "analyser"
  | "expliquer"
  | "automatiser"
  | "chercher"
  | "communiquer"
  | "converser";

/** La FORME concrète du résultat attendu. */
export type Livrable =
  | "document"
  | "application"
  | "image"
  | "graphique"
  | "code"
  | "audio"
  | "video"
  | "reponse-directe"
  | "action-automatisee"
  | "inconnu";

/** Le besoin compris, dimension par dimension. */
export interface BesoinCompris {
  /** L'action attendue (verbe dominant de l'intervention). */
  typeAction: TypeAction;
  /** La forme du résultat attendue (ou "inconnu" si non énoncée). */
  livrable: Livrable;
  /** Vrai si l'utilisateur a NOMMÉ la forme attendue (pas déduite). */
  livrableExplicit: boolean;
  /** Cœur du sujet extrait de l'intervention (≤ 120 caractères). */
  sujet: string;
  /** Contraintes énoncées (format, langue, ton, longueur, thème, quantité). */
  contraintes: string[];
  /** Pour qui le résultat est destiné (« mes clients », « un expert »…). */
  audience: string | null;
  /** Urgence énoncée (immédiate / planifiée) — null si non énoncée. */
  urgence: "immediate" | "planifiee" | null;
  /** Confiance de la compréhension (verbe + objet précis = high). */
  confiance: "high" | "medium" | "low";
  /** Reformulation fidèle : « Vous attendez … ». */
  reformulation: string;
  /** Dimensions critiques absentes pour exécuter avec précision. */
  manquants: string[];
}

/* ────────────────────────────────────────────────────────────────────────
 * DÉTECTEURS — action et livrable.
 * ──────────────────────────────────────────────────────────────────────── */

/** Règles d'ACTION : la première expression correspondante gagne. */
const REGLES_ACTION: ReadonlyArray<{ action: TypeAction; motif: RegExp }> = [
  { action: "corriger", motif: new RegExp(`${U_START}(?:corrige\\p{L}*|r[ée]par\\p{L}*|d[ée]bug\\p{L}*|fix\\p{L}*|corrigé|erreur\\b|bug\\b|marche pas|ne fonctionne pas|problem)`, "iu") },
  { action: "automatiser", motif: new RegExp(`${U_START}(?:automatis\\p{L}*|planifi\\p{L}*|chaque\\s+(?:jour|semaine|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|mois)|every\\s+(?:day|week|month)|schedule\\b|r[ée]current|cron)`, "iu") },
  { action: "communiquer", motif: new RegExp(`${U_START}(?:envoi\\p{L}*|envoy\\p{L}*|[ée]cris\\s+[àa]|[ée]mail|mail\\s+[àa]|message\\s+[àa]|post\\b|publi\\p{L}*|send\\s+(?:an?\\s+)?(?:email|message))`, "iu") },
  { action: "chercher", motif: new RegExp(`${U_START}(?:trouve\\p{L}*|recherch\\p{L}*|cherch\\p{L}*|cherche\\b|find\\b|search\\b|look up|actualit\\p{L}*\\s+(?:sur|de)|nouvelles\\s+sur)`, "iu") },
  { action: "analyser", motif: new RegExp(`${U_START}(?:analys\\p{L}*|compar\\p{L}*|[ée]valu\\p{L}*|interpr[èe]t\\p{L}*|synth[èe]s\\p{L}*|r[ée]sum\\p{L}*|summar\\p{L}*|review\\b|audit\\b)`, "iu") },
  { action: "expliquer", motif: new RegExp(`${U_START}(?:expliqu\\p{L}*|c[''’]est\\s+quoi|qu[''’]est[- ]ce|pourquoi|comment\\s+(?:fonctionne|marche|faire|cr[ée]er)|pourrais[- ]tu\\s+me\\s+dire|what\\s+is|why|how)`, "iu") },
  { action: "creer", motif: new RegExp(`${U_START}(?:cr[ée]\\p{L}*|g[ée]n[èe]r\\p{L}*|cr[ée]er|d[ée]velopp\\p{L}*|construis\\p{L}*|fabriqu\\p{L}*|r[ée]alis\\p{L}*|[ée]cris|[ée]crire|cod\\p{L}*|dessin\\p{L}*|mont\\p{L}*|fais\\b|faites\\b|produis\\p{L}*|imagin\\p{L}*|con[çc]ois\\p{L}*|build\\b|create\\b|make\\b|generate\\b|design\\b|write\\b|draft\\b)`, "iu") },
];

/** Règles de LIVRABLE : la première expression correspondante gagne.
 *  `forme` = true pour les livrables CONCRETS nommés par l'utilisateur (le
 *  flag livrableExplicit n'est vrai que pour eux) ; "reponse-directe" est
 *  toujours une déduction (inhérente aux verbes d'explication). */
const REGLES_LIVRABLE: ReadonlyArray<{ livrable: Livrable; libelle: string; forme: boolean; motif: RegExp }> = [
  { livrable: "document", libelle: "un document", forme: true, motif: new RegExp(`${U_START}(?:pdf|docx|word\\b|excel|xlsx|pptx|powerpoint|odt|ods|odp|rtf|rapport|compte[- ]rendu|note\\s+de\\s+synth[èe]se|m[ée]moire|article\\s+complet|document|report)`, "iu") },
  { livrable: "application", libelle: "une application / un site", forme: true, motif: new RegExp(`${U_START}(?:application|appli\\b|apps?\\b|site|web\\s*app|tableau\\s+de\\s+bord|dashboard|page\\s+web|landing|plateforme|website)`, "iu") },
  { livrable: "image", libelle: "une image", forme: true, motif: new RegExp(`${U_START}(?:image|photo(?:graphie)?|dessin|illustration|logo|affiche|poster|banni[èe]re|portrait|picture)`, "iu") },
  { livrable: "graphique", libelle: "un graphique", forme: true, motif: new RegExp(`${U_START}(?:graphique|courbe\\b|diagramme|histogramme|camembert|chart|plot\\b)`, "iu") },
  { livrable: "code", libelle: "du code", forme: true, motif: new RegExp(`${U_START}(?:code\\b|fonction\\b|script\\b|composant\\b|classe\\b|api\\b|endpoint|requ[êe]te\\s+sql|regex|function)`, "iu") },
  { livrable: "audio", libelle: "un audio / une voix-off", forme: true, motif: new RegExp(`${U_START}(?:audio|voix[- ]off|voix\\s+off|podcast|narra\\p{L}*\\s+audio|lecture\\s+[àa]\\s+voix|voice[- ]?over|speech)`, "iu") },
  { livrable: "video", libelle: "une vidéo", forme: true, motif: new RegExp(`${U_START}(?:vid[ée]o|clip\\b|film\\b|montage\\s+vid[ée]o|video)`, "iu") },
  { livrable: "action-automatisee", libelle: "une action automatique planifiée", forme: true, motif: new RegExp(`${U_START}(?:automat\\p{L}*|planifi\\p{L}*|r[ée]curren|schedule\\b|chaque\\s+(?:jour|semaine|mois|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))`, "iu") },
  { livrable: "reponse-directe", libelle: "une réponse directe", forme: false, motif: new RegExp(`${U_START}(?:r[ée]sum\\p{L}*|synth[èe]s\\p{L}*|analys\\p{L}*|expliqu\\p{L}*|avis\\b|conseil\\b|list\\p{L}*\\s+de\\s+(?:points|id[ée]es)|opinion|summary|explanation)`, "iu") },
];

/** Contraintes énoncées : libellé canonique + motif (toutes reconnues). */
const REGLES_CONTRAINTE: ReadonlyArray<{ label: string; motif: RegExp }> = [
  { label: "en anglais", motif: new RegExp(`${U_START}(?:en\\s+anglais|in\\s+english)`, "iu") },
  { label: "en français", motif: new RegExp(`${U_START}(?:en\\s+fran[çc]ais|in\\s+french)`, "iu") },
  { label: "format PDF", motif: new RegExp(`${U_START}pdf`, "iu") },
  { label: "format DOCX/Word", motif: new RegExp(`${U_START}(?:docx|word\\b)`, "iu") },
  { label: "format Excel/CSV", motif: new RegExp(`${U_START}(?:xlsx|excel|csv)`, "iu") },
  { label: "format PPTX/diapositives", motif: new RegExp(`${U_START}(?:pptx|powerpoint|diaporama|slides?\\b)`, "iu") },
  { label: "ton professionnel", motif: new RegExp(`${U_START}(?:professionnel|formel|corporate|formal)`, "iu") },
  { label: "ton simple / pédagogique", motif: new RegExp(`${U_START}(?:simple\\b|facile\\s+[àa]\\s+comprendre|p[ée]dagogique|pour\\s+d[ée]butants?)`, "iu") },
  { label: "version courte", motif: new RegExp(`${U_START}(?:court\\b|bref\\b|concis|en\\s+une\\s+page|courte\\s+version|short\\b)`, "iu") },
  { label: "version détaillée", motif: new RegExp(`${U_START}(?:d[ée]taill\\p{L}*|complet\\b|exhaustif|in[- ]depth|detailed)`, "iu") },
  { label: "mode sombre", motif: new RegExp(`${U_START}(?:sombre|dark\\s+mode)`, "iu") },
  { label: "mode clair", motif: new RegExp(`${U_START}(?:clair\\b|light\\s+mode)`, "iu") },
  { label: "mobile", motif: new RegExp(`${U_START}(?:mobile|smartphone|t[ée]l[ée]phone\\s+portable|responsive)`, "iu") },
];

/** Audience : libellé extrait + motif. */
const REGLES_AUDIENCE: ReadonlyArray<{ label: string; motif: RegExp }> = [
  { label: "vos clients", motif: new RegExp(`${U_START}pour\\s+(?:mes|vos)\\s+clients?`, "iu") },
  { label: "votre équipe", motif: new RegExp(`${U_START}pour\\s+(?:mon|ma|notre)\\s+[ée]quipe`, "iu") },
  { label: "des experts", motif: new RegExp(`${U_START}pour\\s+(?:un|des)\\s+experts?`, "iu") },
  { label: "des débutants", motif: new RegExp(`${U_START}pour\\s+des\\s+d[ée]butants?`, "iu") },
  { label: "des enfants", motif: new RegExp(`${U_START}pour\\s+des\\s+enfants?`, "iu") },
  { label: "des étudiants", motif: new RegExp(`${U_START}pour\\s+(?:des\\s+)?[ée]tudiants?`, "iu") },
  { label: "un jury / une évaluation", motif: new RegExp(`${U_START}pour\\s+(?:un\\s+)?(?:jury|soutenance|pr[ée]sentation\\s+officielle)`, "iu") },
  { label: "les réseaux sociaux", motif: new RegExp(`${U_START}pour\\s+(?:les\\s+)?r[ée]seaux?\\s+(?:sociaux|x|instagram|linkedin|facebook)`, "iu") },
];

/** Urgence : immédiate ou planifiée. */
const URGENCE_IMMEDIATE_RE = new RegExp(`${U_START}(?:tout\\s+de\\s+suite|urgent|urgence|au\\s+plus\\s+vite|maintenant|imm[ée]diatement|asap|right now)`, "iu");
const URGENCE_PLANIFIEE_RE = new RegExp(`${U_START}(?:avant\\s+(?:ce\\s+soir|demain|lundi|mardi|mercredi|jeudi|vendredi|vendredi|la\\s+fin\\s+de\\s+semaine)|d\\p{L}*ici\\s+(?:demain|une\\s+semaine|vendredi)|deadline|by\\s+(?:tomorrow|friday))`, "iu");

/** Libellés lisibles des actions (pour la reformulation). */
const LIBELLES_ACTION: Record<TypeAction, string> = {
  creer: "créer",
  corriger: "corriger",
  analyser: "analyser",
  expliquer: "obtenir une explication sur",
  automatiser: "automatiser",
  chercher: "rechercher",
  communiquer: "communiquer (envoyer/écrire)",
  converser: "échanger au sujet de",
};

/* ────────────────────────────────────────────────────────────────────────
 * EXTRACTION DU SUJET — le cœur du prompt, sans formules.
 * ──────────────────────────────────────────────────────────────────────── */

/** Formules d'adresse et de politesse retirées du sujet. */
const POLITENESS_RE =
  /^(?:\s*(?:bonjour|salut|hello|hi|hey|coucou|re|stp|svp|s[''’]il (?:te|vous) pla[îi]t|please|merci d[''’]avance)[\s,!.;:–—-]*)+/i;

/** Préambules verbaux retirés (« je voudrais que tu… », « peux-tu… »). */
const PREAMBULE_RE =
  new RegExp(
    `${U_START}(?:peux[- ]tu|pourrais[- ]tu|pourriez[- ]vous|pourrais[- ]je|j[''’]aimerais|j[''’]aurais\\s+besoin|j[''’]ai\\s+besoin|je\\s+(?:souhaite\\s+que\\s+tu|veux|voudrais|souhaite)|tu\\s+peux|tu\\s+dois|il\\s+faudrait|est[- ]ce\\s+que\\s+tu\\s+peux|can\\s+you|could\\s+you|i\\s+(?:want|need|would\\s+like))\\s*(?:que\\s+tu\\s+|me\\s+)?`,
    "iu",
  );

/** Extrait le cœur du sujet (≤ 120 caractères, phrases entières conservées). */
function extraireSujet(texte: string): string {
  const nettoyé = texte
    .replace(POLITENESS_RE, "")
    .replace(PREAMBULE_RE, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[,\s;:–—-]+|[,\s;:–—-]+$/g, "")
    .trim();
  const candidat = nettoyé.length >= 6 ? nettoyé : texte.trim();
  const coupe = candidat.length > 120 ? candidat.slice(0, 120).replace(/\s+\S*$/, "") : candidat;
  return coupe || texte.trim().slice(0, 120);
}

/* ────────────────────────────────────────────────────────────────────────
 * ANALYSE PRINCIPALE — décomposer CHAQUE intervention en besoin.
 * ──────────────────────────────────────────────────────────────────────── */

/** Libellé lisible du livrable (fallback « un résultat »). */
function libelleLivrable(livrable: Livrable): string {
  const regle = REGLES_LIVRABLE.find((r) => r.livrable === livrable);
  return regle?.libelle ?? "un résultat";
}

/**
 * COMPRÉHENSION TOTALE : décompose le prompt en dimensions du besoin.
 * Le résultat est TOUJOURS renvoyé (même pour une simple conversation —
 * typeAction "converser") : c'est le moteur qui décide quoi en faire.
 */
export function analyserBesoin(texte: string): BesoinCompris {
  const brut = texte.trim();
  const lower = brut.toLowerCase();

  // Action : première règle qui correspond, sinon conversation.
  let typeAction: TypeAction = "converser";
  for (const regle of REGLES_ACTION) {
    if (regle.motif.test(lower)) {
      typeAction = regle.action;
      break;
    }
  }

  // Livrable : énoncé explicitement OU déduit de l'action (honnêteté :
  // livrableExplicit n'est vrai que pour une FORME concrète nommée).
  let livrable: Livrable = "inconnu";
  let livrableExplicit = false;
  for (const regle of REGLES_LIVRABLE) {
    if (regle.motif.test(lower)) {
      livrable = regle.livrable;
      livrableExplicit = regle.forme;
      break;
    }
  }
  if (!livrableExplicit) {
    // Déduction honnête : question méta / conversation → réponse directe ;
    // les autres actions sans forme énoncée restent "inconnu".
    if (typeAction === "expliquer" || typeAction === "converser") livrable = "reponse-directe";
    if (typeAction === "automatiser") livrable = "action-automatisee";
  }

  const contraintes = extraireLibelles(lower, REGLES_CONTRAINTE);
  const audience = extraireLibelles(lower, REGLES_AUDIENCE)[0] ?? null;
  const urgence = URGENCE_IMMEDIATE_RE.test(lower) ? "immediate" : URGENCE_PLANIFIEE_RE.test(lower) ? "planifiee" : null;
  const sujet = extraireSujet(brut);

  // Confiance : forme énoncée + sujet précis = high ; action claire mais
  // forme floue = medium ; tout est flou = low.
  const confiance: BesoinCompris["confiance"] =
    livrableExplicit && sujet.length >= 12
      ? "high"
      : typeAction !== "converser" && (livrableExplicit || sujet.length >= 12)
        ? "medium"
        : "low";

  // Manquants : ce qui empêche d'exécuter avec précision (au plus 2).
  const manquants: string[] = [];
  if (sujet.length < 12) manquants.push("sujet");
  if (livrable === "inconnu") manquants.push("livrable");
  if (manquants.length === 0 && typeAction === "creer" && contraintes.length === 0 && audience === null) {
    // Une création sans AUCUNE contrainte : exécutable, mais une précision
    // utile (pas bloquante) — listé pour l'UI, jamais pour un blocage.
    manquants.push("contraintes");
  }

  // Reformulation fidèle : « Vous attendez [livrable] [contraintes] pour
  // [action] [sujet] » + audience + urgence.
  const morceaux: string[] = [`Vous attendez ${libelleLivrable(livrable)}`];
  if (contraintes.length > 0) morceaux.push(contraintes.join(", "));
  morceaux.push(`(action : ${LIBELLES_ACTION[typeAction]})`);
  if (sujet) morceaux.push(`sujet : « ${sujet} »`);
  if (audience) morceaux.push(`destiné à ${audience}`);
  if (urgence) morceaux.push(urgence === "immediate" ? "demande immédiate" : "avec une échéance énoncée");

  return {
    typeAction,
    livrable,
    livrableExplicit,
    sujet,
    contraintes,
    audience,
    urgence,
    confiance,
    reformulation: morceaux.join(" ") + ".",
    manquants,
  };
}

/* ────────────────────────────────────────────────────────────────────────
 * PRÉCISION — que manque-t-il et comment le demander (au plus UNE question).
 * ──────────────────────────────────────────────────────────────────────── */

/** Le besoin est-il trop vague pour être exécuté correctement ?
 *  (sujet OU livrable manquant + confiance faible/moyenne — les contraintes
 *  manquantes ne bloquent JAMAIS, elles n'ont d'intérêt qu'affiché.) */
export function estBesoinVague(besoin: BesoinCompris): boolean {
  const bloquant = besoin.manquants.filter((m) => m === "sujet" || m === "livrable");
  return bloquant.length > 0 && besoin.confiance !== "high";
}

/** LA question cible sur la dimension la plus critique manquante
 *  (formulée avec un exemple concret — jamais une question générique). */
export function questionCibleBesoin(besoin: BesoinCompris): string | null {
  if (besoin.manquants.includes("sujet")) {
    return "Votre demande est courte : que souhaitez-vous exactement que je réalise, et sous quelle forme (document, application, image, analyse…) ?";
  }
  if (besoin.manquants.includes("livrable")) {
    return `Pour agir avec précision sur « ${besoin.sujet.slice(0, 80)} » : quelle FORME attendez-vous pour le résultat — un document, une application, une image, un graphique, ou une réponse directe ?`;
  }
  return null;
}

/* ────────────────────────────────────────────────────────────────────────
 * MÉMOIRE DU BESOIN — les contraintes énoncées plus tôt restent valables.
 * ──────────────────────────────────────────────────────────────────────── */

export interface TourHistorique {
  role: "user" | "assistant" | "system";
  content: string;
}

/** Récupère les contraintes et l'audience énoncées par l'utilisateur dans les
 *  tours précédents (les précisions données UNE fois restent valables).
 *  Honnêteté : seuls les énoncés EXPLICITES sont repris, jamais déduits. */
export function rappelsDuContexte(historique: TourHistorique[] = []): string[] {
  const rappels = new Set<string>();
  for (const tour of historique) {
    if (!tour || tour.role !== "user") continue;
    const lower = (tour.content || "").toLowerCase();
    if (lower.length < 8 || lower.length > 2000) continue;
    for (const r of REGLES_CONTRAINTE) {
      if (r.motif.test(lower)) rappels.add(r.label);
    }
    for (const a of REGLES_AUDIENCE) {
      if (a.motif.test(lower)) rappels.add(`audience : ${a.label}`);
    }
  }
  return [...rappels].slice(0, 6);
}

/* ────────────────────────────────────────────────────────────────────────
 * OUTILS
 * ──────────────────────────────────────────────────────────────────────── */

/** Extrait l'ensemble des libellés reconnus par une famille de règles. */
function extraireLibelles(texte: string, regles: ReadonlyArray<{ label: string; motif: RegExp }>): string[] {
  const trouves: string[] = [];
  for (const regle of regles) {
    if (regle.motif.test(texte)) trouves.push(regle.label);
  }
  return trouves;
}

/** Enrichit la compréhension du classifieur avec le cadre besoin (le total
 *  reste sous la limite du schéma : 1200 caractères). */
export function enrichirUnderstanding(understanding: string, besoin: BesoinCompris): string {
  const base = (understanding || "").trim().slice(0, 800);
  const apport = `Besoin reconstitué : ${besoin.reformulation}`.slice(0, 380);
  if (!base) return apport;
  if (base.includes(apport.slice(0, 40))) return base; // déjà enrichi
  return `${base} · ${apport}`;
}
