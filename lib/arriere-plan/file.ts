/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — FILE D'ORCHESTRE (session 12).                   */
/*                                                                     */
/* Mandat : « traiter plusieurs tâches simultanément pour chaque        */
/* utilisateur, résultats livrés dans l'ordre d'envoi ».                */
/*                                                                     */
/*   • SIMULTANÉITÉ : l'exécution reste parallèle — chaque tâche active */
/*     est conduite indépendamment (bail appareil propre, repli VPS     */
/*     propre, plafond TACHES_ACTIVES_MAX par utilisateur) ;            */
/*   • ORDRE : la LIVRAISON au fil suit STRICTEMENT le numéro d'envoi   */
/*     (`sequence`, assigné à la création). Une tâche terminée attend   */
/*     son tour tant qu'une tâche d'ordre inférieur n'est pas dans un   */
/*     état TERMINAL — l'échec et l'annulation n'obstruent jamais la    */
/*     file (états terminaux, ils traversent sans livrer) ;             */
/*   • OBSERVABILITÉ : rang d'attente par tâche + résumé de file pour   */
/*     une UI professionnelle (« 2ᵉ en attente de livraison »).         */
/*                                                                     */
/* Fonctions PURES (aucune I/O) : testées exhaustivement.               */
/* ------------------------------------------------------------------ */
import type { EtatTache, TacheArrierePlan } from "./types";

/** Les états terminaux (livree/annulee/echec) : rien à livrer, n'obstruent
 *  pas. Les non-terminaux (en_attente_appareil, en_cours_appareil,
 *  repli_vps) obstruent la livraison. */
const ETATS_TERMINAUX: ReadonlySet<EtatTache> = new Set<EtatTache>(["livree", "annulee", "echec"]);

export function estTerminal(etat: EtatTache): boolean {
  return ETATS_TERMINAUX.has(etat);
}

/** Clé d'ordre d'envoi : la séquence assignée à la création ; les tâches
 *  antérieures à la session 12 (sans séquence) passent en dernier. */
export function ordreTache(tache: TacheArrierePlan): number {
  return typeof tache.sequence === "number" && Number.isFinite(tache.sequence)
    ? tache.sequence
    : Number.MAX_SAFE_INTEGER;
}

/** Toutes les tâches d'une conversation, dans l'ORDRE D'ENVOI strict. */
export function ordonnerParEnvoi(taches: readonly TacheArrierePlan[]): TacheArrierePlan[] {
  return [...taches].sort((a, b) => {
    const delta = ordreTache(a) - ordreTache(b);
    if (delta !== 0) return delta;
    // Clé composite déterministe : même séquence (course extrême) →
    // createdAt puis id — l'ordre reste stable et reproductible.
    const crea = a.createdAt.localeCompare(b.createdAt);
    return crea !== 0 ? crea : a.id.localeCompare(b.id);
  });
}

/**
 * FILE DE LIVRAISON : dans l'ordre d'envoi, les « terminee » sont livrables
 * SEULEMENT jusqu'à la première tâche NON terminale (tête bloquante) —
 * au-delà, les résultats attendent leur tour (prochain balayage).
 * Retour : `livrables` (ordre garanti) + `teteBloquante` (id de la tâche
 * qui retient la file, null si la file est libre).
 */
export function fileLivraison(taches: readonly TacheArrierePlan[]): {
  livrables: readonly TacheArrierePlan[];
  teteBloquante: TacheArrierePlan | null;
} {
  const ordonnees = ordonnerParEnvoi(taches);
  const livrables: TacheArrierePlan[] = [];
  let teteBloquante: TacheArrierePlan | null = null;
  for (const tache of ordonnees) {
    if (tache.etat === "terminee") {
      if (teteBloquante === null) livrables.push(tache); // son tour est venu
      continue; // terminée APRÈS la tête bloquante : attend
    }
    if (!estTerminal(tache.etat)) {
      // Tête bloquante : active (en cours/repli/attente) — la file s'arrête.
      if (teteBloquante === null) teteBloquante = tache;
      continue;
    }
    // Terminal sans résultat (echec/annulee) : n'obstrue pas la file.
  }
  return { livrables, teteBloquante };
}

/** Rang d'attente de LIVRAISON d'une tâche : nombre de tâches d'ordre
 *  inférieur encore non terminales (0 = son tour est venu ou passé).
 *  Une tâche TERMINALE (livrée/échec/annulée) n'attend plus rien : 0. */
export function rangLivraison(tache: TacheArrierePlan, toutes: readonly TacheArrierePlan[]): number {
  if (estTerminal(tache.etat)) return 0;
  const borne = ordreTache(tache);
  let rang = 0;
  for (const autre of toutes) {
    if (autre.id === tache.id) continue;
    if (ordreTache(autre) < borne && !estTerminal(autre.etat)) rang += 1;
  }
  return rang;
}

/** RÉSUMÉ PROFESSIONNEL de la file (UI : « X en cours · Y en attente… »). */
export function etatFile(taches: readonly TacheArrierePlan[]): {
  readonly actives: number;
  readonly enAttenteLivraison: number;
  readonly prochainResultat: string | null;
  readonly teteBloquante: string | null;
} {
  const actives = taches.filter((t) => !estTerminal(t.etat)).length;
  const enAttenteLivraison = taches.filter((t) => t.etat === "terminee").length;
  const ordonnees = ordonnerParEnvoi(taches);
  const prochain = ordonnees.find((t) => t.etat === "terminee") ?? null;
  const { teteBloquante } = fileLivraison(taches);
  return {
    actives,
    enAttenteLivraison,
    prochainResultat: prochain?.id ?? null,
    teteBloquante: teteBloquante?.id ?? null,
  };
}
