/**
 * CONSOLIDATION DU NOYAU SNN — stabilité, plasticité régulée, robustesse
 * temporelle (plan de consolidation 2026, module 1).
 *
 * Trois mécanismes, composés PAR-DESSUS le portage fidèle (aucune
 * modification de Neurone/Synapse/ReseauNeuronalGen3 — les tests de
 * comportement exact restent valides) :
 *
 *  1. HOMÉOSTASIE ADAPTATIVE : seuil par neurone ajusté selon son taux de
 *     spike récent. Trop de spikes (saturation, « épilepsie ») → seuil ↑ ;
 *     pas assez (apathie) → seuil ↓. Borné autour du seuil d'origine.
 *
 *  2. STDP AVEC FENÊTRE DE CONSOLIDATION : potentiation si la source spike
 *     AVANT la cible (Δt>0, cause renforcée), dépression si la cible a spiqué
 *     avant la source (corrélation acausale) — décroissance exponentielle.
 *     Une synapse réactivée ≥ seuilConsolidation fois devient CONSOLIDÉE : sa plasticité est réduite d'un facteur
 *     labile (les renforcements récents sont labiles, les réactivés sont
 *     figés — prévention de l'oubli catastrophique).
 *
 *  3. ENSEMBLE TEMPOREL (inspiration RTE — Robust Temporal self-Ensemble) :
 *     la même entrée est rejouée k fois avec un bruit gaussien différent ;
 *     le pool gagnant est décidé par vote majoritaire — robustesse face
 *     aux perturbations adversariales de l'entrée.
 *
 * Module PUR — aucune dépendance Node.
 */

import { createRng } from "./rng";
import type { Neurone } from "./neuron";
import type { ReseauNeuronalGen3 } from "./network";

/** Configuration d'homéostasie. */
export interface ConfigHomeostasie {
  /** Taux de spike cible par neurone (fraction des pas), borne haute. */
  tauxMax?: number;
  /** Borne basse — en dessous : apathie, seuil réduit. */
  tauxMin?: number;
  /** Pas de temps entre deux régulations. */
  periode?: number;
  /** Amplitude de l'ajustement du seuil par régulation (fraction). */
  gain?: number;
  /** Bornes du seuil (multiplicateurs du seuil d'origine). */
  facteurMin?: number;
  facteurMax?: number;
}

const HOMEO_DEFAUTS: Required<ConfigHomeostasie> = {
  tauxMax: 0.5,
  tauxMin: 0.02,
  periode: 20,
  gain: 0.15,
  facteurMin: 0.5,
  facteurMax: 3.0,
};

/** Régulateur d'homéostasie : suit les spikes par neurone, ajuste les seuils. */
export class Homeostasie {
  private readonly cfg: Required<ConfigHomeostasie>;
  private readonly spikesDepuisRegulation = new Map<number, number>();
  private readonly seuilOrigine = new Map<number, number>();
  private readonly suivi = new Map<number, Neurone>();
  private pasDepuisRegulation = 0;
  /** Nombre de régulations effectuées (télémétrie). */
  regulations = 0;

  constructor(cfg: ConfigHomeostasie = {}) {
    this.cfg = { ...HOMEO_DEFAUTS, ...cfg };
  }

  /** Enregistre les neurones suivis (une fois, après construction du réseau). */
  suivre(neurones: Iterable<Neurone>): void {
    for (const n of neurones) {
      if (!this.suivi.has(n.id)) {
        this.seuilOrigine.set(n.id, n.threshold);
        this.suivi.set(n.id, n);
      }
    }
  }

  /** À appeler après chaque step() avec la liste des spikes du pas. */
  enregistrerPas(spikes: readonly number[]): void {
    for (const id of spikes) this.spikesDepuisRegulation.set(id, (this.spikesDepuisRegulation.get(id) ?? 0) + 1);
    this.pasDepuisRegulation += 1;
    if (this.pasDepuisRegulation >= this.cfg.periode) this.reguler();
  }

  /** Ajuste les seuils selon les taux observés depuis la dernière régulation.
   *  Les neurones SILENCIEUX (aucun spike) sont inclus — c'est eux qu'il faut
   *  réveiller en cas d'apathie. */
  reguler(): void {
    const pas = Math.max(1, this.pasDepuisRegulation);
    for (const [id, n] of this.suivi) {
      const spikes = this.spikesDepuisRegulation.get(id) ?? 0;
      const origine = this.seuilOrigine.get(id) ?? n.threshold;
      const taux = spikes / pas;
      if (taux > this.cfg.tauxMax) {
        n.threshold = Math.min(origine * this.cfg.facteurMax, n.threshold * (1 + this.cfg.gain));
      } else if (taux < this.cfg.tauxMin) {
        n.threshold = Math.max(origine * this.cfg.facteurMin, n.threshold * (1 - this.cfg.gain));
      }
    }
    this.spikesDepuisRegulation.clear();
    this.pasDepuisRegulation = 0;
    this.regulations += 1;
  }
}

/** Configuration STDP. */
export interface ConfigSTDP {
  /** Fenêtre de potentiation (pas de temps). */
  tauPlus?: number;
  /** Fenêtre de dépression (pas de temps). */
  tauMoins?: number;
  /** Amplitude de potentiation. */
  aPlus?: number;
  /** Amplitude de dépression. */
  aMoins?: number;
  /** Poids min/max. */
  poidsMin?: number;
  poidsMax?: number;
  /** Réactivations nécessaires pour consolider une synapse. */
  seuilConsolidation?: number;
  /** Facteur de plasticité résiduelle d'une synapse consolidée (labilité). */
  facteurLabile?: number;
}

const STDP_DEFAUTS: Required<ConfigSTDP> = {
  tauPlus: 4,
  tauMoins: 4,
  aPlus: 0.12,
  aMoins: 0.1,
  poidsMin: 0.05,
  poidsMax: 1.0,
  seuilConsolidation: 6,
  facteurLabile: 0.2,
};

/** Contrôleur STDP avec consolidation (module 1.2 du plan). */
export class StdpConsolidee {
  private readonly cfg: Required<ConfigSTDP>;
  /** Compteur de renforcements par synapse "src→tgt". */
  private readonly renforcements = new Map<string, number>();
  private readonly consolidees = new Set<string>();
  /** Télémétrie du dernier appel. */
  dernierBilan = { potentiations: 0, depressions: 0 };

  constructor(private readonly reseau: ReseauNeuronalGen3, cfg: ConfigSTDP = {}) {
    this.cfg = { ...STDP_DEFAUTS, ...cfg };
  }

  private cle(src: number, tgt: number): string {
    return `${src}→${tgt}`;
  }

  /** Synapse consolidée ? */
  estConsolidee(src: number, tgt: number): boolean {
    return this.consolidees.has(this.cle(src, tgt));
  }

  /**
   * STDP bidirectionnelle sur les spikes du pas `temps` :
   *  · PRÉ-AVANT-POST (source a spiqué juste avant la cible qui spike
   *    maintenant) → POTENTIATION a⁺·exp(−Δt/τ⁺) — cause renforcée ;
   *  · POST-AVANT-PRÉ (cible a spiqué juste avant la source qui spike
   *    maintenant) → DÉPRESSION a⁻·exp(−Δt/τ⁻) — corrélation acausale.
   * Les synapses consolidées (≥ seuilConsolidation potentialisations)
   * voient leur plasticité réduite d'un facteur labile.
   */
  appliquer(temps: number, spikes: readonly number[]): void {
    const sortants = this.reseau.obtenirIndexSortants();
    this.dernierBilan = { potentiations: 0, depressions: 0 };
    const spiques = new Set(spikes);
    // Direction 1 — cibles qui spiquent MAINTENANT : pré-avant-post → +.
    for (const s of this.reseau.synapses) {
      if (!spiques.has(s.targetId)) continue;
      const source = this.reseau.neurones.get(s.sourceId);
      if (!source) continue;
      const dt = temps - source.lastSpikeTime;
      if (dt > 0 && dt <= this.cfg.tauPlus) {
        const cle = this.cle(s.sourceId, s.targetId);
        const nb = (this.renforcements.get(cle) ?? 0) + 1;
        this.renforcements.set(cle, nb);
        const labilite = nb >= this.cfg.seuilConsolidation ? this.cfg.facteurLabile : 1;
        if (nb === this.cfg.seuilConsolidation) this.consolidees.add(cle);
        s.weight = Math.min(this.cfg.poidsMax, s.weight + this.cfg.aPlus * Math.exp(-dt / this.cfg.tauPlus) * labilite);
        this.dernierBilan.potentiations += 1;
      }
    }
    // Direction 2 — sources qui spiquent MAINTENANT : post-avant-pré → −.
    for (const src of spikes) {
      const liste = sortants.get(src);
      if (!liste) continue;
      for (const s of liste) {
        const cible = this.reseau.neurones.get(s.targetId);
        if (!cible) continue;
        const dt = temps - cible.lastSpikeTime;
        if (dt > 0 && dt <= this.cfg.tauMoins) {
          const labilite = this.consolidees.has(this.cle(s.sourceId, s.targetId)) ? this.cfg.facteurLabile : 1;
          s.weight = Math.max(this.cfg.poidsMin, s.weight - this.cfg.aMoins * Math.exp(-dt / this.cfg.tauMoins) * labilite);
          this.dernierBilan.depressions += 1;
        }
      }
    }
  }

  /** Nombre de synapses consolidées (télémétrie). */
  get nombreConsolidees(): number {
    return this.consolidees.size;
  }
}

/** Vote majoritaire entre réplicas (retourne le gagnant ou null si égalité). */
function voteMajoritaire(comptages: Map<string, number>): string | null {
  let meilleur: string | null = null;
  let max = 0;
  for (const [k, v] of comptages) if (v > max) { max = v; meilleur = k; }
  let egalite = 0;
  for (const v of comptages.values()) if (v === max) egalite += 1;
  return egalite > 1 ? null : meilleur;
}

/**
 * ENSEMBLE TEMPOREL (inspiration RTE) : rejoue `inference` k fois en
 * injectant un bruit gaussien σ sur les entrées, vote majoritaire sur le
 * pool gagnant. `inference(entreeBruitee) → clé du pool gagnant`.
 */
export function ensembleTemporel<_T>(
  entree: readonly number[],
  inference: (entreeBruitee: number[]) => string,
  opts: { replicas?: number; sigma?: number; graine?: number } = {},
): { gagnant: string | null; votes: Map<string, number>; replicas: number } {
  const replicas = opts.replicas ?? 5;
  const sigma = opts.sigma ?? 0.15;
  const rng = createRng(opts.graine ?? 42);
  const votes = new Map<string, number>();
  for (let r = 0; r < replicas; r++) {
    const bruite = entree.map((v) => v + sigma * (rng() * 2 - 1));
    const gagnant = inference(bruite);
    votes.set(gagnant, (votes.get(gagnant) ?? 0) + 1);
  }
  return { gagnant: voteMajoritaire(votes), votes, replicas };
}

/** Bruit gaussien (Box-Muller) déterministe — utilitaire des bancs robustesse. */
export function bruitGaussien(graine: number, sigma: number): number {
  const rng = createRng(graine);
  const u1 = Math.max(rng(), 1e-9);
  const u2 = rng();
  return sigma * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
