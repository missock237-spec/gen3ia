/**
 * DATASET SITES WEB — base de connaissances de gen3 pour la GÉNÉRATION DE
 * SITES WEB ET D'APPS (généré par scripts/gen3/dataset-sites-web.py, graine
 * 42 — NE PAS ÉDITER À LA MAIN).
 *
 * Distillation des structures récurrentes du web : 336 exemples
 * d'entraînement couvrant 14 archétypes × 8 industries,
 * leurs sections canoniques, leurs rôles et les systèmes de design par
 * secteur. Importable côté client (aucune dépendance, aucun secret).
 *
 * Dataset complet : datasets/sites_web/train.jsonl (manifeste MANIFEST.json).
 */

export interface FicheArchetypeSites {
  label: string;
  avecEtat: boolean;
  sections: string[];
  appType: "site" | "app";
}

export interface DesignTokens {
  label: string;
  accent: string;
  accentClair: string;
  texte: string;
  fond: string;
  muted: string;
  style: string;
}

export const DATASET_SITES_WEB: {
  archetypes: Record<string, FicheArchetypeSites>;
  industries: Record<string, DesignTokens>;
  sectionsRoles: Record<string, string>;
  exigences: readonly string[];
  nbExemples: number;
} = {
  "archetypes": {
    "site-vitrine": {
      "label": "Site vitrine",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "hero",
        "services",
        "temoignages",
        "faq",
        "contact",
        "pied"
      ],
      "appType": "site"
    },
    "portfolio": {
      "label": "Portfolio",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "hero",
        "galerie",
        "a-propos",
        "temoignages",
        "contact",
        "pied"
      ],
      "appType": "site"
    },
    "restaurant": {
      "label": "Site de restaurant",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "hero",
        "menu",
        "galerie",
        "horaires",
        "reservation",
        "pied"
      ],
      "appType": "site"
    },
    "immobilier": {
      "label": "Annonces immobilières",
      "avecEtat": true,
      "sections": [
        "en-tete",
        "hero",
        "recherche",
        "annonces",
        "details",
        "contact",
        "pied"
      ],
      "appType": "site"
    },
    "clinique": {
      "label": "Site de clinique",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "hero",
        "specialites",
        "equipe",
        "horaires",
        "rendezvous",
        "pied"
      ],
      "appType": "site"
    },
    "ecole": {
      "label": "Site d'école",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "hero",
        "programmes",
        "actualites",
        "statistiques",
        "contact",
        "pied"
      ],
      "appType": "site"
    },
    "agence": {
      "label": "Site d'agence",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "hero",
        "services",
        "realisations",
        "processus",
        "tarifs",
        "contact",
        "pied"
      ],
      "appType": "site"
    },
    "page-blog": {
      "label": "Blog",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "hero",
        "articles",
        "categories",
        "newsletter",
        "pied"
      ],
      "appType": "site"
    },
    "mini-panier": {
      "label": "Boutique avec panier",
      "avecEtat": true,
      "sections": [
        "en-tete",
        "catalogue",
        "panier",
        "total",
        "pied"
      ],
      "appType": "app"
    },
    "prise-rendezvous": {
      "label": "Prise de rendez-vous",
      "avecEtat": true,
      "sections": [
        "en-tete",
        "calendrier",
        "creneaux",
        "confirmation",
        "pied"
      ],
      "appType": "app"
    },
    "formulaire-contact": {
      "label": "Formulaire de contact",
      "avecEtat": false,
      "sections": [
        "en-tete",
        "formulaire",
        "validation",
        "confirmation",
        "pied"
      ],
      "appType": "app"
    },
    "app-liste": {
      "label": "App de liste (tâches)",
      "avecEtat": true,
      "sections": [
        "en-tete",
        "saisie",
        "liste",
        "compteurs",
        "pied"
      ],
      "appType": "app"
    },
    "tableau-de-bord": {
      "label": "Tableau de bord",
      "avecEtat": true,
      "sections": [
        "en-tete",
        "cartes-metrics",
        "graphique",
        "table",
        "pied"
      ],
      "appType": "app"
    },
    "app-notes": {
      "label": "App de notes",
      "avecEtat": true,
      "sections": [
        "en-tete",
        "saisie",
        "cartes-notes",
        "recherche",
        "pied"
      ],
      "appType": "app"
    }
  },
  "industries": {
    "restauration": {
      "label": "Restauration",
      "accent": "#c2410c",
      "accentClair": "#fff7ed",
      "texte": "#1c1917",
      "fond": "#fffbf5",
      "muted": "#78716c",
      "style": "chaleureux"
    },
    "sante": {
      "label": "Santé",
      "accent": "#0d9488",
      "accentClair": "#f0fdfa",
      "texte": "#0f172a",
      "fond": "#f8fafc",
      "muted": "#64748b",
      "style": "serein"
    },
    "education": {
      "label": "Éducation",
      "accent": "#1d4ed8",
      "accentClair": "#eff6ff",
      "texte": "#111827",
      "fond": "#ffffff",
      "muted": "#6b7280",
      "style": "institutionnel"
    },
    "immobilier": {
      "label": "Immobilier",
      "accent": "#b45309",
      "accentClair": "#fffbeb",
      "texte": "#1f2937",
      "fond": "#fafaf9",
      "muted": "#78716c",
      "style": "premium"
    },
    "tech": {
      "label": "Tech / SaaS",
      "accent": "#6c7bff",
      "accentClair": "#eef2ff",
      "texte": "#0f172a",
      "fond": "#ffffff",
      "muted": "#64748b",
      "style": "moderne"
    },
    "artisanat": {
      "label": "Artisanat / mode",
      "accent": "#9d174d",
      "accentClair": "#fdf2f8",
      "texte": "#27272a",
      "fond": "#fdfaf7",
      "muted": "#a1a1aa",
      "style": "artisanal"
    },
    "conseil": {
      "label": "Juridique / conseil",
      "accent": "#1e3a5f",
      "accentClair": "#f0f5fa",
      "texte": "#1a202c",
      "fond": "#ffffff",
      "muted": "#718096",
      "style": "sobriete"
    },
    "culture": {
      "label": "ONG / culture",
      "accent": "#047857",
      "accentClair": "#ecfdf5",
      "texte": "#14532d",
      "fond": "#f7fdf9",
      "muted": "#4b5563",
      "style": "engage"
    }
  },
  "sectionsRoles": {
    "en-tete": "Barre de navigation : nom, ancres internes, bouton d'action.",
    "hero": "Bandeau d'accueil : titre, accroche, bouton principal, visuel de repli.",
    "services": "Grille de cartes : titre, description, pictogramme de repli.",
    "temoignages": "Citations de clients : texte, auteur, note.",
    "faq": "Questions/réponses en accordéon accessible (details/summary).",
    "contact": "Coordonnées + formulaire (nom, e-mail, message) avec validation.",
    "pied": "Pied de page : liens, copyright, mention de confidentialité.",
    "galerie": "Grille d'images responsive (placeholders colorés à remplacer).",
    "a-propos": "Récit court : mission, parcours, valeurs.",
    "menu": "Liste de plats par catégorie avec prix (centimes entiers).",
    "horaires": "Tableau des heures d'ouverture par jour.",
    "reservation": "Formulaire court : date, heure, couverts, confirmation.",
    "recherche": "Champ de filtrage des annonces (texte + critères).",
    "annonces": "Grille de cartes d'annonces : photo, titre, prix, surface.",
    "details": "Panneau de détail : caractéristiques, galerie, contact agent.",
    "specialites": "Grille des spécialités médicales avec descriptions.",
    "equipe": "Cartes de praticiens : nom, spécialité, photo de repli.",
    "rendezvous": "Choix de date + créneaux, réservation unique.",
    "programmes": "Liste des programmes/formations avec points clés.",
    "actualites": "Liste d'articles datés (format français).",
    "statistiques": "Chiffres clés animés à l'apparition (compteurs simples).",
    "realisations": "Grille de cas clients : avant/après, résultat mesuré.",
    "processus": "Étapes numérotées du déroulé d'une mission.",
    "tarifs": "Trois offres comparées, mise en avant de l'offre recommandée.",
    "articles": "Liste d'articles avec titre, résumé, date.",
    "categories": "Filtres de catégories (nuage de liens).",
    "newsletter": "Inscription e-mail avec validation et confirmation.",
    "catalogue": "Grille de produits : photo, nom, prix en centimes.",
    "panier": "Lignes de panier : quantités +/−, suppression.",
    "total": "Total calculé en centimes (aucun flottant dans l'argent).",
    "calendrier": "Sélecteur de date natif (input type=date).",
    "creneaux": "Boutons de créneaux, occupés désactivés.",
    "confirmation": "Message de confirmation avec récapitulatif.",
    "formulaire": "Champs contrôlés nom/e-mail/message.",
    "validation": "Erreurs explicites sous chaque champ invalide.",
    "saisie": "Champ d'ajout avec bouton principal.",
    "liste": "Liste sémantique avec actions (cocher, retirer).",
    "compteurs": "Compteurs : total et terminés.",
    "cartes-metrics": "Cartes d'indicateurs : valeur, variation, icône de repli.",
    "graphique": "Histogramme simple en CSS (barres, aucune dépendance).",
    "table": "Tableau trié côté client avec en-têtes th scopés.",
    "cartes-notes": "Cartes de notes : titre, contenu, date, suppression."
  },
  "exigences": [
    "responsive (meta viewport, clamp(), grilles 1→2→3 colonnes)",
    "accessibilité (landmarks, labels, contraste AA, focus visible)",
    "performance (aucune dépendance externe, CSS inline, images en repli)",
    "SEO (title, description, Open Graph, structure h1→h3)",
    "dark mode via prefers-color-scheme"
  ],
  "nbExemples": 336
};

export const ARCHETYPES_SITES = DATASET_SITES_WEB.archetypes;

export const INDUSTRIES_SITES = DATASET_SITES_WEB.industries;

export const ROLES_SECTIONS = DATASET_SITES_WEB.sectionsRoles;

/** Liste des archétypes du dataset (libellés + clés), ordre stable. */
export function listeArchetypesSites(): { cle: string; label: string }[] {
  return Object.entries(ARCHETYPES_SITES).map(([cle, v]) => ({ cle, label: v.label }));
}
