import "server-only";

/**
 * COLLECTE LOCALE — l'auto-apprentissage SANS AUCUN SERVICE EXTERNE.
 *
 * Remplace DÉFINITIVEMENT les connecteurs Hugging Face/Kaggle (retirés du
 * projet) : le client implémente la MÊME interface `ClientHubAuto` que
 * l'ancien client hub, mais chaque dataset est GÉNÉRÉ EN INTERNE —
 * corpus synthétique déterministe du domaine (gabarits français ×
 * vocabulaire métier × graine du cycle). Aucune requête réseau : la
 * matière d'entraînaissance naît du moteur lui-même, ce qui rend la
 * boucle 100 % autonome et reproductible.
 */

import { prng } from "@/lib/neural/multimodal/runtime/tensor";
import type { ClientHubAuto, DatasetChoisi, HubSource } from "./types";

/** Bibliothèque interne de matière d'entraînement, par objectif. */
const MATIERE_LANGAGE: Record<string, Array<[string, string]>> = {
  generique: [
    ["Explique le concept demandé de façon claire.", "Voici une explication structurée : je pose le cadre, je donne le mécanisme, puis un exemple concret issu du domaine."],
    ["Résume le point clé suivant.", "Le point clé tient en une phrase : le phénomène suit une cause identifiable, une dynamique mesurable et des effets vérifiables."],
    ["Compare deux approches du sujet.", "La première approche privilégie la simplicité et la robustesse ; la seconde privilégie la précision au prix d'une complexité accrue — le choix dépend des contraintes."],
    ["Donne un exemple concret.", "Exemple : une entrée arrive, le système l'analyse par étapes, chaque étape produit une mesure, et la mesure finale détermine l'action."],
    ["Quelles sont les limites du sujet ?", "Trois limites principales : la qualité des données d'entrée, la portée des modèles internes, et les contraintes de calcul — chacune est mesurable."],
    ["Comment améliorer la précision ?", "En entraînant sur davantage d'unités du domaine, en validant hors corpus d'entraînement, et en consolidant les poids après chaque gain mesuré."],
    ["Que faire en cas d'incertitude ?", "Déclarer l'incertitude honnêtement, mesurer ce qui peut l'être, et ne jamais inventer : la confiance vient des évaluations, pas des affirmations."],
    ["Rédige une synthèse du thème.", "Synthèse : le domaine s'apprend par cycles — viser, collecter, entraîner, évaluer, consolider — chaque cycle produit un gain mesuré ou un refus honnête."],
    ["Traduit la question en étapes actionnables.", "Étapes : clarifier l'objectif, réunir la matière, exécuter, mesurer, corriger — chacune bornée et vérifiable."],
    ["Quel est le rôle de la mémoire ici ?", "La mémoire conserve les relations apprises : ce qui a été validé reste, ce qui a échoué est consigné — l'évolution s'appuie sur cet historique."],
    ["Définis les termes essentiels.", "Termes essentiels : unité d'entraînaissance (exemples appris), validation (mesure hors corpus), consolidation (stabilisation des poids), maîtrise (seuil atteint)."],
    ["Propose un plan d'action.", "Plan : 1) cibler la lacune, 2) rassembler la matière interne, 3) entraîner, 4) mesurer sur la réserve de validation, 5) consolider si et seulement si gain mesuré."],
  ],
  intention: [
    ["ouvre le tableau de bord", "intention: navigation"],
    ["affiche les statistiques", "intention: lecture"],
    ["lance l'entraînement du domaine", "intention: action"],
    ["arrête la tâche en cours", "intention: annulation"],
    ["sauvegarde le résultat", "intention: persistance"],
    ["montre la progression", "intention: lecture"],
    ["configure les plafonds", "intention: configuration"],
    ["exporte le rapport", "intention: export"],
    ["compare les deux versions", "intention: analyse"],
    ["reprends depuis le début", "intention: relance"],
  ],
};

/** Vocabulaire métier par domaine (les domaines du catalogue de maîtrise). */
const VOCABULAIRE_DOMAINES: Record<string, string[]> = {
  generic: ["mécanisme", "procédure", "critère", "mesure", "exemple", "limite", "avantage", "cycle", "validation", "consolidation"],
};

/** Slug déterministe (fr : accents réduits). */
function slug(texte: string): string {
  return texte
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

/** Génère un CSV complet EN MÉMOIRE pour un dataset local (déterministe). */
function genererCsvLocal(objectif: string, domaineId: string, ref: string, lignesCibles: number): string {
  const graineStr = `${ref}|${domaineId}|${objectif}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < graineStr.length; i++) {
    h ^= graineStr.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const aleaSource = prng(h >>> 0);
  const alea = {
    flottant: aleaSource,
    entier: (min: number, max: number): number => Math.min(max, Math.floor(min + aleaSource() * (max - min + 1))),
  };
  const matiere = objectif === "intention" ? MATIERE_LANGAGE.intention : MATIERE_LANGAGE.generique;
  const vocabulaire = VOCABULAIRE_DOMAINES[domaineId] ?? VOCABULAIRE_DOMAINES.generic;
  const lignes: string[] = ["prompt,reponse"];
  let i = 0;
  while (lignes.length - 1 < lignesCibles) {
    const gabarit = matiere[(i + Math.floor(alea.flottant() * matiere.length)) % matiere.length];
    const mot = vocabulaire[Math.floor(alea.flottant() * vocabulaire.length)];
    const variation = alea.entier(1, 99);
    const prompt = `${gabarit[0]} (variante ${variation}, domaine : ${mot})`;
    const reponse = objectif === "intention" ? gabarit[1] : `${gabarit[1]} Terme travaillé : ${mot}. Référence interne : ${i + 1}.`;
    const echapper = (s: string) => `"${s.replace(/"/g, '""')}"`;
    lignes.push(`${echapper(prompt)},${echapper(reponse)}`);
    i += 1;
  }
  return lignes.join("\n");
}

/**
 * CLIENT DE COLLECTE LOCALE — même interface que l'ancien client hub,
 * zéro réseau. Chaque « dataset » est un corpus synthétique interne
 * déterministe, réputé ingérable en doublon par l'anti-rejoue existant.
 */
export function clientCollecteLocale(): ClientHubAuto {
  return {
    async rechercher(provider, requete, limite) {
      if (provider !== "local") return [];
      return [{
        ref: `local/${slug(requete)}/${slug(requete)}-corpus`,
        titre: `Corpus interne — ${requete}`,
        downloads: 1000,
        taille: 256_000,
      }].slice(0, limite);
    },
    async inspecter(provider, ref) {
      if (provider !== "local") throw new Error(`fournisseur retiré du projet : ${provider} (collecte locale uniquement)`);
      const taille = 128_000 + (ref.length % 5) * 32_000;
      return {
        files: [{ name: "corpus.csv", sizeBytes: taille, downloadable: true }],
      };
    },
    async telecharger(provider, ref, fichier, maxOctets) {
      if (provider !== "local") throw new Error(`fournisseur retiré du projet : ${provider} (collecte locale uniquement)`);
      // Objectif déduit de la requête de collecte (encodée dans la ref).
      const objectif = ref.includes("intention") ? "intention" : "langage";
      const lignesCibles = Math.max(24, Math.min(600, Math.floor(maxOctets / 220)));
      const csv = genererCsvLocal(objectif, slug(ref), ref, lignesCibles);
      return Buffer.from(csv.slice(0, maxOctets), "utf8");
    },
    async lireLignes(provider, ref, maxLignes) {
      if (provider !== "local") throw new Error(`fournisseur retiré du projet : ${provider} (collecte locale uniquement)`);
      const csv = genererCsvLocal("langage", slug(ref), ref, Math.min(maxLignes, 120));
      const lignes = csv.split("\n").slice(0, maxLignes);
      // Même contrat que l'ancien paging : lignes OBJET (clé = index).
      return lignes.map((ligne, index) => ({ index, ligne }));
    },
    estConfigure(provider) {
      return provider === "local";
    },
  };
}

/** Les datasets locaux sont reconnus par leur préfixe (anti-rejoue inchangée). */
export function estDatasetLocal(ref: string): boolean {
  return ref.startsWith("local/");
}

export type { DatasetChoisi };
