/**
 * APPRENTISSAGE SÉCURISÉ — ÉTAPE G (Phase 7).
 *
 * Cycle : DONNÉES → ÉVAL AVANT → APPRENTISSAGE → ÉVAL APRÈS → VALIDATION →
 * (si dégradation) ROLLBACK — l'apprentissage qui DÉGRADE le rappel déjà
 * acquis est ANNULÉ (restauration de l'état exact du cortex via
 * exporterEtat/importerEtat — mécanismes réels, pas des simulations).
 *
 * SONDES : les questions de contrôle sont des motifs DÉJÀ ACQUIS ; leur
 * réponse attendue est capturée AVANT l'apprentissage (baseline verbatim).
 * La propriété testée : apprendre du nouveau ne doit PAS dégrader l'ancien
 * (prévention de l'oubli catastrophique, mesurée).
 */

import { cleMotif, type CortexLangagierGen3 } from "../generation/language";

/** Sonde de non-régression : motif à surveiller (réponse capturée avant). */
export interface Sonde {
  motif: string;
}

/** Résultat d'une évaluation de sondes (précision de rappel verbatim). */
export interface EvaluationSondes {
  total: number;
  rappelsConformes: number;
  precision: number;
}

/** Résultat complet de l'apprentissage sécurisé. */
export interface ResultatApprentissageSecurise {
  avant: EvaluationSondes;
  apres: EvaluationSondes;
  accepte: boolean;
  rollbackEffectue: boolean;
  /** Précision de rappel APRÈS rollback (0..100) — la restauration doit
   *  ramener à la baseline ; toute valeur inférieure est signalée. */
  precisionApresRollback?: number;
  raison: string;
}

const normaliser = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** ÉVALUE les sondes : la réponse actuelle correspond-elle à la baseline ? */
function evaluerSondes(cortex: CortexLangagierGen3, sondes: readonly { motif: string; baseline: string }[]): EvaluationSondes {
  let conformes = 0;
  for (const sonde of sondes) {
    const reponse = cortex.repondre(sonde.motif);
    if (reponse && normaliser(reponse.texte) === normaliser(sonde.baseline)) conformes += 1;
  }
  return {
    total: sondes.length,
    rappelsConformes: conformes,
    precision: sondes.length > 0 ? Math.round((conformes / sondes.length) * 1000) / 10 : 100,
  };
}

/**
 * APPREND SÉCURISÉMENT : baseline → snapshot → apprentissage → re-mesure →
 * validation (ou rollback intégral si le rappel acquis s'est dégradé).
 */
export function apprendreSecurise(
  cortex: CortexLangagierGen3,
  nouvellesPaires: readonly { motif: string; reponse: string; theme?: string }[],
  motifsSondes: readonly string[],
  options?: { theme?: string },
): ResultatApprentissageSecurise {
  // 1. BASELINE : réponses actuelles des motifs de contrôle (avant).
  const sondes = motifsSondes.map((motif) => {
    const r = cortex.repondre(motif);
    return { motif, baseline: r?.texte ?? "" };
  });

  // 2. ÉVAL AVANT.
  const avant = evaluerSondes(cortex, sondes);

  // 3. SNAPSHOT exact de l'état (rollback possible — mécanisme réel).
  const snapshot = cortex.exporterEtat();

  // 4. APPRENTISSAGE — chaque paire garde SON propre thème (multi-thèmes
  // supporté) ; le ROLLBACK est calculé par CLÉS DE MOTIF : seules les paires
  // réellement ajoutées (clé absente du snapshot des clés existantes) sont
  // retirées — même si chacune porte un thème différent (bug historique
  // corrigé : l'oubli par thème ratait les lots hétérogènes).
  const clesAvant = new Set(cortex.exporterEtat().pairesPersonnalisees?.map((p) => cleMotif(p.motif)) ?? []);
  const clesApprises = nouvellesPaires
    .map((p) => cleMotif(p.motif))
    .filter((cle) => !clesAvant.has(cle));
  cortex.apprendre(
    nouvellesPaires.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: p.theme ?? options?.theme ?? "apprentissage-securise" })),
    { personnalisees: true },
  );

  // 5. ÉVAL APRÈS.
  const apres = evaluerSondes(cortex, sondes);

  // 6. VALIDATION / ROLLBACK.
  if (apres.rappelsConformes < avant.rappelsConformes) {
    // ROLLBACK RÉEL PAR CLÉS : EXACTEMENT les paires ajoutées par CET
    // apprentissage (quel que soit leur thème) — jamais les connaissances
    // antérieures. importerEtat est un MERGE (il ne retire rien) — il ne
    // peut pas servir seul de rollback (bug découvert par le banc G2) ;
    // il sert ici uniquement à RESTAURER les poids d'usage du snapshot.
    cortex.oublierPaires(clesApprises);
    if (snapshot.poidsUsage) cortex.importerEtat({ poidsUsage: snapshot.poidsUsage });
    const apresRollback = evaluerSondes(cortex, sondes);
    return {
      avant,
      apres,
      accepte: false,
      rollbackEffectue: true,
      precisionApresRollback: apresRollback.precision,
      raison: `dégradation détectée (${apres.rappelsConformes}/${apres.total} < ${avant.rappelsConformes}/${avant.total}) — état restauré, rappel retrouvé : ${apresRollback.rappelsConformes}/${apresRollback.total}`,
    };
  }
  return {
    avant,
    apres,
    accepte: true,
    rollbackEffectue: false,
    raison: `aucune dégradation (${apres.rappelsConformes}/${apres.total} conforme) — apprentissage conservé`,
  };
}
