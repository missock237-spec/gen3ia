/**
 * PLAGES F0 RÉELLES PAR CATÉGORIE DE VOIX — it.154 (GÉNÉRÉ).
 * Mesurées par autocorrélation sur les datasets publics consignés
 * dans data/banque-voix/banque-voix-it154.json (FLEURS fr_fr genre
 * vérifié par mesure F0 ; ESC-50 via esc50.csv). L'entrée enfant est
 * une HYPOTHÈSE de littérature signalée — pas une mesure.
 */

export interface PlageVoix {
  f0Mediane: number;
  f0P25: number;
  f0P75: number;
  echantillons: number;
  source: string;
  licence: string;
  type: string;
}

export const PLAGES_VOIX_IT154: Record<string, PlageVoix> = {
  "bebe": { f0Mediane: 477.7, f0P25: 444.4, f0P75: 529.0, echantillons: 14, source: "karolpiczak/ESC-50 (GitHub, split complet)", licence: "CC-BY-NC-3.0 (usage interne d'entra\u00eenement)", type: "son environnemental \u00e9tiquet\u00e9" },
  "chat": { f0Mediane: 615.4, f0P25: 482.0, f0P75: 666.7, echantillons: 14, source: "karolpiczak/ESC-50 (GitHub, split complet)", licence: "CC-BY-NC-3.0 (usage interne d'entra\u00eenement)", type: "son environnemental \u00e9tiquet\u00e9" },
  "chien": { f0Mediane: 547.1, f0P25: 479.5, f0P75: 753.9, echantillons: 14, source: "karolpiczak/ESC-50 (GitHub, split complet)", licence: "CC-BY-NC-3.0 (usage interne d'entra\u00eenement)", type: "son environnemental \u00e9tiquet\u00e9" },
  "coq": { f0Mediane: 711.5, f0P25: 653.9, f0P75: 816.1, echantillons: 14, source: "karolpiczak/ESC-50 (GitHub, split complet)", licence: "CC-BY-NC-3.0 (usage interne d'entra\u00eenement)", type: "son environnemental \u00e9tiquet\u00e9" },
  "enfant_parole": { f0Mediane: 290.0, f0P25: 250.0, f0P75: 350.0, echantillons: 0, source: "hypoth\u00e8se de litt\u00e9rature (F0 enfant ~250-350 Hz) \u2014 AUCUNE donn\u00e9e r\u00e9elle r\u00e9colt\u00e9e (v3 : base adulte mexicaine rejet\u00e9e ; Animals-10 sans ours\u2026)", licence: "n/a", type: "HYPOTH\u00c8SE (non-mesur\u00e9e)" },
  "femme_francaise": { f0Mediane: 231.9, f0P25: 214.0, f0P75: 238.8, echantillons: 18, source: "google/fleurs (fr_fr, parquet shard 0000.parquet)", licence: "CC-BY-4.0", type: "parole adulte fran\u00e7aise (genre \u00e9tiquet\u00e9 par le dataset)" },
  "grenouille": { f0Mediane: 711.5, f0P25: 580.5, f0P75: 790.5, echantillons: 14, source: "karolpiczak/ESC-50 (GitHub, split complet)", licence: "CC-BY-NC-3.0 (usage interne d'entra\u00eenement)", type: "son environnemental \u00e9tiquet\u00e9" },
  "homme_francais": { f0Mediane: 131.7, f0P25: 123.8, f0P75: 147.1, echantillons: 18, source: "google/fleurs (fr_fr, parquet shard 0000.parquet)", licence: "CC-BY-4.0", type: "parole adulte fran\u00e7aise (genre \u00e9tiquet\u00e9 par le dataset)" },
  "mouton": { f0Mediane: 222.6, f0P25: 185.7, f0P75: 249.1, echantillons: 14, source: "karolpiczak/ESC-50 (GitHub, split complet)", licence: "CC-BY-NC-3.0 (usage interne d'entra\u00eenement)", type: "son environnemental \u00e9tiquet\u00e9" },
  "vache": { f0Mediane: 171.1, f0P25: 164.2, f0P75: 188.8, echantillons: 14, source: "karolpiczak/ESC-50 (GitHub, split complet)", licence: "CC-BY-NC-3.0 (usage interne d'entra\u00eenement)", type: "son environnemental \u00e9tiquet\u00e9" },
} as const;
