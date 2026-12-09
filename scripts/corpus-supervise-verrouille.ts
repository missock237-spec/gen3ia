/**
 * CORPUS SUPERVISÉ VERROUILLÉ — connaissances exactes réelles, 14 domaines × 12 faits.
 *
 * RESTAURATION (2026-12-09, dette data-couplée 85c47bc) : ce module est
 * repris VERBATIM de l'historique git (d40c469) après la perte de l'original
 * au recyclage du sandbox du 2026-11-29. Il sert de corpus
 * d'ENSEIGNEMENT au protocole d'entraînement supervisé
 * (tests/entrainement-supervise-gen3) : les 168 faits n'appartiennent PAS au
 * corpus canonique de démarrage (CORPUS_GEN3) — le contraste avant/après du
 * protocole redevient donc RÉEL (baseline mesurée sur un savoir absent).
 * L'adaptateur (scripts/corpus-supervise.ts, CORPUS_GEN3) reste le corpus
 * des AUTRES bancs (MMLU, décodeur masqué, robustesse, distillation).
 *
 * FORMAT VERROUILLÉ (validé par le banc v2 et la sonde à l'échelle 2713 paires) :
 *   S1 : "{Cap(Ax)} {X} est {A1}."          — dernier mot d'A1 = catégorie (nom, pas d'adjectif)
 *   S2 : "{A2} permet de {VC}."             — dernier mot de VC = cible fonctionnelle
 *   → faits extraits : (x, est, catégorie) + (catégorie, permet, cible)
 *   → DÉDUCTION obtenable : (x, permet, cible) — jamais enseignée comme telle.
 *
 * Les catégories sont UNIQUES par concept (ou compatibles si partagées) pour
 * que chaque déduction reste correcte. Connaissances réelles, stables,
 * vérifiables — aucune invention.
 */

export interface EntreeSavant {
  /** Concept enseigné (un seul mot-clé, sans trait d'union ni chiffre). */
  x: string;
  /** Article du motif (« la », « le », « l' », « » = sans article). */
  ax: string;
  /** Attribut de S1 — DERNIER mot = catégorie. */
  a1: string;
  /** Sujet de S2 (article + catégorie, capitalisé). */
  a2: string;
  /** S2 après « permet de » — DERNIER mot = cible fonctionnelle. */
  vc: string;
  /** Cible fonctionnelle attendue (contrôle de cohérence). */
  c: string;
}

export interface DomaineSavant {
  nom: string;
  entrees: EntreeSavant[];
}

type Ligne = [string, string, string, string, string, string];

const e = (l: Ligne): EntreeSavant => ({ x: l[0], ax: l[1], a1: l[2], a2: l[3], vc: l[4], c: l[5] });

export const DOMAINES: DomaineSavant[] = [
  {
    nom: "biologie",
    entrees: [
      e(["mitochondrie", "la", "une centrale", "La centrale", "fournir l'énergie", "énergie"]),
      e(["ribosome", "le", "une fabrique", "La fabrique", "assembler les protéines", "protéines"]),
      e(["chloroplaste", "le", "un laboratoire", "Le laboratoire", "transformer la lumière", "lumière"]),
      e(["noyau", "le", "un centre", "Le centre", "garder les programmes", "programmes"]),
      e(["ADN", "l'", "une archive", "L'archive", "coder les caractères", "caractères"]),
      e(["enzyme", "la", "un accélérateur", "L'accélérateur", "accélérer les transformations", "transformations"]),
      e(["membrane", "la", "une barrière", "La barrière", "filtrer les échanges", "échanges"]),
      e(["globule", "le", "un transporteur", "Le transporteur", "véhiculer l'oxygène", "oxygène"]),
      e(["neurone", "le", "un relais", "Le relais", "relayer les signaux", "signaux"]),
      e(["vaccination", "la", "un exercice", "L'exercice", "préparer la défense", "défense"]),
      e(["anticorps", "le", "une sentinelle", "La sentinelle", "reconnaître les intrus", "intrus"]),
      e(["bactérie", "la", "un microbe", "Le microbe", "décomposer la matière", "matière"]),
    ],
  },
  {
    nom: "astronomie",
    entrees: [
      e(["pulsar", "le", "un phare", "Le phare", "balayer le ciel", "ciel"]),
      e(["supernova", "la", "une explosion", "L'explosion", "semer les éléments", "éléments"]),
      e(["galaxie", "la", "une cité", "La cité", "regrouper les étoiles", "étoiles"]),
      e(["comète", "la", "un voyageur", "Le voyageur", "transporter la glace", "glace"]),
      e(["astéroïde", "le", "un vestige", "Le vestige", "conserver les origines", "origines"]),
      e(["exoplanète", "la", "une planète", "La planète", "élargir les catalogues", "catalogues"]),
      e(["télescope", "le", "une lunette", "La lunette", "collecter la lumière", "lumière"]),
      e(["aurore", "l'", "un rideau céleste", "Le rideau", "illuminer les pôles", "pôles"]),
      e(["gravité", "la", "une attraction", "L'attraction", "lier les orbites", "orbites"]),
      e(["éclipse", "la", "une superposition", "La superposition", "voiler les astres", "astres"]),
      e(["expansion", "l'", "une dilatation", "La dilatation", "espacer les galaxies", "galaxies"]),
      e(["orbite", "l'", "un chemin", "Le chemin", "guider les planètes", "planètes"]),
    ],
  },
  {
    nom: "histoire",
    entrees: [
      e(["Bastille", "la", "une forteresse", "La forteresse", "contrôler la ville", "ville"]),
      e(["Gutenberg", "", "un imprimeur", "L'imprimeur", "diffuser les livres", "livres"]),
      e(["imprimerie", "l'", "une manufacture", "La manufacture", "multiplier les textes", "textes"]),
      e(["révolution", "la", "une secousse", "La secousse", "renverser les ordres", "ordres"]),
      e(["Napoléon", "", "un empereur", "L'empereur", "redessiner les frontières", "frontières"]),
      e(["Waterloo", "", "une défaite", "La défaite", "terminer les ambitions", "ambitions"]),
      e(["vapeur", "la", "une force", "La force", "mécaniser les usines", "usines"]),
      e(["industrialisation", "l'", "une transformation", "La transformation", "accélérer les productions", "productions"]),
      e(["Rome", "", "un pivot", "Le pivot", "relier les provinces", "provinces"]),
      e(["Colisée", "le", "une arène", "L'arène", "accueillir les spectacles", "spectacles"]),
      e(["pyramide", "la", "un tombeau", "Le tombeau", "abriter les pharaons", "pharaons"]),
      e(["hiéroglyphe", "l'", "une écriture", "L'écriture", "consigner les hymnes", "hymnes"]),
    ],
  },
  {
    nom: "geographie",
    entrees: [
      e(["Amazonie", "l'", "une forêt", "La forêt", "réguler le climat", "climat"]),
      e(["Sahara", "le", "un désert", "Le désert", "fertiliser la jungle", "jungle"]),
      e(["Himalaya", "le", "une chaîne", "La chaîne", "alimenter les fleuves", "fleuves"]),
      e(["Everest", "l'", "un sommet", "Le sommet", "couronner les expéditions", "expéditions"]),
      e(["Nil", "le", "un fleuve", "Le fleuve", "fertiliser les terres", "terres"]),
      e(["Pacifique", "le", "un océan", "L'océan", "relier les continents", "continents"]),
      e(["abysse", "l'", "une fosse", "La fosse", "sonder les profondeurs", "profondeurs"]),
      e(["mangrove", "la", "un rempart", "Le rempart", "protéger les rivages", "rivages"]),
      e(["névé", "le", "un stock de neige", "Le stock", "nourrir les rivières", "rivières"]),
      e(["Kilimandjaro", "le", "un volcan", "Le volcan", "dominer la savane", "savane"]),
      e(["delta", "le", "un exutoire", "L'exutoire", "distribuer les limons", "limons"]),
      e(["équateur", "le", "une ligne", "La ligne", "séparer les hémisphères", "hémisphères"]),
    ],
  },
  {
    nom: "physique",
    entrees: [
      e(["photon", "le", "un quantum", "Le quantum", "transporter l'énergie", "énergie"]),
      e(["électron", "l'", "un porteur", "Le porteur", "animer les circuits", "circuits"]),
      e(["proton", "le", "un nucléon", "Le nucléon", "stabiliser l'atome", "atome"]),
      e(["fission", "la", "une rupture", "La rupture", "libérer l'énergie", "énergie"]),
      e(["fusion", "la", "une union", "L'union", "alimenter les étoiles", "étoiles"]),
      e(["radar", "le", "un détecteur", "Le détecteur", "localiser les avions", "avions"]),
      e(["transistor", "le", "un interrupteur", "L'interrupteur", "commander les calculs", "calculs"]),
      e(["conduction", "la", "un transfert", "Le transfert", "chauffer les manches", "manches"]),
      e(["entropie", "l'", "une mesure", "La mesure", "orienter les irréversibles", "irréversibles"]),
      e(["onde", "la", "une propagation", "La propagation", "transporter les signaux", "signaux"]),
      e(["sonar", "le", "une oreille", "L'oreille", "localiser les obstacles", "obstacles"]),
      e(["aimant", "l'", "un corps magnétique", "Le corps", "orienter les boussoles", "boussoles"]),
    ],
  },
  {
    nom: "chimie",
    entrees: [
      e(["atome", "le", "une brique", "La brique", "composer la matière", "matière"]),
      e(["molécule", "la", "un assemblage", "L'assemblage", "définir les propriétés", "propriétés"]),
      e(["catalyseur", "le", "un médiateur", "Le médiateur", "abaisser les seuils", "seuils"]),
      e(["acide", "l'", "une solution", "La solution", "attaquer les métaux", "métaux"]),
      e(["sel", "le", "un cristal", "Le cristal", "assaisonner les mets", "mets"]),
      e(["distillation", "la", "une séparation", "La séparation", "purifier les essences", "essences"]),
      e(["combustion", "la", "une réaction", "La réaction", "libérer la chaleur", "chaleur"]),
      e(["oxydation", "l'", "une dégradation", "La dégradation", "ternir les surfaces", "surfaces"]),
      e(["polymère", "le", "une suite", "La suite", "former les plastiques", "plastiques"]),
      e(["diamant", "le", "un éclat", "L'éclat", "trancher les roches", "roches"]),
      e(["alliage", "le", "un mélange", "Le mélange", "renforcer les outils", "outils"]),
      e(["période", "la", "une rangée", "La rangée", "organiser les éléments", "éléments"]),
    ],
  },
  {
    nom: "medecine",
    entrees: [
      e(["antibiotique", "l'", "une arme", "L'arme", "cibler les bactéries", "bactéries"]),
      e(["virus", "le", "un parasite", "Le parasite", "détourner les cellules", "cellules"]),
      e(["immunité", "l'", "une protection", "La protection", "bloquer les récidives", "récidives"]),
      e(["cœur", "le", "une pompe", "La pompe", "propulser le sang vers les organes", "organes"]),
      e(["artère", "l'", "un conduit", "Le conduit", "distribuer le sang", "sang"]),
      e(["poumon", "le", "un soufflet", "Le soufflet", "renouveler l'air", "air"]),
      e(["synapse", "la", "une jonction", "La jonction", "relayer les messages", "messages"]),
      e(["muscle", "le", "un moteur", "Le moteur", "actionner les mouvements", "mouvements"]),
      e(["squelette", "le", "une charpente", "La charpente", "soutenir l'organisme", "organisme"]),
      e(["circulation", "la", "une boucle", "La boucle", "irriguer les organes", "organes"]),
      e(["diagnostic", "le", "un examen", "L'examen", "éclairer les traitements", "traitements"]),
      e(["hygiène", "l'", "une discipline", "La discipline", "prévenir les infections", "infections"]),
    ],
  },
  {
    nom: "economie",
    entrees: [
      e(["inflation", "l'", "une hausse", "La hausse", "éroder les budgets", "budgets"]),
      e(["monnaie", "la", "un étalon", "L'étalon", "mesurer les valeurs", "valeurs"]),
      e(["banque", "la", "une gardienne", "La gardienne", "réguler les taux", "taux"]),
      e(["PIB", "le", "un compteur", "Le compteur", "additionner les richesses", "richesses"]),
      e(["importation", "l'", "un flux", "Le flux", "élargir les choix", "choix"]),
      e(["exportation", "l'", "un débouché", "Le débouché", "équilibrer les recettes", "recettes"]),
      e(["marché", "le", "une rencontre", "La rencontre", "confronter les offres", "offres"]),
      e(["concurrence", "la", "une émulation", "L'émulation", "abaisser les tarifs", "tarifs"]),
      e(["impôt", "l'", "une contribution", "La contribution", "financer les services", "services"]),
      e(["épargne", "l'", "une provision", "La provision", "amortir les accidents", "accidents"]),
      e(["investissement", "l'", "un pari", "Le pari", "augmenter les capacités", "capacités"]),
      e(["chômage", "le", "une inactivité", "L'inactivité", "révéler les difficultés", "difficultés"]),
    ],
  },
  {
    nom: "droit",
    entrees: [
      e(["constitution", "la", "un socle", "Le socle", "borner les pouvoirs", "pouvoirs"]),
      e(["loi", "la", "une règle", "La règle", "ordonner les conduites", "conduites"]),
      e(["décret", "le", "une norme", "La norme", "préciser les lois", "lois"]),
      e(["contrat", "le", "une promesse", "La promesse", "lier les parties", "parties"]),
      e(["tribunal", "le", "une instance", "L'instance", "trancher les litiges", "litiges"]),
      e(["juge", "le", "un arbitre", "L'arbitre", "statuer les causes", "causes"]),
      e(["avocat", "le", "un défenseur", "Le défenseur", "protéger les intérêts", "intérêts"]),
      e(["preuve", "la", "un indice", "L'indice", "persuader les juges", "juges"]),
      e(["propriété", "la", "une garantie", "La garantie", "sécuriser les biens", "biens"]),
      e(["héritage", "l'", "une transmission", "La transmission", "prolonger les volontés", "volontés"]),
      e(["justice", "la", "une balance", "La balance", "équilibrer les jugements", "jugements"]),
      e(["présomption", "la", "une sauvegarde", "La sauvegarde", "protéger les accusés", "accusés"]),
    ],
  },
  {
    nom: "arts",
    entrees: [
      e(["fresque", "la", "une peinture", "La peinture", "narrer les épopées", "épopées"]),
      e(["mosaïque", "la", "un pavage", "Le pavage", "orner les sols", "sols"]),
      e(["sculpture", "la", "un volume", "Le volume", "incarner les formes", "formes"]),
      e(["aquarelle", "l'", "une technique", "La technique", "délayer les teintes", "teintes"]),
      e(["roman", "le", "un récit", "Le récit", "dérouler les vies", "vies"]),
      e(["poème", "le", "un chant", "Le chant", "cristalliser les émotions", "émotions"]),
      e(["tragédie", "la", "une pièce", "La pièce", "émouvoir les publics", "publics"]),
      e(["comédie", "la", "une farce", "La farce", "dérider les spectateurs", "spectateurs"]),
      e(["opéra", "l'", "une fusion", "La fusion", "unir les arts", "arts"]),
      e(["symphonie", "la", "une architecture", "L'architecture", "déployer les masses", "masses"]),
      e(["sonate", "la", "une conversation", "La conversation", "unir les voix", "voix"]),
      e(["piano", "le", "une lyre moderne", "La lyre", "couvrir les registres", "registres"]),
    ],
  },
  {
    nom: "ecologie",
    entrees: [
      e(["biodiversité", "la", "un patrimoine", "Le patrimoine", "soutenir les équilibres", "équilibres"]),
      e(["écosystème", "l'", "une communauté", "La communauté", "boucler les cycles", "cycles"]),
      e(["pollinisation", "la", "une fécondation", "La fécondation", "enrichir les récoltes", "récoltes"]),
      e(["déforestation", "la", "un recul", "Le recul", "fragiliser les sols", "sols"]),
      e(["recyclage", "le", "une renaissance", "La renaissance", "économiser les ressources", "ressources"]),
      e(["panneau", "le", "un capteur", "Le capteur", "convertir la lumière", "lumière"]),
      e(["éolienne", "l'", "un moulin", "Le moulin", "capter les vents", "vents"]),
      e(["barrage", "le", "un mur", "Le mur", "retenir les eaux", "eaux"]),
      e(["géothermie", "la", "une manne", "La manne", "chauffer les réseaux", "réseaux"]),
      e(["biomasse", "la", "une matière", "La matière", "alimenter les chaudières", "chaudières"]),
      e(["empreinte", "l'", "un indicateur", "L'indicateur", "comparer les expositions", "expositions"]),
      e(["marécage", "le", "une éponge", "L'éponge", "écrêter les crues", "crues"]),
    ],
  },
  {
    nom: "informatique",
    entrees: [
      e(["algorithme", "l'", "une recette", "La recette", "résoudre les problèmes", "problèmes"]),
      e(["tri", "le", "un triage", "Le triage", "ranger les listes", "listes"]),
      e(["boucle", "la", "une répétition", "La répétition", "épargner les gestes", "gestes"]),
      e(["fonction", "la", "un bloc", "Le bloc", "capitaliser les calculs", "calculs"]),
      e(["récursivité", "la", "un écho", "L'écho", "décomposer les difficultés", "difficultés"]),
      e(["pile", "la", "un magasin", "Le magasin", "ordonner les retours", "retours"]),
      e(["file", "la", "une attente", "L'attente", "respecter les arrivées", "arrivées"]),
      e(["arbre", "l'", "une hiérarchie", "La hiérarchie", "classer les branches", "branches"]),
      e(["compilateur", "le", "un traducteur", "Le traducteur", "convertir les programmes", "programmes"]),
      e(["variable", "la", "une case", "La case", "conserver les valeurs", "valeurs"]),
      e(["tampon", "le", "un sas", "Le sas", "lisser les débits", "débits"]),
      e(["cache", "le", "une réserve", "La réserve", "raccourcir les accès", "accès"]),
    ],
  },
  {
    nom: "transports",
    entrees: [
      e(["locomotive", "la", "un tracteur", "Le tracteur", "remorquer les convois", "convois"]),
      e(["tramway", "le", "un train", "Le train", "relier les quartiers", "quartiers"]),
      e(["métro", "le", "un tunnel", "Le tunnel", "désengorger les centres", "centres"]),
      e(["bathyscaphe", "le", "un navire", "Le navire", "explorer les abysses", "abysses"]),
      e(["dirigible", "le", "un ballon", "Le ballon", "survoler les plaines", "plaines"]),
      e(["hélicoptère", "l'", "une hélice", "L'hélice", "atteindre les toits", "toits"]),
      e(["fusée", "la", "un étage", "L'étage", "quitter le sol", "sol"]),
      e(["jonque", "la", "une embarcation", "L'embarcation", "naviguer les lagunes", "lagunes"]),
      e(["cargo", "le", "un géant", "Le géant", "transporter les conteneurs", "conteneurs"]),
      e(["canal", "le", "un raccourci", "Le raccourci", "joindre les mers", "mers"]),
      e(["phare", "le", "un gardien des côtes", "Le gardien", "guider les navires", "navires"]),
      e(["aéroport", "l'", "une gare", "La gare", "organiser les vols", "vols"]),
    ],
  },
  {
    nom: "agriculture",
    entrees: [
      e(["semis", "le", "une plantation", "La plantation", "démarrer les récoltes", "récoltes"]),
      e(["irrigation", "l'", "une distribution", "La distribution", "abreuver les cultures", "cultures"]),
      e(["moisson", "la", "une récolte", "La récolte", "remplir les greniers", "greniers"]),
      e(["serre", "la", "un refuge", "Le refuge", "avancer les saisons", "saisons"]),
      e(["engrais", "l'", "un fortifiant", "Le fortifiant", "enrichir les terres", "terres"]),
      e(["élevage", "l'", "une société", "La société", "élever les troupeaux", "troupeaux"]),
      e(["pâturage", "le", "une prairie", "La prairie", "entretenir les bêtes", "bêtes"]),
      e(["vigne", "la", "une culture", "La culture", "produire les grappes", "grappes"]),
      e(["vendange", "la", "une cueillette", "La cueillette", "remplir les pressoirs", "pressoirs"]),
      e(["cave", "la", "un sanctuaire", "Le sanctuaire", "vieillir les bouteilles", "bouteilles"]),
      e(["fromage", "le", "un concentré", "Le concentré", "conserver le lait", "lait"]),
      e(["rotation", "la", "une chorégraphie", "La chorégraphie", "reposer les terres", "terres"]),
    ],
  },
];

export const SANS_ACCENTS = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const capitalise = (ax: string, x: string) => (ax === "la" ? `La ${x}` : ax === "le" ? `Le ${x}` : ax === "l'" ? `L'${x}` : x);

/** La paire d'entraînement d'une entrée (motif + réponse au format verrouillé). */
export function paireDe(e: EntreeSavant, domaine: string): { motif: string; reponse: string; theme: string } {
  const axPhrase = e.ax === "" ? "" : `${e.ax} `;
  return {
    motif: `Qu'est-ce que ${axPhrase}${e.x} ?`,
    reponse: `${capitalise(e.ax, e.x)} est ${e.a1}. ${e.a2} permet de ${e.vc}.`,
    theme: `supervise-${domaine}`,
  };
}

/** SINGULARISATION morphologique alignée sur le linéariseur (origines→origine,
 *  signaux→signal, protéines→protéine) — les réponses construites sont au singulier. */
export function singulier(mot: string): string {
  if (mot.endsWith("aux")) return `${mot.slice(0, -3)}al`;
  if (mot.endsWith("s") && mot.length > 3) return mot.slice(0, -1);
  return mot;
}

/** Les sondes d'évaluation d'une entrée (rappel / reformulation / déduction). */
export function sondesDe(e: EntreeSavant) {
  const axPhrase = e.ax === "" ? "" : `${e.ax} `;
  const categorie = SANS_ACCENTS(e.a1.split(" ").pop() ?? e.a1);
  const cible = SANS_ACCENTS(e.c);
  return {
    rappel: { question: `Qu'est-ce que ${axPhrase}${e.x} ?`, attendu: categorie },
    reformulation1: { question: `Comment définir ${axPhrase}${e.x} ?`, attendu: categorie, attendu2: cible },
    reformulation2: { question: `Sais-tu ce qu'est ${axPhrase}${e.x} ?`, attendu: categorie, attendu2: cible },
    deduction: { question: `À quoi sert ${axPhrase}${e.x} ?`, attendu: cible },
  };
}

/** Néologismes JAMAIS enseignés — mesure du refus honnête. */
export const INCONNUES = [
  "la zorticulture", "la vellographie", "le mirobaste", "la quinétologie", "le flandroir",
  "la sarvographie", "la trelphonie", "le gardonice", "le blimographe", "la cortuveille",
];

export const TOTAL_PAIRES = DOMAINES.reduce((n, d) => n + d.entrees.length, 0);
