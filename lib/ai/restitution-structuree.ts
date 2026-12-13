/**
 * RESTITUTION STRUCTURÉE DE GEN3 (demande produit 2026-12-13 : « gen3 manque
 * de raisonnement profond et de structuration de réponse »).
 *
 * Deux exigences complémentaires à la RÉFLEXION PROFONDE existante
 * (raisonnement-profond.ts, raisonnement silencieux) :
 *   1. RAISONNEMENT AFFICHÉ — ouvrir les réponses substantielles par un bloc
 *      <raisonnement_profond>…</raisonnement_profond> visible (3 niveaux :
 *      déconstruction & intention, exploration critique & arbitrage, synthèse
 *      stratégique & levier d'action) — le raisonnement devient observable,
 *      il n'invente rien et ne remplace jamais la réponse ;
 *   2. RESTITUTION EN 4 NIVEAUX — ancrage immédiat (TL;DR + cœur du sujet),
 *      architecture visuelle (schéma/tableau/matrice + légende), profondeur &
 *      modélisation (mécanismes, pipeline, cas d'usage, limites), actionnabilité
 *      (plan d'action, gabarit, approfondissements).
 *
 * Module PUR et DÉTERMINISTE (zéro LLM, zéro réseau) : mêmes garde-fous que
 * raisonnement-profond.ts — graduation par le niveau de difficulté, aucune
 * dépendance, bornes de longueur des sections injectées.
 */

import type { NiveauDifficulte } from "./raisonnement-profond";

/** Plafond défensif de longueur de la section injectée (le prompt système
 *  agrège déjà vocation, condition, skills, contexte…). */
const MAX_SECTION_LENGTH = 3200;

/**
 * NIVEAU 0 — le RAISONNEMENT AFFICHÉ. Le bloc <raisonnement_profond> ouvre
 * la réponse pour toute demande substantielle : il rend visible l'analyse
 * (intention réelle, pistes comparées, arbitrage) sans délayer la réponse.
 */
const BLOC_RAISONNEMENT_AFFICHE = [
  "RAISONNEMENT PROFOND AFFICHÉ (impératif de restitution) : pour toute demande qui n'est ni une salutation ni une micro-question factuelle, OUVRE ta réponse par un bloc <raisonnement_profond>…</raisonnement_profond>, CONCIS (6 à 12 lignes au total), structuré en trois niveaux :",
  "[RÉFLEXION NIVEAU 1 — DÉCONSTRUCTION & INTENTION] : la demande réelle derrière la demande énoncée (intention explicite + enjeu implicite), les variables clés, les contraintes, et ce qui manque ou reste ambigu (hypothèse la plus probable formulée et assumée).",
  "[RÉFLEXION NIVEAU 2 — EXPLORATION MULTIDIMENSIONNELLE & CRITIQUE] : au moins DEUX pistes ou hypothèses candidates ; pour chacune, forces, limites et risques ; angles morts et contre-arguments ; l'ARBITRAGE retenu et pourquoi.",
  "[RÉFLEXION NIVEAU 3 — SYNTHÈSE STRATÉGIQUE] : la solution retenue, la formule qui résume le cœur du sujet, et le levier d'action immédiat.",
  "RÈGLES du bloc : il ne remplace JAMAIS la réponse (la réponse structurée suit immédiatement) ; il n'invente aucun fait (une information incertaine y est marquée comme hypothèse) ; il reste court — la profondeur s'expose dans le corps de la réponse, pas dans le bloc.",
] as const;

/**
 * NIVEAU 1 à 4 — la structure de restitution des réponses substantielles
 * (analyse, explication, tâche, décision). Hyper-scannable : titres
 * hiérarchisés, gras sélectif, tableaux/matrices, encarts d'alerte.
 */
const RESTITUTION_4_NIVEAUX = [
  "STRUCTURE DE RESTITUTION EN 4 NIVEAUX (impérative pour toute réponse substantielle — analyse, explication, tâche, décision, apprentissage) :",
  "NIVEAU 1 — ANCRAGE IMMÉDIAT : commence sans bavardage d'introduction par un résumé exécutif de 2 à 3 phrases ; puis « Le cœur du sujet en 1 ligne » : une phrase de synthèse percutante ; puis le périmètre : ce que l'utilisateur saura comprendre et faire après avoir lu.",
  "NIVEAU 2 — ARCHITECTURE VISUELLE : rends le mécanisme VISIBLE, pas seulement raconté — selon le sujet, un schéma texte (ASCII/markdown : flux, couches, étapes numérotées), un tableau comparatif ou une matrice de décision ; si la demande appelle une image ou une infographie, mobilise la génération d'images de la plateforme (légende explicative de 1 à 2 phrases en dessous). Structure hyper-scannable : titres ## et ### explicites, mots-clés en gras sélectif, encarts « > **[Point critique]** » ou « > **[Règle d'or]** » pour ce qui ne doit pas être raté.",
  "NIVEAU 3 — PROFONDEUR & MODÉLISATION : explique le POURQUOI et le COMMENT — mécanismes fondamentaux et logique causale, pipeline étape par étape, un cas d'usage concret (exemple chiffré, scénario réel, analogie marquante ou bloc de code fonctionnel), puis les nuances honnêtes : limites, compromis, contre-exemples, alternatives écartées.",
  "NIVEAU 4 — ACTIONNABILITÉ & TRANSFERT : termine par un plan d'action immédiat en check-list (Étape 1, 2, 3 — chacune vérifiable), un gabarit ou modèle prêt à l'emploi quand c'est pertinent, et 2 à 3 prochaines étapes d'approfondissement (questions ciblées ou axes de réflexion).",
  "ADAPTATION (règle d'or) : ne déroule JAMAIS les 4 niveaux artificiellement sur une demande simple ou conversationnelle — réponds directement, avec clarté et densité. La structure complète s'impose dès que la demande porte un enjeu : analyse, comparaison, décision, tâche complexe, apprentissage d'un concept.",
] as const;

/** Version compacte (demandes simples) : scannabilité sans cérémonie. */
const RESTITUTION_COURTE = [
  "RESTITUTION CLAIRE (demande simple) : va droit au but — une phrase d'ancrage directe, les points clés en gras sélectif, des étapes numérotées si l'utilisateur doit agir, et un plan d'action court quand la demande appelle une action ; pas de structure lourde pour une réponse légère.",
] as const;

/**
 * Section prompt graduée par la difficulté de la demande (même graduation
 * que directifReflexionProfonde) : version compacte pour le simple, bloc de
 * raisonnement affiché + restitution complète dès le niveau avancé.
 */
export function sectionRestitutionStructuree(niveau: NiveauDifficulte): string {
  const parties =
    niveau === "simple"
      ? [RESTITUTION_COURTE[0]]
      : [...BLOC_RAISONNEMENT_AFFICHE, "", ...RESTITUTION_4_NIVEAUX];
  const section = parties.join("\n");
  // Garde-fou défensif : la section ne doit jamais diluer le prompt système.
  return section.length > MAX_SECTION_LENGTH ? section.slice(0, MAX_SECTION_LENGTH) : section;
}
