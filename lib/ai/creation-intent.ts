/**
 * INTENTION DE CRÉATION D'APPLICATION / SITE (demande propriétaire 2026-12-16 :
 * « gen3 doit comprendre quand l'utilisateur veut créer une app ou un site »).
 *
 * Miroir de `lib/ai/code-intent.ts` (garde-fous \p{L}) et complément PRÉCIS de
 * `detectAppCreationIntent` (artefact-apps.ts) : ce module ne se contente pas de
 * router — il COMPREND la demande (type de produit, plateforme, domaine,
 * fonctionnalités, technologies, public), reformule ce qu'il a compris, pose les
 * questions de clarification ciblées quand une information essentielle manque,
 * détecte les demandes explicites de PLAN détaillé, et relie la réponse de
 * l'utilisateur aux questions précédentes (suivi contextuel).
 *
 * Module PUR : aucune dépendance, aucun import — directement testable.
 */

/* ────────────────────────────────────────────────────────────────────────
 * FRONTIÈRES DE MOT UNICODE (même cause racine que code-intent.ts) :
 * `\b` et `\w` sont ASCII, « é »/« è »/« à » n'en font pas partie → tous
 * les garde-fous utilisent \p{L}/\p{N} avec le flag `u`.
 * ──────────────────────────────────────────────────────────────────────── */

/** Garde-fou gauche : le caractère précédent n'est PAS une lettre/chiffre. */
const U_START = "(?<![\\p{L}\\p{N}_])";
/** Garde-fou droit : le caractère suivant n'est PAS une lettre/chiffre. */
const U_END = "(?![\\p{L}\\p{N}_])";

/** Verbe de création (fort : impératif) — FR + EN. */
const VERBE_CREATION_RE = new RegExp(
  `${U_START}(?:cr[ée][eé]?[sr]?|cr[ée]ez|cr[ée]ons|g[ée]n[èe]r\\p{L}*|d[ée]velopp\\p{L}*|construis\\p{L}*|con[çc]ois\\p{L}*|fabriqu\\p{L}*|cod\\p{L}*|programm\\p{L}*|[ée]cris|[ée]crire|imagine[rz]?|r[ée]alis\\p{L}*|produis\\p{L}*|fais[- ]moi|faites[- ]moi|monte[- ](?:moi|un)|met\\p{L}*[- ]en\\s+place|aide(?:z)?[- ]moi\\s+[àa]\\s+(?:cr[ée]er|g[ée]n[ée]rer|d[ée]velopper|construire|coder|r[ée]aliser)|build(?:s|ing)?|create[sd]?|make|making|develop[s]?|developing|design[s]?|code[sd]?|implement[s]?)${U_END}`,
  "iu",
);

/** Verbe/faible intention (« je veux », « j'aimerais », « besoin de »). */
const VERBE_FAIBLE_RE = new RegExp(
  `${U_START}(?:veux|voudrais|aimerais|souhait\\p{L}*|besoin|aurais\\s+besoin|cherche|recherche|would like|want|need|looking for)${U_END}`,
  "iu",
);

/** Objets de PRODUIT — site / app / plateformes (au moins un requis). */
const OBJET_PRODUIT_RE = new RegExp(
  `${U_START}(?:sites?\\s+(?:web|internet|vitrine|de\\s+pr[ée]sentation|d[''’]e[- ]?commerce)|sites?|page(?:\\s+(?:web|internet|d[''’]accueil|de\\s+vente))?|landing\\s*page|application(?:\\s+(?:web|mobile|android|ios|iphone))?|apps?\\s+(?:web|mobile|android|ios)?|application\\s+mobile|web\\s*app|tableau(?:x)?\\s+de\\s+bord|dashboard|plateforme|portail|boutique(?:\\s+en\\s+ligne)?|e[- ]?commerce|e[- ]?shop|magasin\\s+en\\s+ligne|portfolio|logiciel|outil\\s+(?:web|en\\s+ligne|interne)|jeu(?:\\s+(?:web|vid[ée]o|en\\s+ligne))?|website|web\\s+site|web\\s+app|mobile\\s+app|app)${U_END}`,
  "iu",
);

/** Demandes relevant d'AUTRES tours : jamais une intention de création produit. */
const EXCLUSION_RE = new RegExp(
  `${U_START}(?:pr[ée]sentation(?:\\s+powerpoint)?|diaporama|pptx|powerpoint|rapport|compte[- ]rendu|pdf|docx|word\\b|excel|xlsx|ods|graphique|diagramme|courbe|histogramme|camembert|e[- ]?mail|mail\\s+[àa]|photo(?:graphie)?|dessin|logo|affiche|poster|vid[ée]o|image|illustration|banni[èe]re|montage|pr[ée]sent\\p{L}*|excel\\s+table|spreadsheet|feuille\\s+de\\s+calcul)${U_END}`,
  "iu",
);

/** Amorce interrogative : une question méta ne déclenche PAS de création. */
const QUESTION_META_RE = new RegExp(
  `^(?:c[''’]est quoi|qu[''’]est[- ]ce|pourquoi|comment (?:fonctionne|marche|faire|[ée]crire|cr[ée]er\\s+(?:une?\\s+)?(?:fonction|boucle|api))|quel(?:le)?s?\\s+(?:sont|est)\\s+(?:les|le)\\s+(?:[ée]tapes?|outils|langages)|peux[- ]tu m[''’]expliquer|est[- ]ce que c[''’]est possible|what|why|how (?:do|does|to (?:write|create)))${U_END}`,
  "iu",
);

/** Demande explicite de PLAN / DÉTAIL (« donne-moi un plan », « détaille »). */
const DEMANDE_PLAN_RE = new RegExp(
  `${U_START}(?:plan\\s+d[''’]action|un\\s+plan|le\\s+plan|ton\\s+plan|planifie\\p{L}*|roadmap|feuille\\s+de\\s+route|[ée]tapes?\\s+(?:d[ée]taill\\p{L}*|par\\s+[ée]tape|de\\s+cr[ée]ation|de\\s+construction|pour\\s+cr[ée]er)|d[ée]taille\\p{L}*|d[ée]tails?\\s+(?:complets?|d[ée]taill\\p{L}*|pr[ée]cis|des\\s+[ée]tapes)|structure\\s+(?:compl[èe]te|d[ée]taill[ée]e)|break(?:ing)?\\s+it\\s+down|step[- ]by[- ]step|give me a plan|a detailed plan|explain (?:the )?(?:steps|plan))${U_END}`,
  "iu",
);

/** Réponse qui annule (« non », « annule », « finalement plutôt… » → nouveau sujet). */
const REFUS_RE = new RegExp(
  `^(?:non|nan|annul\\p{L}*|stop|laisse\\p{L}*|oubli\\p{L}*|finalement|en fait|never mind|cancel)${U_END}`,
  "iu",
);

/** Formules d'adresse/politesse retirées de la reformulation. */
const POLITENESS_RE =
  /^(?:\s*(?:bonjour|salut|hello|hi|hey|coucou|re|stp|svp|s[''’]il (?:te|vous) pla[îi]t|please)[\s,!.;:–—-]*)+/i;

/* ────────────────────────────────────────────────────────────────────────
 * TYPES — le modèle de compréhension d'une intervention de création.
 * ──────────────────────────────────────────────────────────────────────── */

/** Types de produits reconnus (le premier detecté gagne). */
export type TypeProduit =
  | "site-vitrine"
  | "e-commerce"
  | "web-app"
  | "dashboard"
  | "app-mobile"
  | "landing-page"
  | "portfolio"
  | "jeu"
  | "autre-web";

export type Plateforme = "web" | "android" | "ios" | "cross-mobile" | "desktop" | "indeterminee";

export type Theme = "dark" | "light" | "auto";

/** Analyse PRÉCISE d'une intervention de création. */
export interface IntentionCreation {
  /** Vrai si l'intervention demande la création d'un produit app/site. */
  estCreation: boolean;
  /** Confiance de la compréhension ("high" = verbe fort + objet précis). */
  confiance: "high" | "medium" | "low";
  /** Type de produit identifié (ou null si trop vague). */
  typeProduit: TypeProduit | null;
  /** Plateforme cible (web par défaut pour les sites, sinon énoncée). */
  plateforme: Plateforme;
  /** Domaine métier détecté (« restaurant », « e-commerce »…) — null si absent. */
  domaine: string | null;
  /** Fonctionnalités nommées dans la demande (auth, paiement, chat…). */
  fonctionnalites: string[];
  /** Technologies citées (React, Next.js, Flutter…). */
  technos: string[];
  /** Thème énoncé (sombre/clair) ou automatique. */
  theme: Theme;
  /** Titre court de la demande (pour l'artefact / le plan). */
  titre: string;
  /** Ce que gen3 a compris — reformulation fidèle de l'intervention. */
  reformulation: string;
}

/** Règles de TYPE DE PRODUIT : première expression correspondante = type. */
const REGLES_TYPE: ReadonlyArray<{ type: TypeProduit; motif: RegExp }> = [
  { type: "e-commerce", motif: new RegExp(`${U_START}(?:e[- ]?commerce|e[- ]?shop|boutique\\s+en\\s+ligne|magasin\\s+en\\s+ligne|site\\s+(?:marchand|de\\s+vente|de\\s+vente\\s+en\\s+ligne)|online\\s+store|shop|marketplace)`, "iu") },
  { type: "dashboard", motif: new RegExp(`${U_START}(?:tableau(?:x)?\\s+de\\s+bord|dashboard|back[- ]?office|interface\\s+d[''’]administration|admin\\s+panel|analytics)`, "iu") },
  { type: "app-mobile", motif: new RegExp(`${U_START}(?:application\\s+mobile|app\\s+mobile|mobile\\s+app|application\\s+(?:android|ios|iphone)|app\\s+(?:android|ios|iphone)|appli\\s+(?:mobile|android|ios))`, "iu") },
  { type: "landing-page", motif: new RegExp(`${U_START}(?:landing\\s*page|page\\s+d[''’]atterrissage|one[- ]pager)`, "iu") },
  { type: "portfolio", motif: new RegExp(`${U_START}(?:portfolio|book\\s+(?:photo|en\\s+ligne)|site\\s+de\\s+pr[ée]sentation\\s+personnel|showcase)`, "iu") },
  { type: "jeu", motif: new RegExp(`${U_START}(?:jeu\\s+(?:web|vid[ée]o|en\\s+ligne|de\\s+plateau\\s+en\\s+ligne)|game|jeu)`, "iu") },
  { type: "site-vitrine", motif: new RegExp(`${U_START}(?:site\\s+(?:web\\s+)?vitrine|site\\s+(?:web|internet|de\\s+pr[ée]sentation)|website|site\\s+internet)`, "iu") },
  { type: "web-app", motif: new RegExp(`${U_START}(?:application\\s+web|app\\s+web|web\\s*app|application(?:\\s+(?:en\\s+ligne|interactive|compl[èe]te))?|plateforme|portail|logiciel|outil\\s+(?:web|en\\s+ligne|interne)|page\\s+web\\s+(?:interactive|dynamique))`, "iu") },
];

/** Domaines métier : le libellé EST la valeur extraite. */
const REGLES_DOMAINE: ReadonlyArray<{ label: string; motif: RegExp }> = [
  { label: "restaurant", motif: new RegExp(`${U_START}(?:restaurant|pizzeria|boulangerie|caf[ée]|brasserie|traiteur|menu\\s+du\\s+jour)`, "iu") },
  { label: "e-commerce", motif: new RegExp(`${U_START}(?:vente|vendre|boutique|produits?|panier|catalogue\\s+de\\s+produits)`, "iu") },
  { label: "immobilier", motif: new RegExp(`${U_START}(?:immobilier|agence\\s+immobili[èe]re|annonces?\\s+immobili[èe]res?|biens?\\s+[àa]\\s+vendre|locations?\\s+(?:saisonni[èe]res?|immobili[èe]res?))`, "iu") },
  { label: "santé", motif: new RegExp(`${U_START}(?:sant[ée]|m[ée]dical|m[ée]decin|cabinet|dentiste|kinn[ée]th[ée]rapie|kin[ée]|psychologue|patients?|t[ée]l[ée]-?consultation)`, "iu") },
  { label: "éducation", motif: new RegExp(`${U_START}(?:[ée]cole|cours|formations?|[ée]tudiants?|e[- ]?learning|prof\\s+en\\s+ligne|tutorat|quiz\\s+p[ée]dagogique)`, "iu") },
  { label: "sport", motif: new RegExp(`${U_START}(?:sport|gym|fitness|salle\\s+de\\s+sport|coaching\\s+sportif|entra[îi]nement)`, "iu") },
  { label: "voyage", motif: new RegExp(`${U_START}(?:voyage|voyages|agence\\s+de\\s+voyage|r[ée]servations?\\s+(?:d[''’]?h[ôo]tel|de\\s+vol)|tourisme|circuits?)`, "iu") },
  { label: "événementiel", motif: new RegExp(`${U_START}(?:[ée]v[ée]nement|mariage|anniversaire|concert|festival|billetterie|r[ée]servation\\s+de\\s+places?)`, "iu") },
  { label: "immobilier-pro", motif: new RegExp(`${U_START}(?:btp|chantier|artisan|ma[çc]on|plombier|[ée]lectricien|devis\\s+(?:en\\s+ligne|travaux))`, "iu") },
  { label: "associatif", motif: new RegExp(`${U_START}(?:association|ONG|b[ée]n[ée]voles?|don(s)?\\s+en\\s+ligne|crowdfunding|financement\\s+participatif)`, "iu") },
  { label: "media", motif: new RegExp(`${U_START}(?:blog|m[ée]dias?|magazine|actualit[ée]s?|articles?\\s+en\\s+ligne|podcast|newsletter)`, "iu") },
  { label: "agence", motif: new RegExp(`${U_START}(?:agence|freelance|consultant|prestataire|studio\\s+de\\s+cr[ée]ation)`, "iu") },
  { label: "rh", motif: new RegExp(`${U_START}(?:recrutement|candidatures?|cv|emploi|job|rh\\b|ressources\\s+humaines)`, "iu") },
  { label: "finance", motif: new RegExp(`${U_START}(?:factures?|devis|comptabilit[ée]|budget|finances?|paiement\\s+de\\s+factures)`, "iu") },
];

/** Fonctionnalités reconnues : libellé canonique + motif. */
const REGLES_FONCTIONNALITE: ReadonlyArray<{ label: string; motif: RegExp }> = [
  { label: "comptes utilisateurs / connexion", motif: new RegExp(`${U_START}(?:comptes?\\s+utilisateurs?|inscriptions?|connexions?|login|authentification|auth\\b|se\\s+connecter|members?\\s+area|espace\\s+(?:membre|client))`, "iu") },
  { label: "paiement en ligne", motif: new RegExp(`${U_START}(?:paiement(?:s)?\\s+(?:en\\s+ligne|par\\s+carte|s[ée]curis[ée])?|payer|stripe|paypal|checkout|caisse|souscription|abonnement\\s+(?:payant|mensuel))`, "iu") },
  { label: "panier / catalogue", motif: new RegExp(`${U_START}(?:panier|catalogue|fiche\\s+produit|gestion\\s+des\\s+produits|stock|inventory)`, "iu") },
  { label: "réservation / rendez-vous", motif: new RegExp(`${U_START}(?:r[ée]servation|Rendez\\s*-?vous|rdv|booking|planifier\\s+un\\s+cr[ée]neau|agenda\\s+de\\s+r[ée]servation)`, "iu") },
  { label: "chat / messagerie", motif: new RegExp(`${U_START}(?:chat|messagerie|messages?\\s+en\\s+temps\\s+r[ée]el|t[ée]l[ée]phone\\s+via|support\\s+en\\s+direct|live\\s+chat)`, "iu") },
  { label: "blog / articles", motif: new RegExp(`${U_START}(?:blog|articles?|actualit[ée]s|publications?|news)`, "iu") },
  { label: "galerie photos / vidéos", motif: new RegExp(`${U_START}(?:galeries?|photos?|vid[ée]os?|portfolios?\\s+d[''’]images|carrousel|slideshow)`, "iu") },
  { label: "recherche interne", motif: new RegExp(`${U_START}(?:barre\\s+de\\s+recherche|recherch\\p{L}*\\s+(?:des\\s+)?(?:produits|articles|annonces)|filtres?\\s+de\\s+recherche|search)`, "iu") },
  { label: "notifications", motif: new RegExp(`${U_START}(?:notifications?|alertes?\\s+(?:push|e[- ]?mail|sms))`, "iu") },
  { label: "carte / géolocalisation", motif: new RegExp(`${U_START}(?:carte\\s+(?:interactive|de\\s+localisation)|g[ée]olocalisation|google\\s+maps|localisation\\s+des\\s+(?:magasins|restaurants|points))`, "iu") },
  { label: "multi-langue", motif: new RegExp(`${U_START}(?:multilingue|multi[- ]langue|plusieurs\\s+langues|traduction\\s+(?:automatique|du\\s+site)|i18n)`, "iu") },
  { label: "mode sombre / clair", motif: new RegExp(`${U_START}(?:mode\\s+(?:sombre|clair)|dark\\s+mode|light\\s+mode|th[èe]me\\s+(?:sombre|clair))`, "iu") },
  { label: "statistiques / analytics", motif: new RegExp(`${U_START}(?:statistiques?|analytics|suivi\\s+des\\s+visiteurs|tableau\\s+de\\s+bord\\s+de\\s+mesure|kpi)`, "iu") },
  { label: "téléversement de fichiers", motif: new RegExp(`${U_START}(?:t[ée]l[ée]versement|upload|joindre\\s+des\\s+fichiers|import\\s+de\\s+fichiers)`, "iu") },
  { label: "sauvegarde des données", motif: new RegExp(`${U_START}(?:sauvegard\\p{L}*\\s+(?:des?\\s+)?(?:donn[ée]es|r[ée]sultats|informations)|base\\s+de\\s+donn[ée]es|persistance|enregistr\\p{L}*\\s+les\\s+donn[ée]es|database)`, "iu") },
  { label: "forum / commentaires", motif: new RegExp(`${U_START}(?:forum|commentaires?|avis\\s+(?:clients?|utilisateurs?)|notes?\\s+et\\s+avis)`, "iu") },
  { label: "newsletter / contact", motif: new RegExp(`${U_START}(?:newsletter|formulaire\\s+de\\s+contact|contact|nous\\s+contacter)`, "iu") },
];

/** Technologies reconnues (libellé d'affichage + motif). */
const REGLES_TECHNO: ReadonlyArray<{ label: string; motif: RegExp }> = [
  { label: "Next.js", motif: new RegExp(`${U_START}next\\.?js`, "iu") },
  { label: "React", motif: new RegExp(`${U_START}react(?:\\.?js|\\s+native)?|jsx`, "iu") },
  { label: "Vue", motif: new RegExp(`${U_START}vue(?:\\.?js)?`, "iu") },
  { label: "Angular", motif: new RegExp(`${U_START}angular`, "iu") },
  { label: "Svelte", motif: new RegExp(`${U_START}svelte`, "iu") },
  { label: "HTML/CSS/JS", motif: new RegExp(`${U_START}(?:html|css|javascript|vanilla\\s+js)`, "iu") },
  { label: "Tailwind", motif: new RegExp(`${U_START}tailwind`, "iu") },
  { label: "Flutter", motif: new RegExp(`${U_START}flutter`, "iu") },
  { label: "React Native", motif: new RegExp(`${U_START}react\\s+native`, "iu") },
  { label: "Kotlin", motif: new RegExp(`${U_START}kotlin`, "iu") },
  { label: "Swift", motif: new RegExp(`${U_START}swift`, "iu") },
  { label: "WordPress", motif: new RegExp(`${U_START}wordpress|wp\\b`, "iu") },
];

/** Plateformes : mot-clé → plateforme. */
const REGLES_PLATEFORME: ReadonlyArray<{ plateforme: Plateforme; motif: RegExp }> = [
  { plateforme: "android", motif: new RegExp(`${U_START}android`, "iu") },
  { plateforme: "ios", motif: new RegExp(`${U_START}(?:ios|iphone|ipad)`, "iu") },
  { plateforme: "cross-mobile", motif: new RegExp(`${U_START}(?:flutter|react\\s+native|application\\s+mobile|app\\s+mobile|mobile\\s+app|android\\s+et\\s+(?:ios|iphone))`, "iu") },
  { plateforme: "desktop", motif: new RegExp(`${U_START}(?:application\\s+de\\s+bureau|desktop\\s+app|electron)`, "iu") },
];

/** Libellés lisibles des types de produits (pour la reformulation). */
const LIBELLES_TYPE: Record<TypeProduit, string> = {
  "site-vitrine": "un site vitrine",
  "e-commerce": "un site e-commerce (boutique en ligne)",
  "web-app": "une application web interactive",
  dashboard: "un tableau de bord",
  "app-mobile": "une application mobile",
  "landing-page": "une landing page",
  portfolio: "un portfolio en ligne",
  jeu: "un jeu",
  "autre-web": "un produit web",
};

/* ────────────────────────────────────────────────────────────────────────
 * DÉTECTION PRINCIPALE — comprendre CHAQUE intervention avec précision.
 * ──────────────────────────────────────────────────────────────────────── */

/** Titre court : cœur de la demande, sans formules ni attributs techniques. */
function extraireTitreCreation(message: string): string {
  const objetMatch = message.match(
    /((?:page\s+web|application\s+(?:web|mobile)|app\s+(?:web|mobile)|web\s*app|site\s+(?:web|internet|vitrine|marchand)|site|tableau\s+de\s+bord|dashboard|portfolio|landing\s*page|page\s+d[''’]accueil|boutique\s+en\s+ligne|jeu))\s*(?:de|du|d[''’]|pour|sur|avec)?\s*([^,.;\n]{3,60})/i,
  );
  const coeur = objetMatch?.[2]
    ?.replace(/\s+\b(?:en\s+mode\s+(?:sombre|clair)|[ée]crite?\s+en\s+\p{L}+|avec\s+.*|qui\s+permette.*|pour\s+(?:mon|ma|mes|notre|nos)\s+.*)$/iu, "")
    .trim();
  const majuscule = (texte: string) => texte.charAt(0).toUpperCase() + texte.slice(1);
  if (coeur && coeur.length >= 4) {
    if (coeur.split(/\s+/).length >= 2) return majuscule(coeur);
    if (objetMatch?.[1]) return majuscule(objetMatch[1].toLowerCase());
  }
  const nettoyé = message
    .replace(POLITENESS_RE, "")
    .replace(new RegExp(`${U_START}(?:peux[- ]tu|pourrais[- ]tu|pourriez[- ]tu|tu\\s+peux|je\\s+(?:veux|voudrais|souhait\\p{L}*|aimerais|aurais\\s+besoin\\s+de)|j[''’]ai\\s+besoin\\s+de|[ée]cris|cr[ée]\\p{L}*|g[ée]n[èe]r\\p{L}*|d[ée]velopp\\p{L}*|fais[- ]moi|faites[- ]moi|monte[- ](?:moi|un)|build|create|make|develop)\\s*`, "iu"), "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[,\s-]+|[,\s-]+$/g, "")
    .trim();
  const candidat = nettoyé.length >= 4 ? nettoyé : message.trim();
  return candidat.slice(0, 80) || "Nouveau produit";
}

/** Extrait l'ensemble des libellés reconnus par une famille de règles. */
function extraireLibelles(texte: string, regles: ReadonlyArray<{ label: string; motif: RegExp }>): string[] {
  const trouves: string[] = [];
  for (const regle of regles) {
    if (regle.motif.test(texte)) trouves.push(regle.label);
  }
  return trouves;
}

/** Le type de produit d'après le texte (null si aucun). */
function typeDepuisTexte(texte: string): TypeProduit | null {
  for (const regle of REGLES_TYPE) {
    if (regle.motif.test(texte)) return regle.type;
  }
  return null;
}

/** Plateforme déduite du texte ET du type (un site → web par défaut). */
function plateformeDepuisTexte(texte: string, type: TypeProduit | null): Plateforme {
  for (const regle of REGLES_PLATEFORME) {
    if (regle.motif.test(texte)) return regle.plateforme;
  }
  if (type === "app-mobile") return "cross-mobile";
  return "web";
}

/**
 * COMPRÉHENSION PRÉCISE d'une intervention : la demande est-elle une
 * création d'app/site ? Si oui, tout ce qui a pu être extrait est renvoyé
 * (type, plateforme, domaine, fonctionnalités, technologies, reformulation).
 * La fonction ne décide RIEN d'autre : c'est le moteur qui route.
 */
export function analyserIntentionCreation(texte: string): IntentionCreation | null {
  const brut = texte.trim();
  if (brut.length < 6) return null;
  const lower = brut.toLowerCase();

  if (EXCLUSION_RE.test(lower)) return null;
  if (QUESTION_META_RE.test(brut)) return null;

  const objet = OBJET_PRODUIT_RE.test(lower);
  if (!objet) return null;
  const verbeFort = VERBE_CREATION_RE.test(lower);
  const verbeFaible = VERBE_FAIBLE_RE.test(lower);
  if (!verbeFort && !verbeFaible) return null;

  const type = typeDepuisTexte(lower);
  const domaine = extraireLibelles(lower, REGLES_DOMAINE)[0] ?? null;
  const fonctionnalites = extraireLibelles(lower, REGLES_FONCTIONNALITE);
  const technos = extraireLibelles(lower, REGLES_TECHNO);
  const theme: Theme = /\bsombre|dark\b/iu.test(lower) ? "dark" : /\bclair|light\b/iu.test(lower) ? "light" : "auto";
  const plateforme = plateformeDepuisTexte(lower, type);

  const confiance: IntentionCreation["confiance"] = verbeFort && (type || fonctionnalites.length > 0)
    ? "high"
    : verbeFaible && (type || fonctionnalites.length > 0)
      ? "medium"
      : "low";

  const nomType = type ? LIBELLES_TYPE[type] : "un produit web/app";
  const detailPlateforme =
    plateforme === "android" || plateforme === "ios" || plateforme === "cross-mobile"
      ? ` pour ${plateforme === "cross-mobile" ? "mobile (Android et iOS)" : plateforme}`
      : "";
  const morceaux: string[] = [`Vous souhaitez créer ${nomType}${detailPlateforme}`];
  if (domaine) morceaux.push(`dans le domaine ${domaine.startsWith("e-commerce") ? "du e-commerce" : `« ${domaine} »`}`);
  if (fonctionnalites.length > 0) morceaux.push(`avec : ${fonctionnalites.join(", ")}`);
  if (technos.length > 0) morceaux.push(`en utilisant ${technos.join(", ")}`);
  if (theme !== "auto") morceaux.push(theme === "dark" ? "en mode sombre" : "en mode clair");

  return {
    estCreation: true,
    confiance,
    typeProduit: type,
    plateforme,
    domaine,
    fonctionnalites,
    technos,
    theme,
    titre: extraireTitreCreation(brut),
    reformulation: morceaux.join(", ") + ".",
  };
}

/* ────────────────────────────────────────────────────────────────────────
 * CLARIFICATION — que manque-t-il pour agir avec précision ?
 * ──────────────────────────────────────────────────────────────────────── */

/** Informations essentielles absentes (max 2 questions — jamais un interrogatoire). */
export function informationsManquantes(analyse: IntentionCreation): string[] {
  const manquantes: string[] = [];
  if (!analyse.typeProduit) manquantes.push("type");
  if (analyse.fonctionnalites.length === 0 && analyse.domaine === null) manquantes.push("fonctionnalites");
  return manquantes.slice(0, 2);
}

/** Questions de clarification ciblées, formatées pour l'utilisateur. */
export function questionsDeClarification(analyse: IntentionCreation): string[] {
  const manquantes = informationsManquantes(analyse);
  const questions: string[] = [];
  for (const info of manquantes) {
    if (info === "type") {
      questions.push("Quel type de produit voulez-vous exactement : un site vitrine, une application web interactive, une application mobile ou une boutique en ligne ?");
    } else if (info === "fonctionnalites") {
      questions.push("Quelle est la fonctionnalité principale attendue (ex. : prise de rendez-vous, vente en ligne, galerie photos, comptes utilisateurs) ?");
    }
  }
  return questions;
}

/* ────────────────────────────────────────────────────────────────────────
 * DEMANDE EXPLICITE DE PLAN / DÉTAIL — « donne-moi un plan pour… ».
 * ──────────────────────────────────────────────────────────────────────── */

/** La demande porte explicitement sur un PLAN ou un DÉTAIL étape par étape. */
export function estDemandePlanExplicite(texte: string): boolean {
  const lower = texte.trim().toLowerCase();
  if (lower.length < 6) return false;
  return DEMANDE_PLAN_RE.test(lower);
}

/* ────────────────────────────────────────────────────────────────────────
 * SUIVI CONTEXTUEL — l'utilisateur répond aux questions de clarification.
 * ──────────────────────────────────────────────────────────────────────── */

export interface TourHistorique {
  role: "user" | "assistant" | "system";
  content: string;
}

/** Le message assistant est-il MA question de clarification de création ?
 *  (marqueur 🔄 + mention explicite du type/fonctionnalité à préciser) */
export function estQuestionClarificationCreation(content: string): boolean {
  if (!content.startsWith("🔄 Précision")) return false;
  const sansUrls = content.replace(/\[[^\]]*\]\([^)]*\)/g, " ").replace(/https?:\/\/\S+/g, " ");
  if (!sansUrls.includes("?")) return false;
  return new RegExp(
    `${U_START}(?:quel\\s+type\\s+de\\s+produit|quelle\\s+est\\s+la\\s+fonctionnalit[ée]|type\\s+de\\s+produit\\s+voulez|fonctionnalit[ée]\\s+principale)`,
    "iu",
  ).test(sansUrls);
}

/**
 * Résout une création à partir du fil : si l'utilisateur répond à mes
 * questions de clarification (aucune réponse complète intervenue entre-temps),
 * la demande d'origine est FUSIONNÉE avec les nouvelles précisions.
 */
export function resoudreCreationDepuisContexte(
  message: string,
  historique: TourHistorique[] = [],
): { analyse: IntentionCreation; source: "direct" | "contexte" } | null {
  const trimmed = message.trim();
  if (!trimmed) return null;

  const direct = analyserIntentionCreation(trimmed);
  if (direct) return { analyse: direct, source: "direct" };
  if (REFUS_RE.test(trimmed)) return null;

  // Suivi : le dernier message assistant doit être MA question de clarification.
  let derniereAssistant: TourHistorique | null = null;
  for (let i = historique.length - 1; i >= 0; i -= 1) {
    const tour = historique[i];
    if (!tour || tour.role === "system") continue;
    if (tour.role === "assistant") {
      derniereAssistant = tour;
      continue;
    }
    break;
  }
  if (!derniereAssistant || !estQuestionClarificationCreation(derniereAssistant.content)) return null;

  // La demande d'origine doit être la DERNIÈRE demande utilisateur du fil.
  let origine: IntentionCreation | null = null;
  for (let i = historique.length - 1; i >= 0; i -= 1) {
    const tour = historique[i];
    if (!tour || tour.role === "system") continue;
    if (tour.role === "assistant") {
      if (!estQuestionClarificationCreation(tour.content)) return null;
      continue;
    }
    origine = analyserIntentionCreation(tour.content);
    break;
  }
  if (!origine) return null;

  // La réponse doit APPORTER une précision (type, domaine, fonctionnalité,
  // technologie, thème ou plateforme) : un message sans aucun apport n'est
  // PAS une réponse à la question — le flux normal prend le relais (jamais
  // de génération déclenchée par un message hors sujet).
  const precis = analyserIntentionCreationPrecisions(trimmed);
  const apporteQuelqueChose =
    precis.type !== null ||
    precis.domaine !== null ||
    precis.fonctionnalites.length > 0 ||
    precis.technos.length > 0 ||
    precis.theme !== "auto" ||
    precis.plateforme !== "indeterminee";
  if (!apporteQuelqueChose) return null;
  const fusionnee: IntentionCreation = {
    ...origine,
    typeProduit: origine.typeProduit ?? precis.type,
    plateforme: precis.plateforme !== "indeterminee" ? precis.plateforme : origine.plateforme,
    domaine: origine.domaine ?? precis.domaine,
    fonctionnalites: precis.fonctionnalites.length > 0 ? [...new Set([...origine.fonctionnalites, ...precis.fonctionnalites])] : origine.fonctionnalites,
    technos: precis.technos.length > 0 ? [...new Set([...origine.technos, ...precis.technos])] : origine.technos,
    theme: precis.theme !== "auto" ? precis.theme : origine.theme,
    confiance: "high",
    reformulation: reconstruireReformulation(origine, precis),
  };
  return { analyse: fusionnee, source: "contexte" };
}

/** Précisions nues extraites d'une réponse courte (« une app de restaurant avec rendez-vous »). */
function analyserIntentionCreationPrecisions(texte: string): {
  type: TypeProduit | null;
  plateforme: Plateforme;
  domaine: string | null;
  fonctionnalites: string[];
  technos: string[];
  theme: Theme;
} {
  const lower = texte.trim().toLowerCase();
  return {
    type: typeDepuisTexte(lower),
    plateforme: plateformeDepuisTexte(lower, null),
    domaine: extraireLibelles(lower, REGLES_DOMAINE)[0] ?? null,
    fonctionnalites: extraireLibelles(lower, REGLES_FONCTIONNALITE),
    technos: extraireLibelles(lower, REGLES_TECHNO),
    theme: /\bsombre|dark\b/iu.test(lower) ? "dark" : /\bclair|light\b/iu.test(lower) ? "light" : "auto",
  };
}

/** Reconstruit la reformulation après fusion (origine + précisions). */
function reconstruireReformulation(
  origine: IntentionCreation,
  precis: ReturnType<typeof analyserIntentionCreationPrecisions>,
): string {
  const type = origine.typeProduit ?? precis.type;
  const nomType = type ? LIBELLES_TYPE[type] : "un produit web/app";
  const plateforme = precis.plateforme !== "indeterminee" ? precis.plateforme : origine.plateforme;
  const detailPlateforme =
    plateforme === "android" || plateforme === "ios" || plateforme === "cross-mobile"
      ? ` pour ${plateforme === "cross-mobile" ? "mobile (Android et iOS)" : plateforme}`
      : "";
  const domaine = origine.domaine ?? precis.domaine;
  const fonctionnalites = precis.fonctionnalites.length > 0
    ? [...new Set([...origine.fonctionnalites, ...precis.fonctionnalites])]
    : origine.fonctionnalites;
  const technos = precis.technos.length > 0 ? [...new Set([...origine.technos, ...precis.technos])] : origine.technos;
  const morceaux: string[] = [`Vous souhaitez créer ${nomType}${detailPlateforme}`];
  if (domaine) morceaux.push(`dans le domaine ${domaine.startsWith("e-commerce") ? "du e-commerce" : `« ${domaine} »`}`);
  if (fonctionnalites.length > 0) morceaux.push(`avec : ${fonctionnalites.join(", ")}`);
  if (technos.length > 0) morceaux.push(`en utilisant ${technos.join(", ")}`);
  return morceaux.join(", ") + ".";
}
