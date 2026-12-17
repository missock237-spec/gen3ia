/**
 * MOTEUR 10 — EXPERT INTELLIGENCE ENGINE (routeur de modèles experts).
 *
 * Sélection DÉTERMINISTE des capacités Gen3ia nécessaires pour une tâche
 * cognitive, selon : domaine, difficulté, type, qualité attendue,
 * ressources disponibles (RAM — VPS 2 Go), coût d'inférence.
 *
 * Réutilisation stricte : le registre décrit les MODÈLES DÉJÀ INTÉGRÉS
 * de Gen3ia (moteur de langage interne, encodeur lexical local, modèles
 * vision ONNX, services annexes). Aucun modèle n'est téléchargé ici.
 */

export interface ModèleExpert {
  id: string;
  domaine: string;
  tâches: string[];
  /** Qualité attendue 0..1 (mesurée par les bancs Gen3ia existants). */
  qualité: number;
  /** Coût d'inférence relatif 0..1 (temps + RAM). */
  coût: number;
  /** RAM résidente estimée en Mo (0 = pas de résidence — chargé à la demande). */
  ramMo: number;
  /** true si le modèle est déjà en production Gen3ia. */
  enProduction: boolean;
}

export const REGISTRE_MODÈLES: ModèleExpert[] = [
  { id: "gen3-langage-interne", domaine: "*", tâches: ["synthese", "conversation", "reecriture"], qualité: 0.7, coût: 0.3, ramMo: 0, enProduction: true },
  { id: "encodeur-lexical-512d", domaine: "*", tâches: ["embarquement", "recherche", "deduplication"], qualité: 0.6, coût: 0.02, ramMo: 0, enProduction: true },
  { id: "moteur-vision-onnx", domaine: "vision", tâches: ["image", "analyse_visuelle", "veto"], qualité: 0.75, coût: 0.7, ramMo: 900, enProduction: true },
  { id: "ocr-local", domaine: "vision", tâches: ["ocr", "document_numérisé"], qualité: 0.7, coût: 0.5, ramMo: 300, enProduction: true },
  { id: "transformers-hf-local", domaine: "*", tâches: ["embarquement_riche", "classification"], qualité: 0.85, coût: 0.6, ramMo: 400, enProduction: false },
  { id: "bm25-gcke", domaine: "*", tâches: ["recherche", "recherche_lexicale"], qualité: 0.65, coût: 0.01, ramMo: 0, enProduction: true },
];

export interface BesoinTâche {
  domaine: string;
  tâche: string;
  /** difficulté 0..1 (estimée par le Knowledge Intelligence Router). */
  difficulté: number;
  /** qualité minimale exigée 0..1. */
  qualitéMin?: number;
  /** RAM disponible en Mo (défaut : budget conservateur VPS 2 Go). */
  ramDisponibleMo?: number;
  /** true = minimiser le coût même au prix de la qualité. */
  modeEco?: boolean;
}

export interface ChoixExpert {
  modèle: ModèleExpert | null;
  justification: string;
  alternatives: ModèleExpert[];
}

/**
 * Sélection : filtre (tâche + domaine + RAM) puis score
 *   qualité × (1 − coût si modeEco) − pénalité RAM
 * avec seuil de qualité minimum ; le moteur interne Gen3 est le repli.
 */
export function sélectionnerModèle(besoin: BesoinTâche): ChoixExpert {
  const ramDispo = besoin.ramDisponibleMo ?? 600;
  const éligibles = REGISTRE_MODÈLES.filter((m) =>
    m.enProduction &&
    (m.domaine === "*" || m.domaine === besoin.domaine) &&
    m.tâches.includes(besoin.tâche) &&
    m.ramMo <= ramDispo &&
    m.qualité >= (besoin.qualitéMin ?? 0.5),
  );
  if (éligibles.length === 0) {
    const repli = REGISTRE_MODÈLES.find((m) => m.id === "gen3-langage-interne") ?? null;
    return {
      modèle: repli,
      justification: "aucun expert spécialisé éligible (RAM/qualité/domaine) — repli sur le moteur interne Gen3",
      alternatives: [],
    };
  }
  const classés = [...éligibles].sort((a, b) => {
    const sa = besoin.difficulté * a.qualité - (besoin.modeEco ? a.coût : 0) - a.ramMo / ramDispo * 0.3;
    const sb = besoin.difficulté * b.qualité - (besoin.modeEco ? b.coût : 0) - b.ramMo / ramDispo * 0.3;
    return sb - sa;
  });
  const meilleur = classés[0];
  return {
    modèle: meilleur,
    justification: `domaine=${besoin.domaine} tâche=${besoin.tâche} difficulté=${besoin.difficulté} → ${meilleur.id} (qualité ${meilleur.qualité}, coût ${meilleur.coût}, RAM ${meilleur.ramMo} Mo ≤ ${ramDispo} Mo)`,
    alternatives: classés.slice(1, 3),
  };
}

/** Plan complet de mobilisation pour une requête (plusieurs tâches). */
export function planifierExperts(besoin: BesoinTâche, tâchesSupplémentaires: string[] = []): ChoixExpert[] {
  const plan = [sélectionnerModèle(besoin)];
  let ramCumulée = plan[0].modèle?.ramMo ?? 0;
  for (const tâche of tâchesSupplémentaires) {
    const restant = (besoin.ramDisponibleMo ?? 600) - ramCumulée;
    const choix = sélectionnerModèle({ ...besoin, tâche, ramDisponibleMo: Math.max(100, restant) });
    plan.push(choix);
    ramCumulée += choix.modèle?.ramMo ?? 0;
  }
  return plan;
}
