/**
 * THALAMUS-ESSAIM — le routeur des colonnes corticales sur l'état VRAI du
 * maillage (Tâche 2 du plan d'intégration).
 *
 * Le thalamus logique (lib/neural/distribue/thalamus.ts) route sur une
 * fonction d'éligibilité injectée ; ce module fournit cette fonction depuis
 * le protocole RÉEL de l'essaim (lib/essaim-agents : messages "battement"
 * dont la charge est étendue avec batterie, chargeGpu/cpu, latence, colonnes
 * — voir ChargeBattement dans types.ts, rétrocompatible v1).
 *
 * Politiques explicites (criteres du plan) :
 *   · fraîcheur : battement reçu depuis < timeoutMs (défaut 30 000) —
 *     sinon le nœud est considéré EN PANNE (re-routage tracé) ;
 *   · autonomie : batterie > batterieMin (0,2) OU nœud en charge ;
 *   · charge GPU < chargeGpuMax (0,8) ;
 *   · latence mesurée < latenceMaxMs (200).
 *
 * Module PUR : le registre est alimenté par `ingérerBattement` (le canal
 * réel noeud-agents livre les messages ; ici on ne suppose aucun réseau).
 */
import { partitionnerEnColonnes, placerColonnes, routerRequete, type Colonne, type NoeudPlacement, type Placement, type RoutageRequete } from "./thalamus";
import type { ChargeBattement } from "@/lib/essaim-agents/types";

export interface PolitiqueEssaim {
  /** Timeout du battement au-delà duquel le nœud est en panne. */
  readonly timeoutMs: number;
  /** Plancher de batterie (annulé si le nœud déclare être en charge). */
  readonly batterieMin: number;
  /** Plafond de charge GPU. */
  readonly chargeGpuMax: number;
  /** Latence maximale mesurée vers le central (ms). */
  readonly latenceMaxMs: number;
}

export const POLITIQUE_ESSAIM_DEFAUT: PolitiqueEssaim = {
  timeoutMs: 30_000,
  batterieMin: 0.2,
  chargeGpuMax: 0.8,
  latenceMaxMs: 200,
};

export interface VueBattement {
  readonly noeudId: string;
  readonly charge: ChargeBattement;
  /** Horodatage (ms epoch) de la DERNIÈRE onde de vie reçue. */
  readonly recuA: number;
}

/** Registre temps réel des nœuds de l'essaim. */
export class RegistreEssaim {
  private vues = new Map<string, VueBattement>();

  /** Ingestion d'un message "battement" réel (schéma ChargeBattement v1+). */
  ingérerBattement(noeudId: string, charge: ChargeBattement, recuA = Date.now()): void {
    this.vues.set(noeudId, { noeudId, charge, recuA });
  }

  /** Vue d'un nœud (ou null si jamais vu). */
  vue(noeudId: string): VueBattement | null {
    return this.vues.get(noeudId) ?? null;
  }

  /** Nœuds actuellement connus du registre. */
  ids(): string[] {
    return [...this.vues.keys()].sort();
  }

  /** ÉLIGIBILITÉ selon les politiques : fraîcheur, autonomie, charge GPU,
   *  latence. Raison de refus explicite pour la traçabilité. */
  eligible(noeudId: string, politique: PolitiqueEssaim = POLITIQUE_ESSAIM_DEFAUT, maintenant = Date.now()): { oui: boolean; raison: string } {
    const v = this.vues.get(noeudId);
    if (!v) return { oui: false, raison: "jamais-vu" };
    if (maintenant - v.recuA >= politique.timeoutMs) return { oui: false, raison: "battement-expire (panne)" };
    if (v.charge.amplitude <= 0) return { oui: false, raison: "amplitude-morte" };
    const b = v.charge.batterie;
    if (b !== undefined && !v.charge.enCharge && b <= politique.batterieMin) return { oui: false, raison: `batterie-trop-basse (${b})` };
    const g = v.charge.chargeGpu;
    if (g !== undefined && g >= politique.chargeGpuMax) return { oui: false, raison: `surcharge-gpu (${g})` };
    const lat = v.charge.latenceMs;
    if (lat !== undefined && lat >= politique.latenceMaxMs) return { oui: false, raison: `latence-trop-haute (${lat}ms)` };
    return { oui: true, raison: "eligible" };
  }

  /** Purge les vues dont le battement a expiré (retourne les nœuds perdus). */
  purger(maintenant = Date.now(), politique: PolitiqueEssaim = POLITIQUE_ESSAIM_DEFAUT): string[] {
    const perdus: string[] = [];
    for (const [id, v] of this.vues) {
      if (maintenant - v.recuA >= politique.timeoutMs) {
        this.vues.delete(id);
        perdus.push(id);
      }
    }
    return perdus;
  }
}

/** Routage d'une requête sur l'état VRAI du registre : les colonnes ne sont
 *  envoyées QU'aux nœuds éligibles ; en cas de panne, re-routage vers les
 *  secours du placement (tracé dans reroutages du résultat). */
export function routerSurEssaim(
  prompt: string,
  colonnes: readonly Colonne[],
  placement: Placement,
  registre: RegistreEssaim,
  opts: { colonnesActivesK?: number; politique?: PolitiqueEssaim; maintenant?: number } = {},
): RoutageRequete & { eligiblesUtilises: string[] } {
  const politique = opts.politique ?? POLITIQUE_ESSAIM_DEFAUT;
  const maintenant = opts.maintenant ?? Date.now();
  const dispo = (id: string): boolean => registre.eligible(id, politique, maintenant).oui;
  const r = routerRequete(prompt, colonnes, placement, { colonnesActivesK: opts.colonnesActivesK, noeudDisponible: dispo });
  return { ...r, eligiblesUtilises: r.noeudsCibles.filter((id) => dispo(id)) };
}

/** Utilitaire : crée le couple (colonnes, placement) pour un maillage donné
 *  (facile à brancher sur le placement réel persisté du thalamus). */
export function preparerMaillage(nbNeurones: number, tailleColonne: number, noeuds: readonly NoeudPlacement[], graine = 42): { colonnes: Colonne[]; placement: Placement } {
  const colonnes = partitionnerEnColonnes(nbNeurones, tailleColonne);
  return { colonnes, placement: placerColonnes(colonnes, noeuds, graine) };
}
