/**
 * PLANIFICATEUR DE CRÉATION (demande propriétaire 2026-12-16 : « gen3 doit
 * savoir donner un plan ou un détail »). À partir d'une `IntentionCreation`
 * (creation-intent.ts), produit un PLAN structuré DÉTERMINISTE : phases
 * adaptées au type de produit, étapes concrètes, livrables, durées estimées,
 * choix technologiques argumentés, points de vigilance, et PROCHAINE ACTION.
 *
 * Module PUR : aucune dépendance, aucun import — directement testable.
 * Zéro variance LLM : le plan est calculé, pas généré.
 */

import type { IntentionCreation, TypeProduit } from "./creation-intent";

/* ────────────────────────────────────────────────────────────────────────
 * TYPES
 * ──────────────────────────────────────────────────────────────────────── */

/** Une étape concrète du plan. */
export interface EtapePlan {
  /** Ce qui est fait précisément. */
  action: string;
  /** Livrable observable à la fin de l'étape. */
  livrable: string;
}

/** Une phase du plan (plusieurs étapes, une durée estimée). */
export interface PhasePlan {
  nom: string;
  objectif: string;
  etapes: EtapePlan[];
  /** Durée estimée honnête (fourchette, pour une équipe d'une personne + IA). */
  duree: string;
}

/** Le plan complet d'une création. */
export interface PlanCreation {
  /** Titre du plan (reprend le titre de la demande). */
  titre: string;
  /** Type de produit et plateforme retenus. */
  typeProduit: TypeProduit;
  plateforme: IntentionCreation["plateforme"];
  /** Phases séquencées (cadrage → conception → développement → tests → mise en ligne). */
  phases: PhasePlan[];
  /** Choix technologique recommandé, avec la raison du choix. */
  technologie: { choix: string; raison: string };
  /** Points de vigilance spécifiques à ce type de produit. */
  vigilances: string[];
  /** La toute première action concrète (ce que gen3 peut faire MAINTENANT). */
  prochaineAction: string;
}

/* ────────────────────────────────────────────────────────────────────────
 * RECOMMANDATION TECHNOLOGIQUE — adaptée au type + aux technos citées.
 * ──────────────────────────────────────────────────────────────────────── */

function recommanderTechnologie(analyse: IntentionCreation): PlanCreation["technologie"] {
  const citee = analyse.technos[0];
  if (citee) {
    return {
      choix: citee,
      raison: `vous l'avez demandée explicitement — le plan est aligné sur ce choix.`,
    };
  }
  if (analyse.typeProduit === "app-mobile") {
    return {
      choix: "React Native (ou Flutter si animations riches)",
      raison: "une seule base de code pour Android et iOS, avec des performances proches du natif.",
    };
  }
  if (analyse.typeProduit === "dashboard" || analyse.typeProduit === "web-app") {
    return {
      choix: "Next.js + React (interface) et une base de données managée",
      raison: "l'application a des données persistantes et des interactions riches : un framework full-stack évite deux projets séparés.",
    };
  }
  if (analyse.typeProduit === "e-commerce") {
    return {
      choix: "Next.js + Stripe (paiement) ou une solution e-commerce hébergée selon le catalogue",
      raison: "les paiements exigent un parcours sécurisé certifié : ne jamais improviser la partie transaction.",
    };
  }
  if (analyse.typeProduit === "landing-page" || analyse.typeProduit === "site-vitrine" || analyse.typeProduit === "portfolio") {
    return {
      choix: "HTML/CSS/JS statique (ou Next.js si du contenu évolue régulièrement)",
      raison: "rapide à mettre en ligne, excellente performance, coût d'hébergement quasi nul.",
    };
  }
  if (analyse.typeProduit === "jeu") {
    return {
      choix: "Web (Canvas/WebGL ou moteur léger type Phaser)",
      raison: "jouable immédiatement dans le navigateur, aucune installation pour l'utilisateur.",
    };
  }
  return {
    choix: "HTML/CSS/JS statique",
    raison: "le besoin le plus simple possible d'abord : on peut migrer vers un framework si le produit grandit.",
  };
}

/* ────────────────────────────────────────────────────────────────────────
 * PHASES — séquence canonique, enrichie selon les fonctionnalités.
 * ──────────────────────────────────────────────────────────────────────── */

const PHASE_CADRAGE: PhasePlan = {
  nom: "Phase 1 — Cadrage précis",
  objectif: "verrouiller le périmètre : ce que le produit fait, pour qui, et ce qu'il ne fait PAS encore.",
  etapes: [
    { action: "Lister les 5 à 10 écrans/pages principales et leur objectif.", livrable: "carte des écrans (une ligne chacun)" },
    { action: "Décrire l'utilisateur principal et son parcours le plus fréquent (de l'arrivée à la réussite de son but).", livrable: "parcours utilisateur en 4 à 6 étapes" },
    { action: "Fixer le contenu réel (textes, photos, produits, tarifs) — le contenu manque plus souvent que le code.", livrable: "dossier de contenu prêt" },
  ],
  duree: "1 à 2 jours",
};

const PHASE_CONCEPTION: PhasePlan = {
  nom: "Phase 2 — Conception de l'interface",
  objectif: "avoir une vue claire de chaque écran avant d'écrire le code (moins de reprises).",
  etapes: [
    { action: "Esquisser la structure de chaque écran (papier ou maquette rapide) : en-tête, contenu, actions.", livrable: "maquettes basse fidélité" },
    { action: "Choisir la charte : couleurs, typographie, logo — et la version mobile de chaque écran.", livrable: "mini charte graphique" },
    { action: "Valider la navigation : comment on passe d'un écran à l'autre, sans cul-de-sac.", livrable: "schéma de navigation" },
  ],
  duree: "1 à 3 jours",
};

function phaseDeveloppement(analyse: IntentionCreation, fonctionnalites: string[]): PhasePlan {
  const etapes: EtapePlan[] = [
    { action: "Poser la structure du projet et la navigation complète avec du contenu factice.", livrable: "squelette navigable de bout en bout" },
    { action: "Développer l'écran PRINCIPAL en premier (celui du parcours utilisateur le plus fréquent).", livrable: "écran principal fonctionnel" },
  ];
  if (fonctionnalites.some((f) => f.includes("comptes utilisateurs"))) {
    etapes.push({ action: "Ajouter l'authentification (inscription, connexion, session) — tester les cas d'erreur dès le départ.", livrable: "parcours compte complet" });
  }
  if (fonctionnalites.some((f) => f.includes("paiement"))) {
    etapes.push({ action: "Intégrer le paiement en mode TEST (panier → checkout → confirmation), puis basculer en production après vérification.", livrable: "parcours d'achat testé de bout en bout" });
  }
  if (fonctionnalites.some((f) => f.includes("réservation"))) {
    etapes.push({ action: "Construire le module de réservation (créneaux, confirmation, liste des demandes côté gestion).", livrable: "module de réservation opérationnel" });
  }
  if (fonctionnalites.some((f) => f.includes("panier / catalogue"))) {
    etapes.push({ action: "Brancher le catalogue : fiches produits, stock, panier persistant entre les visites.", livrable: "catalogue + panier fonctionnels" });
  }
  if (fonctionnalites.some((f) => f.includes("blog / articles"))) {
    etapes.push({ action: "Mettre en place la publication d'articles (rédaction, mise en page, liste paginée).", livrable: "blog administrable" });
  }
  if (fonctionnalites.some((f) => f.includes("galerie photos / vidéos"))) {
    etapes.push({ action: "Construire la galerie (grille responsive, visionneuse plein écran, chargement optimisé des images).", livrable: "galerie fluide sur mobile et ordinateur" });
  }
  if (fonctionnalites.some((f) => f.includes("chat / messagerie"))) {
    etapes.push({ action: "Ajouter la messagerie temps réel (salons simples, indicateurs d'envoi, reconnexion automatique).", livrable: "chat fonctionnel entre deux onglets" });
  }
  if (fonctionnalites.some((f) => f.includes("notifications"))) {
    etapes.push({ action: "Brancher les notifications (e-mail transactionnel au minimum, push si l'usage le justifie).", livrable: "notifications reçues en test" });
  }
  if (fonctionnalites.some((f) => f.includes("carte / géolocalisation"))) {
    etapes.push({ action: "Intégrer la carte interactive avec les points d'intérêt et le filtre par distance.", livrable: "carte affichant les données réelles" });
  }
  if (fonctionnalites.some((f) => f.includes("multi-langue"))) {
    etapes.push({ action: "Structurer l'internationalisation dès le squelette (fichiers de traduction par langue, aucune chaîne en dur).", livrable: "deux langues complètes" });
  }
  if (fonctionnalites.some((f) => f.includes("statistiques / analytics"))) {
    etapes.push({ action: "Instrumenter les indicateurs clés (visites, conversions, actions principales) avec un tableau de bord lisible.", livrable: "statistiques consultables" });
  }
  if (fonctionnalites.some((f) => f.includes("sauvegarde des données"))) {
    etapes.push({ action: "Choisir la base de données, modéliser les entités principales et brancher la persistance réelle.", livrable: "données persistées et relues après redémarrage" });
  }
  etapes.push({ action: "Compléter les écrans secondaires et l'espace d'administration (modifier le contenu sans toucher au code).", livrable: "tous les écrans fonctionnels + administration" });
  return {
    nom: "Phase 3 — Développement",
    objectif: "construire écran par écran en gardant chaque étape TESTABLE (rien d'invisible pendant des semaines).",
    etapes,
    duree: fonctionnalites.length >= 4 ? "2 à 5 semaines" : fonctionnalites.length >= 2 ? "1 à 3 semaines" : "3 à 7 jours",
  };
}

const PHASE_CONTENU: PhasePlan = {
  nom: "Phase 4 — Contenu réel et finitions",
  objectif: "remplacer le factice par le réel : textes définitifs, photos, tarifs, mentions légales.",
  etapes: [
    { action: "Insérer le contenu définitif sur tous les écrans (aucun « lorem ipsum » ne doit survivre).", livrable: "contenu réel partout" },
    { action: "Optimiser les images (compression, formats modernes) — c'est le premier facteur de lenteur perçue.", livrable: "pages légères (< 500 Ko environ par page)" },
    { action: "Vérifier le référencement de base : titres de pages, descriptions, favicon, données structurées.", livrable: "pages prêtes pour les moteurs de recherche" },
  ],
  duree: "1 à 3 jours",
};

const PHASE_TESTS: PhasePlan = {
  nom: "Phase 5 — Tests et recette",
  objectif: "tester comme un utilisateur réel : sur téléphone, avec de mauvaises connexions, en se trompant volontairement.",
  etapes: [
    { action: "Refaire le parcours principal complet sur mobile ET ordinateur (la majorité des visites est mobile).", livrable: "parcours validé sur les deux supports" },
    { action: "Tester les cas d'erreur : champs vides, doublons, paiements refusés, session expirée.", livrable: "erreurs affichées clairement, jamais d'écran figé" },
    { action: "Vérifier l'accessibilité de base : contrastes, navigation au clavier, textes alternatifs des images.", livrable: "checklist d'accessibilité passée" },
    { action: "Mesurer la performance (chargement initial < 3 s sur une connexion moyenne).", livrable: "score de performance acceptable" },
  ],
  duree: "2 à 4 jours",
};

const PHASE_MISE_EN_LIGNE: PhasePlan = {
  nom: "Phase 6 — Mise en ligne et suivi",
  objectif: "publier, puis observer : les premiers jours réels valent mieux que toute la recette.",
  etapes: [
    { action: "Déployer sur un hébergement avec nom de domaine et HTTPS (les sauvegardes automatiques configurées AVANT l'ouverture).", livrable: "site en ligne sur le domaine définitif" },
    { action: "Brancher un suivi simple (visites, erreurs, formulaire de contact testé avec une adresse qui existe).", livrable: "alertes et statistiques actives" },
    { action: "Prévoir la boucle d'amélioration : collecter les retours des 10 premiers utilisateurs et corriger la semaine suivante.", livrable: "première itération post-lancement planifiée" },
  ],
  duree: "1 à 2 jours",
};

function vigilancesPour(analyse: IntentionCreation): string[] {
  const v: string[] = [];
  if (analyse.typeProduit === "e-commerce") {
    v.push("Paiements : tester en mode sandbox, ne stocker JAMAIS de numéro de carte, prévoir la gestion des remboursements.");
    v.push("Mentions légales obligatoires (CGV, rétractation, RGPD) avant la première vente réelle.");
  }
  if (analyse.typeProduit === "app-mobile") {
    v.push("Publication sur les stores : comptes développeur, délais de validation (comptez plusieurs jours), captures et politique de confidentialité exigées.");
  }
  if (analyse.typeProduit === "dashboard" || analyse.typeProduit === "web-app") {
    v.push("Permissions : définir QUI peut voir et modifier quoi dès le départ — la sécurité s'ajoute mal après coup.");
  }
  if (analyse.fonctionnalites.some((f) => f.includes("comptes utilisateurs"))) {
    v.push("Données personnelles : consentement explicite, mot de passe jamais stocké en clair, procédure de suppression de compte.");
  }
  v.push("Le contenu (textes, photos, prix) bloque plus souvent un lancement que le code : commencez le collecter dès la phase 1.");
  return v;
}

/* ────────────────────────────────────────────────────────────────────────
 * PLAN COMPLET — calcul du plan et rendus markdown.
 * ──────────────────────────────────────────────────────────────────────── */

/** Construit le plan complet d'après l'analyse précise de la demande. */
export function planifierCreation(analyse: IntentionCreation): PlanCreation {
  const type = analyse.typeProduit ?? "autre-web";
  const phases: PhasePlan[] = [
    PHASE_CADRAGE,
    PHASE_CONCEPTION,
    phaseDeveloppement(analyse, analyse.fonctionnalites),
    PHASE_CONTENU,
    PHASE_TESTS,
    PHASE_MISE_EN_LIGNE,
  ];
  const premiereFonctionnalite = analyse.fonctionnalites[0];
  return {
    titre: analyse.titre || "Création",
    typeProduit: type,
    plateforme: analyse.plateforme,
    phases,
    technologie: recommanderTechnologie(analyse),
    vigilances: vigilancesPour(analyse),
    prochaineAction: premiereFonctionnalite
      ? `Gen3 peut produire DÈS MAINTENANT un premier prototype exécutable de l'écran principal (${premiereFonctionnalite}) : répondez « va-y » ou ajoutez une précision au plan.`
      : `Gen3 peut produire DÈS MAINTENANT un premier prototype exécutable de l'écran principal : répondez « va-y » ou dites ce que vous changeriez dans ce plan.`,
  };
}

/** Rendu markdown du plan complet (affichage dans le chat). */
export function planEnMarkdown(plan: PlanCreation, analyse: IntentionCreation): string {
  const lignes: string[] = [];
  lignes.push(`## Plan de création — ${plan.titre}`);
  lignes.push("");
  lignes.push(`**Compris de votre demande :** ${analyse.reformulation}`);
  lignes.push("");
  lignes.push(`**Approche technique recommandée :** ${plan.technologie.choix} — ${plan.technologie.raison}`);
  lignes.push("");
  for (const phase of plan.phases) {
    lignes.push(`### ${phase.nom} *(estimé : ${phase.duree})*`);
    lignes.push(phase.objectif.charAt(0).toUpperCase() + phase.objectif.slice(1));
    lignes.push("");
    for (const etape of phase.etapes) {
      lignes.push(`- **${etape.action}** → livrable : ${etape.livrable}`);
    }
    lignes.push("");
  }
  if (plan.vigilances.length > 0) {
    lignes.push("### Points de vigilance");
    for (const vigilance of plan.vigilances) lignes.push(`- ${vigilance}`);
    lignes.push("");
  }
  const totalEtapes = plan.phases.reduce((n, p) => n + p.etapes.length, 0);
  lignes.push(`**Récapitulatif :** ${plan.phases.length} phases, ${totalEtapes} étapes concrètes. ${plan.prochaineAction}`);
  return lignes.join("\n");
}

/** Rendu markdown du DÉTAIL (décomposition par écran, pour « détaille »). */
export function detailsEnMarkdown(plan: PlanCreation, analyse: IntentionCreation): string {
  const lignes: string[] = [];
  lignes.push(`## Détail de la création — ${plan.titre}`);
  lignes.push("");
  lignes.push(`**Ce que gen3 a compris :** ${analyse.reformulation}`);
  lignes.push("");
  lignes.push("### Écrans / modules prévus");
  const ecrans = ecransPrevisionnels(plan, analyse);
  for (const ecran of ecrans) {
    lignes.push(`- **${ecran.nom}** — ${ecran.role}`);
  }
  lignes.push("");
  lignes.push("### Priorité de construction");
  lignes.push("1. L'écran principal (le parcours le plus utile de l'utilisateur) ;");
  lignes.push("2. La navigation entre les écrans (squelette complet avec contenu factice) ;");
  lignes.push(`3. Les fonctionnalités demandées, une par une, dans l'ordre : ${analyse.fonctionnalites.length > 0 ? analyse.fonctionnalites.join(" → ") : "à préciser avec vous"} ;`);
  lignes.push("4. L'administration du contenu (modifier sans toucher au code).");
  lignes.push("");
  lignes.push(`**Approche technique :** ${plan.technologie.choix} — ${plan.technologie.raison}`);
  return lignes.join("\n");
}

interface EcranPrevisionnel {
  nom: string;
  role: string;
}

/** Écrans prévisionnels selon le type et les fonctionnalités demandées. */
function ecransPrevisionnels(plan: PlanCreation, analyse: IntentionCreation): EcranPrevisionnel[] {
  const ecrans: EcranPrevisionnel[] = [];
  switch (plan.typeProduit) {
    case "e-commerce":
      ecrans.push(
        { nom: "Accueil / vitrine", role: "présenter la boutique et les produits vedettes." },
        { nom: "Catalogue + filtres", role: "parcourir et trouver les produits rapidement." },
        { nom: "Fiche produit", role: "photos, prix, stock, bouton d'ajout au panier." },
        { nom: "Panier & commande", role: "récapitulatif, coordonnées, paiement sécurisé." },
      );
      break;
    case "dashboard":
      ecrans.push(
        { nom: "Vue d'ensemble", role: "indicateurs clés en un coup d'œil." },
        { nom: "Détail des données", role: "listes filtrables et exportables." },
        { nom: "Administration", role: "gestion des comptes et des droits." },
      );
      break;
    case "app-mobile":
      ecrans.push(
        { nom: "Écran d'accueil", role: "l'action principale accessible en une seconde." },
        { nom: "Écrans fonctionnels", role: "les parcours demandés, un écran par tâche." },
        { nom: "Profil / réglages", role: "compte, préférences, notifications." },
      );
      break;
    case "site-vitrine":
      ecrans.push(
        { nom: "Accueil", role: "ce que vous proposez, à qui, et pourquoi vous." },
        { nom: "Offres / services", role: "le détail de ce que vous vendez ou proposez." },
        { nom: "À propos + témoignages", role: "créer la confiance." },
        { nom: "Contact", role: "formulaire, coordonnées, carte si pertinent." },
      );
      break;
    case "landing-page":
      ecrans.push(
        { nom: "Héros", role: "promesse claire + action principale en 5 secondes." },
        { nom: "Preuves", role: "bénéfices, démonstration, témoignages." },
        { nom: "Appel à l'action", role: "inscription ou achat, sans friction." },
      );
      break;
    case "portfolio":
      ecrans.push(
        { nom: "Accueil", role: "identité et meilleure réalisation en vitrine." },
        { nom: "Réalisations", role: "grille filtrable, fiches projet détaillées." },
        { nom: "Contact", role: "transformer l'admiration en message envoyé." },
      );
      break;
    case "jeu":
      ecrans.push(
        { nom: "Menu", role: "lancer une partie, reprendre, réglages." },
        { nom: "Scène de jeu", role: "le cœur du gameplay, testé d'abord en version minimale." },
        { nom: "Fin de partie", role: "score, rejouer, progression." },
      );
      break;
    default:
      ecrans.push(
        { nom: "Écran principal", role: "le cœur de l'usage demandé." },
        { nom: "Écrans secondaires", role: "les parcours complémentaires." },
        { nom: "Administration", role: "faire vivre le contenu sans code." },
      );
  }
  if (analyse.fonctionnalites.some((f) => f.includes("comptes utilisateurs"))) {
    ecrans.push({ nom: "Connexion / inscription", role: "créer un compte, se reconnecter, réinitialiser le mot de passe." });
  }
  if (analyse.fonctionnalites.some((f) => f.includes("réservation"))) {
    ecrans.push({ nom: "Réservation", role: "choisir un créneau et confirmer, avec liste côté gestion." });
  }
  if (analyse.fonctionnalites.some((f) => f.includes("blog / articles"))) {
    ecrans.push({ nom: "Blog", role: "liste paginée des articles + lecture complète." });
  }
  if (analyse.fonctionnalites.some((f) => f.includes("chat / messagerie"))) {
    ecrans.push({ nom: "Messagerie", role: "conversations en temps réel entre utilisateurs." });
  }
  return ecrans;
}
