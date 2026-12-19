/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — PURGE VPS (session 10) : le point unique qui     */
/* demande à l'ouvrier de supprimer les données d'une tâche traitée.    */
/* Best-effort : absent ou injoignable, la purge TTL de secours du      */
/* worker s'applique quand même — la donnée ne résid jamais au-delà.    */
/* ------------------------------------------------------------------ */
import "server-only";

import { configVps, creerClientVpsHttp } from "./orchestrateur";
import { estIdentifiantTache } from "./signature";

/** Purge la copie VPS d'une tâche (true si confirmée, false sinon). */
export async function purgerSiConfigure(tacheId: string): Promise<boolean> {
  if (!estIdentifiantTache(tacheId)) return false;
  const config = configVps();
  if (!config) return false;
  return creerClientVpsHttp(config).purger(tacheId);
}
