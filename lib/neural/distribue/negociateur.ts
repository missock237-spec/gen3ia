/**
 * NÉGOCIATEUR DE RESSOURCES — marketplace (Phase 4 du plan de migration
 * distribué).
 *
 * Le dépôt a déjà : le transport fiable P2P (lib/essaim-agents/noeud-agents),
 * la validation par quorum (lib/ondes/consensus-essaim), le mesh privé
 * (lib/ondes/mesh-prive). Ce qui manque est le MARCHÉ : quand une requête
 * lourde demande des colonnes, les nœuds inactifs FONT OFFRE (colonnes,
 * charge, batterie, crédits) et le cerveau central retient le(s) meilleur(s)
 * contrat(s) selon des politiques explicites :
 *
 *   · SOUVERAINETÉ : un mesh privé REFUSE tout nœud hors parc (aucune
 *     négociation possible, refus motivé) ;
 *   · AUTONOMIE : un nœud dont la batterie < min ou la charge > max ne
 *     fait pas d'offre recevable (le nœud garde le droit de refuser) ;
 *   · BUDGET : le coût en crédits ne dépasse jamais le budget de la demande ;
 *   · MEILLEURE VALEUR : score = colonnes utiles / coût, pondéré par la
 *     marge de charge restante — sélection déterministe (ties par id).
 *
 * Module PUR — aucune dépendance Node, aucun réseau. Testé (contrats,
 * refus motivés, combinaison multi-offres, déterminisme).
 */

export interface OffreRessource {
  readonly noeudId: string;
  readonly colonnesOffertes: readonly number[];
  /** Charge actuelle ∈ [0, 1] (1 = saturé). */
  readonly charge: number;
  /** Batterie ∈ [0, 1] (1 = pleine). */
  readonly batterie: number;
  /** Coût total demandé en crédits (offre à prix fixe). */
  readonly coutCredits: number;
  /** Le nœud appartient-il au mesh privé du tenant ? */
  readonly meshPrive: boolean;
}

export interface DemandeRessource {
  readonly colonnesRequises: readonly number[];
  /** Budget maximum en crédits. */
  readonly creditsMax: number;
}

export interface PolitiqueNegociation {
  /** Batterie minimale pour qu'une offre soit recevable. */
  readonly batterieMin: number;
  /** Charge maximale pour qu'une offre soit recevable. */
  readonly chargeMax: number;
  /** Souveraineté mesh privé : n'accepter QUE des nœuds du parc. */
  readonly exigerMeshPrive: boolean;
}

export const POLITIQUE_DEFAUT: PolitiqueNegociation = {
  batterieMin: 0.25,
  chargeMax: 0.8,
  exigerMeshPrive: false,
};

export type RaisonRefus = "hors-mesh-prive" | "batterie-trop-basse" | "charge-trop-haute" | "aucune-colonne-utile" | "cout-hors-budget";

export interface OffreEvaluee {
  readonly offre: OffreRessource;
  readonly acceptee: boolean;
  readonly raison: RaisonRefus | "recevable";
  /** Colonnes de la demande couvertes par cette offre. */
  readonly colonnesUtiles: readonly number[];
  /** Score de valeur (∞ si gratuit) — utilisé pour l'ordonnancement. */
  readonly score: number;
}

export interface ContratNegocie {
  readonly accepte: boolean;
  /** Contrats retenus : [{ nœud → colonnes confiées }]. */
  readonly contrats: ReadonlyArray<{ noeudId: string; colonnes: readonly number[]; coutCredits: number }>;
  readonly coutTotal: number;
  /** Colonnes de la demande restées sans contrat (dégradé vers le central). */
  readonly colonnesNonCouvertes: readonly number[];
  readonly evaluations: readonly OffreEvaluee[];
}

/** Évalue une offre contre une demande et la politique. */
export function evaluerOffre(demande: DemandeRessource, offre: OffreRessource, politique: PolitiqueNegociation = POLITIQUE_DEFAUT): OffreEvaluee {
  const refus = (raison: RaisonRefus, utiles: readonly number[] = [], score = 0): OffreEvaluee =>
    ({ offre, acceptee: false, raison, colonnesUtiles: utiles, score });
  if (politique.exigerMeshPrive && !offre.meshPrive) return refus("hors-mesh-prive");
  if (offre.batterie < politique.batterieMin) return refus("batterie-trop-basse");
  if (offre.charge > politique.chargeMax) return refus("charge-trop-haute");
  const utiles = demande.colonnesRequises.filter((c) => offre.colonnesOffertes.includes(c));
  if (utiles.length === 0) return refus("aucune-colonne-utile");
  if (offre.coutCredits > demande.creditsMax) return refus("cout-hors-budget");
  const margeCharge = Math.max(0, 1 - offre.charge);
  const score = (utiles.length / Math.max(1, offre.coutCredits)) * (0.5 + 0.5 * margeCharge);
  return { offre, acceptee: true, raison: "recevable", colonnesUtiles: utiles, score };
}

/** Négocie : évalue toutes les offres, retient les meilleurs contrats
 *  jusqu'à couvrir la demande (ou budget épuisé), de façon déterministe. */
export function negocier(demande: DemandeRessource, offres: readonly OffreRessource[], politique: PolitiqueNegociation = POLITIQUE_DEFAUT): ContratNegocie {
  const evaluations = offres
    .map((o) => evaluerOffre(demande, o, politique))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : (a.offre.noeudId < b.offre.noeudId ? -1 : 1)));
  const restantes = new Set(demande.colonnesRequises);
  const contrats: Array<{ noeudId: string; colonnes: number[]; coutCredits: number }> = [];
  let coutTotal = 0;
  for (const ev of evaluations) {
    if (!ev.acceptee) continue;
    const utiles = ev.colonnesUtiles.filter((c) => restantes.has(c));
    if (utiles.length === 0) continue;
    if (coutTotal + ev.offre.coutCredits > demande.creditsMax) continue; // budget global
    contrats.push({ noeudId: ev.offre.noeudId, colonnes: [...utiles].sort((a, b) => a - b), coutCredits: ev.offre.coutCredits });
    coutTotal += ev.offre.coutCredits;
    for (const c of utiles) restantes.delete(c);
    if (restantes.size === 0) break;
  }
  return {
    accepte: contrats.length > 0,
    contrats,
    coutTotal,
    colonnesNonCouvertes: [...restantes].sort((a, b) => a - b),
    evaluations,
  };
}
