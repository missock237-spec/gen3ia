/**
 * RESPONSE INTELLIGENCE — ① Intent Analyzer
 *
 * Classifie la demande de l'utilisateur en catégorie de réponse, profondeur
 * attendue et besoins de format. Déterministe, pur, zéro IO — il alimente le
 * Structure Selector (②) puis le Response Composer (③) ; il ne modifie JAMAIS
 * le contenu généré (le moteur compose, nous structurons).
 *
 * Catégories : simple · analyse · recherche · comparaison · calcul ·
 * programmation · tutoriel · document · multimodal.
 */

export type CategorieReponse =
  | "simple"
  | "analyse"
  | "recherche"
  | "comparaison"
  | "calcul"
  | "programmation"
  | "tutoriel"
  | "document"
  | "multimodal";

export type ProfondeurReponse = "bref" | "standard" | "approfondi";

export interface IntentionAnalysee {
  categorie: CategorieReponse;
  profondeur: ProfondeurReponse;
  /** Tableaux attendus (comparaisons, listes de données). */
  tableaux: boolean;
  /** Code attendu (programmation, scripts, requêtes). */
  code: boolean;
  /** Sources/références attendues (recherche, prix, actualités). */
  sources: boolean;
  /** Étapes numérotées attendues (tutoriel, procédure). */
  etapes: boolean;
}

const REGEX_DOCUMENT = /\b(rapport|document|fichier|pdf|docx|xlsx|pptx|csv|contrat|présentation|presentation|slide)\b/i;
const REGEX_PROGRAMMATION =
  /\b(code|coder|programme|script|fonction|classe|bug|erreur|stacktrace|exception|api|sql|regex|python|javascript|typescript|java\b|rust|go\b|c\+\+|react|node|html|css|algorithme|refactor|debug|compile|npm|git)\b/i;
const REGEX_CALCUL =
  /\b(calcule|calculer|combien|somme|total|moyenne|pourcentage|taux|conversion|convertir|divise|multiplie|ajoute|soustrait|intérêt|interet|prix total|reste|équation|equation|dérivée|derivee|intégrale|integral)\b/i;
const REGEX_COMPARAISON =
  /\b(compar\w+|différence|difference|plutôt|plutot|mieux|meilleur|contre|vs\b|versus|avantages?|inconvénients?|inconvenients?|quel choisir|lequel)\b/i;
const REGEX_TUTORIEL =
  /\b(comment (faire|créer|creer|installer|configurer|utiliser|démarrer|demarrer|mettre)|tutoriel|tuto|guide|étapes?|etapes?|pas à pas|pas a pas|démonstration|demonstration)\b/i;
const REGEX_RECHERCHE =
  /\b(recherch\w*|cherch\w*|actualit\w*|news|dernier[èe]?s?|prix\b|tarif|météo|meteo|cours du|tendances?|sources?|références?|references?|informe|surveill)\b/i;
const REGEX_MULTIMODAL =
  /\b(image|photo|capture|schéma|schema|diagramme|graphique|courbe|tableau de bord|audio|vidéo|video|fichier joint|pièce jointe|piece jointe|montre|décris l'image|décris l'image)\b/i;
const REGEX_ANALYSE =
  /\b(analys\w*|explique|pourquoi|évalue|evalue|interprète|interprete|signifie|enjeux?|impact|risques?|diagnostic|synthèse|synthese|résume|resume|bilan)\b/i;

/** Indices de profondeur explicites. */
const REGEX_BREF = /\b(brièvement|brievement|en bref|rapidement|réponds vite|une phrase|court|concis|résumé en)\b/i;
const REGEX_APPROFONDI =
  /\b(en détail|detaille|détaillé|detaille|approfondi|exhaustif|complet|long|précisément|precisement|pas à pas complet|profond)\b/i;

/** Tableaux : comparaison, classement, données tabulaires explicites. */
const REGEX_TABLEAU =
  /\b(compar\w*|tableau|classement|liste de|différence|difference|critères?|criteres?|vs\b|versus|spécifications?|specifications?|tarifs?)\b/i;

/**
 * Analyse l'intention de réponse depuis le message utilisateur.
 * Ordre de priorité : document → calcul → multimodal → comparaison →
 * programmation (sauf si la comparaison est explicite et le code non demandé)
 * → tutoriel → recherche → analyse → simple (les intentions d'ACTION
 * outillée priment sur les questions de fond).
 */
export function analyserIntention(message: string, contexte?: { piecesJointes?: number }): IntentionAnalysee {
  const texte = (message ?? "").trim();
  const aImageJointe = (contexte?.piecesJointes ?? 0) > 0;

  // Verbes qui DEMANDENT du code : ils priment sur un mot « comparaison »
  // incidental (« compare le code suivant » reste de la programmation).
  const demandeCode = /\b(écris|ecris|écrire|ecrire|implément\w*|implement\w*|corrige|refactore|fonction qui|script qui|classe qui)\b/i.test(texte);

  let categorie: CategorieReponse = "simple";
  if (REGEX_DOCUMENT.test(texte)) categorie = "document";
  else if (REGEX_CALCUL.test(texte)) categorie = "calcul";
  else if (aImageJointe && REGEX_MULTIMODAL.test(texte)) categorie = "multimodal";
  else if (REGEX_COMPARAISON.test(texte) && !demandeCode) categorie = "comparaison";
  else if (REGEX_PROGRAMMATION.test(texte)) categorie = "programmation";
  else if (REGEX_TUTORIEL.test(texte)) categorie = "tutoriel";
  else if (REGEX_RECHERCHE.test(texte)) categorie = "recherche";
  else if (REGEX_ANALYSE.test(texte)) categorie = "analyse";

  // Profondeur : explicite d'abord, sinon selon la longueur et la catégorie.
  let profondeur: ProfondeurReponse = "standard";
  if (REGEX_BREF.test(texte)) profondeur = "bref";
  else if (REGEX_APPROFONDI.test(texte) || texte.length > 400 || categorie === "tutoriel" || categorie === "document")
    profondeur = "approfondi";
  else if (categorie === "simple" && texte.length < 60) profondeur = "bref";

  return {
    categorie,
    profondeur,
    tableaux: REGEX_TABLEAU.test(texte) || categorie === "comparaison",
    code: categorie === "programmation",
    sources: categorie === "recherche" || REGEX_RECHERCHE.test(texte),
    etapes: categorie === "tutoriel" || profondeur === "approfondi",
  };
}
