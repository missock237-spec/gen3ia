#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""DATASET SITES WEB GEN3 — construit un dataset multi-archétypes × multi-industries
pour l'entraînement de gen3 à la GÉNÉRATION DE SITES WEB ET D'APPS.

Sorties (déterministes, graine 42) :
  datasets/sites_web/MANIFEST.json   — manifeste au format du dépôt (cf. code_v4)
  datasets/sites_web/train.jsonl     — exemples complets (instruction + spec)
  datasets/sites_web/sample.jsonl    — échantillon (200 lignes max, convention dépôt)
  lib/gen3/dataset-sites-web.ts      — base de connaissances TS (client-importable)

Le contenu distille les STRUCTURES récurrentes observées sur les sites réels
(archétypes de pages, ordre des sections, systèmes de design par secteur) —
aucun contenu copié d'un site particulier : uniquement des patrons génériques.
"""

from __future__ import annotations

import json
import os
import random

RACINE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOSSIER_DATASET = os.path.join(RACINE, "datasets", "sites_web")
DOSSIER_LIB = os.path.join(RACINE, "lib", "gen3")

# ---------------------------------------------------------------------------
# Archétypes : structures de pages observées de façon récurrente sur le web
# ---------------------------------------------------------------------------
ARCHETYPES = {
    "site-vitrine": {
        "label": "Site vitrine",
        "avec_etat": False,
        "sections": ["en-tete", "hero", "services", "temoignages", "faq", "contact", "pied"],
        "app_type": "site",
    },
    "portfolio": {
        "label": "Portfolio",
        "avec_etat": False,
        "sections": ["en-tete", "hero", "galerie", "a-propos", "temoignages", "contact", "pied"],
        "app_type": "site",
    },
    "restaurant": {
        "label": "Site de restaurant",
        "avec_etat": False,
        "sections": ["en-tete", "hero", "menu", "galerie", "horaires", "reservation", "pied"],
        "app_type": "site",
    },
    "immobilier": {
        "label": "Annonces immobilières",
        "avec_etat": True,
        "sections": ["en-tete", "hero", "recherche", "annonces", "details", "contact", "pied"],
        "app_type": "site",
    },
    "clinique": {
        "label": "Site de clinique",
        "avec_etat": False,
        "sections": ["en-tete", "hero", "specialites", "equipe", "horaires", "rendezvous", "pied"],
        "app_type": "site",
    },
    "ecole": {
        "label": "Site d'école",
        "avec_etat": False,
        "sections": ["en-tete", "hero", "programmes", "actualites", "statistiques", "contact", "pied"],
        "app_type": "site",
    },
    "agence": {
        "label": "Site d'agence",
        "avec_etat": False,
        "sections": ["en-tete", "hero", "services", "realisations", "processus", "tarifs", "contact", "pied"],
        "app_type": "site",
    },
    "page-blog": {
        "label": "Blog",
        "avec_etat": False,
        "sections": ["en-tete", "hero", "articles", "categories", "newsletter", "pied"],
        "app_type": "site",
    },
    "mini-panier": {
        "label": "Boutique avec panier",
        "avec_etat": True,
        "sections": ["en-tete", "catalogue", "panier", "total", "pied"],
        "app_type": "app",
    },
    "prise-rendezvous": {
        "label": "Prise de rendez-vous",
        "avec_etat": True,
        "sections": ["en-tete", "calendrier", "creneaux", "confirmation", "pied"],
        "app_type": "app",
    },
    "formulaire-contact": {
        "label": "Formulaire de contact",
        "avec_etat": False,
        "sections": ["en-tete", "formulaire", "validation", "confirmation", "pied"],
        "app_type": "app",
    },
    "app-liste": {
        "label": "App de liste (tâches)",
        "avec_etat": True,
        "sections": ["en-tete", "saisie", "liste", "compteurs", "pied"],
        "app_type": "app",
    },
    "tableau-de-bord": {
        "label": "Tableau de bord",
        "avec_etat": True,
        "sections": ["en-tete", "cartes-metrics", "graphique", "table", "pied"],
        "app_type": "app",
    },
    "app-notes": {
        "label": "App de notes",
        "avec_etat": True,
        "sections": ["en-tete", "saisie", "cartes-notes", "recherche", "pied"],
        "app_type": "app",
    },
}

# ---------------------------------------------------------------------------
# Industries : tokens de design (palettes observées comme conventions de
# secteur — pas copiées d'un site précis) + police système adaptée
# ---------------------------------------------------------------------------
INDUSTRIES = {
    "restauration": {
        "label": "Restauration",
        "accent": "#c2410c", "accent_clair": "#fff7ed", "texte": "#1c1917", "fond": "#fffbf5", "muted": "#78716c",
        "style": "chaleureux",
    },
    "sante": {
        "label": "Santé",
        "accent": "#0d9488", "accent_clair": "#f0fdfa", "texte": "#0f172a", "fond": "#f8fafc", "muted": "#64748b",
        "style": "serein",
    },
    "education": {
        "label": "Éducation",
        "accent": "#1d4ed8", "accent_clair": "#eff6ff", "texte": "#111827", "fond": "#ffffff", "muted": "#6b7280",
        "style": "institutionnel",
    },
    "immobilier": {
        "label": "Immobilier",
        "accent": "#b45309", "accent_clair": "#fffbeb", "texte": "#1f2937", "fond": "#fafaf9", "muted": "#78716c",
        "style": "premium",
    },
    "tech": {
        "label": "Tech / SaaS",
        "accent": "#6c7bff", "accent_clair": "#eef2ff", "texte": "#0f172a", "fond": "#ffffff", "muted": "#64748b",
        "style": "moderne",
    },
    "artisanat": {
        "label": "Artisanat / mode",
        "accent": "#9d174d", "accent_clair": "#fdf2f8", "texte": "#27272a", "fond": "#fdfaf7", "muted": "#a1a1aa",
        "style": "artisanal",
    },
    "conseil": {
        "label": "Juridique / conseil",
        "accent": "#1e3a5f", "accent_clair": "#f0f5fa", "texte": "#1a202c", "fond": "#ffffff", "muted": "#718096",
        "style": "sobriete",
    },
    "culture": {
        "label": "ONG / culture",
        "accent": "#047857", "accent_clair": "#ecfdf5", "texte": "#14532d", "fond": "#f7fdf9", "muted": "#4b5563",
        "style": "engage",
    },
}

# Bibliothèque de sections : rôle + contenu générique produit par le générateur
SECTIONS = {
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
    "cartes-notes": "Cartes de notes : titre, contenu, date, suppression.",
}

EXIGENCES = [
    "responsive (meta viewport, clamp(), grilles 1→2→3 colonnes)",
    "accessibilité (landmarks, labels, contraste AA, focus visible)",
    "performance (aucune dépendance externe, CSS inline, images en repli)",
    "SEO (title, description, Open Graph, structure h1→h3)",
    "dark mode via prefers-color-scheme",
]

NB_PAR_COMBO = 3  # variantes de rédaction par combinaison archetype×industrie


def instruction_pour(arch: str, ind: str, variante: int, nom: str) -> str:
    """Rédige l'instruction utilisateur (3 variantes par combo)."""
    label_a = ARCHETYPES[arch]["label"]
    label_i = INDUSTRIES[ind]["label"]
    sections = " → ".join(ARCHETYPES[arch]["sections"])
    debuts = [
        f"Crée un {label_a.lower()} pour « {nom} » ({label_i})",
        f"Génère un {label_a.lower()} complet pour {nom}, activité {label_i.lower()}",
        f"J'ai besoin d'un {label_a.lower()} {label_i.lower()} pour {nom}",
    ]
    debut = debuts[variante % len(debuts)]
    return (
        f"{debut}. Sections : {sections}. Design {INDUSTRIES[ind]['style']} "
        f"(accent {INDUSTRIES[ind]['accent']}). Livrable : HTML autonome responsive + module TSX."
    )


def nom_exemple(arch: str, ind: str, i: int) -> str:
    noms = {
        "restauration": ["Chez Mama Ntembe", "Le Bistrot du Fleuve", "Saveurs du Plateau"],
        "sante": ["Clinique Nkolo", "Centre Santé Lumière", "Cabinet Médical Espérance"],
        "education": ["Institut Horizon", "École Les Palmiers", "Académie Avenir"],
        "immobilier": ["Immo Kin Premium", "Agence Toit Sûr", "Habitat Conseil"],
        "tech": ["NexoTech", "Flux Digital", "Plateforme Zando"],
        "artisanat": ["Atelier Raphia", "Maison Tisséa", "Studio Indigo"],
        "conseil": ["Cabinet Mbala & Associés", "Conseil Stratégie Plus", "Étude Lumumba"],
        "culture": ["Fondation Lumière", "Association Ukambo", "Espace Cultures"],
    }
    pool = noms[ind]
    return pool[(i + hash(arch) % len(pool)) % len(pool)]


def construire_exemples() -> list[dict]:
    rng = random.Random(42)
    exemples = []
    for arch, fiche_a in ARCHETYPES.items():
        for ind, fiche_i in INDUSTRIES.items():
            for v in range(NB_PAR_COMBO):
                nom = nom_exemple(arch, ind, v)
                exemple = {
                    "instruction": instruction_pour(arch, ind, v, nom),
                    "archetype": arch,
                    "industrie": ind,
                    "nom": nom,
                    "sections": fiche_a["sections"],
                    "sections_roles": {s: SECTIONS[s] for s in fiche_a["sections"] if s in SECTIONS},
                    "design_tokens": {
                        "accent": fiche_i["accent"],
                        "accent_clair": fiche_i["accent_clair"],
                        "texte": fiche_i["texte"],
                        "fond": fiche_i["fond"],
                        "muted": fiche_i["muted"],
                        "style": fiche_i["style"],
                    },
                    "exigences": EXIGENCES,
                    "etat_persistable": fiche_a["avec_etat"],
                    "app_type": fiche_a["app_type"],
                    "seo": {
                        "title": f"{nom} — {label_arch(arch)} ({INDUSTRIES[ind]['label']})",
                        "description": f"{nom} : {label_arch(arch).lower()} {INDUSTRIES[ind]['label'].lower()} — sections "
                        + ", ".join(fiche_a["sections"][:4]),
                    },
                    "meta": {"dataset": "sites_web", "seed": 42, "variante": v},
                }
                exemples.append(exemple)
    rng.shuffle(exemples)
    return exemples


def label_arch(arch: str) -> str:
    return ARCHETYPES[arch]["label"]


def ecrire_ts(exemples: list[dict]) -> None:
    """Génère lib/gen3/dataset-sites-web.ts — base de connaissances compacte."""
    data = {
        "archetypes": {k: {"label": v["label"], "avecEtat": v["avec_etat"], "sections": v["sections"], "appType": v["app_type"]} for k, v in ARCHETYPES.items()},
        "industries": {k: {"label": v["label"], "accent": v["accent"], "accentClair": v["accent_clair"], "texte": v["texte"], "fond": v["fond"], "muted": v["muted"], "style": v["style"]} for k, v in INDUSTRIES.items()},
        "sectionsRoles": SECTIONS,
        "exigences": EXIGENCES,
        "nbExemples": len(exemples),
    }
    corps = json.dumps(data, ensure_ascii=False, indent=2, sort_keys=False)
    ts = f"""/**
 * DATASET SITES WEB — base de connaissances de gen3 pour la GÉNÉRATION DE
 * SITES WEB ET D'APPS (généré par scripts/gen3/dataset-sites-web.py, graine
 * 42 — NE PAS ÉDITER À LA MAIN).
 *
 * Distillation des structures récurrentes du web : {len(exemples)} exemples
 * d'entraînement couvrant {len(ARCHETYPES)} archétypes × {len(INDUSTRIES)} industries,
 * leurs sections canoniques, leurs rôles et les systèmes de design par
 * secteur. Importable côté client (aucune dépendance, aucun secret).
 *
 * Dataset complet : datasets/sites_web/train.jsonl (manifeste MANIFEST.json).
 */

export interface FicheArchetypeSites {{
  label: string;
  avecEtat: boolean;
  sections: string[];
  appType: "site" | "app";
}}

export interface DesignTokens {{
  label: string;
  accent: string;
  accentClair: string;
  texte: string;
  fond: string;
  muted: string;
  style: string;
}}

export const DATASET_SITES_WEB: {{
  archetypes: Record<string, FicheArchetypeSites>;
  industries: Record<string, DesignTokens>;
  sectionsRoles: Record<string, string>;
  exigences: readonly string[];
  nbExemples: number;
}} = {corps};

export const ARCHETYPES_SITES = DATASET_SITES_WEB.archetypes;

export const INDUSTRIES_SITES = DATASET_SITES_WEB.industries;

export const ROLES_SECTIONS = DATASET_SITES_WEB.sectionsRoles;

/** Liste des archétypes du dataset (libellés + clés), ordre stable. */
export function listeArchetypesSites(): {{ cle: string; label: string }}[] {{
  return Object.entries(ARCHETYPES_SITES).map(([cle, v]) => ({{ cle, label: v.label }}));
}}
"""
    with open(os.path.join(DOSSIER_LIB, "dataset-sites-web.ts"), "w", encoding="utf-8") as f:
        f.write(ts)


def main() -> None:
    os.makedirs(DOSSIER_DATASET, exist_ok=True)
    exemples = construire_exemples()

    with open(os.path.join(DOSSIER_DATASET, "train.jsonl"), "w", encoding="utf-8") as f:
        for ex in exemples:
            f.write(json.dumps(ex, ensure_ascii=False) + "\n")

    with open(os.path.join(DOSSIER_DATASET, "sample.jsonl"), "w", encoding="utf-8") as f:
        for ex in exemples[:200]:
            f.write(json.dumps(ex, ensure_ascii=False) + "\n")

    manifeste = {
        "name": "gen3ia-sites_web-v1",
        "description": (
            "Génération de sites web et d'apps : 14 archétypes (vitrine, portfolio, "
            "restaurant, immobilier, clinique, école, agence, blog, boutique, "
            "rendez-vous, contact, liste, tableau de bord, notes) × 8 industries "
            "avec tokens de design par secteur, sections canoniques, SEO, "
            "exigences responsive/a11y/perf. Patrons génériques (aucun site copié)."
        ),
        "rows": len(exemples),
        "languages": ["fr"],
        "task_types": [
            "site_architecture",
            "design_system_selection",
            "html_standalone_generation",
            "react_component_generation",
            "seo_metadata",
            "accessible_markup",
        ],
        "full_data": "dataset:sites_web/train.jsonl",
        "sample_rows": min(200, len(exemples)),
        "generated_at": "2026-12-15T15:00:00+00:00",
        "seed": 42,
    }
    with open(os.path.join(DOSSIER_DATASET, "MANIFEST.json"), "w", encoding="utf-8") as f:
        json.dump(manifeste, f, ensure_ascii=False, indent=2)
        f.write("\n")

    ecrire_ts(exemples)

    print(f"train.jsonl : {len(exemples)} exemples")
    print(f"sample.jsonl : {min(200, len(exemples))} exemples")
    print(f"archetypes : {len(ARCHETYPES)} × industries : {len(INDUSTRIES)} = {len(ARCHETYPES)*len(INDUSTRIES)*NB_PAR_COMBO} combos")
    print("lib/gen3/dataset-sites-web.ts écrit")


if __name__ == "__main__":
    main()
