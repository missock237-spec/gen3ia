/**
 * CONSOLIDATION DU NOYAU SNN — tests du module 1 du plan 2026 :
 *  1. homéostasie : guérison de l'« épilepsie » (saturation) et de l'apathie ;
 *  2. STDP consolidée : prévention de l'oubli catastrophique ;
 *  3. ensemble temporel (RTE) : robustesse au bruit d'entrée par vote.
 */
import { describe, expect, it } from "vitest";

import { Homeostasie, StdpConsolidee, ensembleTemporel } from "@/lib/neural/core/consolidation";
import { ReseauNeuronalGen3 } from "@/lib/neural/core/network";
import { Synapse } from "@/lib/neural/core/synapse";

function pasEntraînement(reseau: ReseauNeuronalGen3, pas: number, entrees: Record<number, number>, hooks: { homeo?: Homeostasie; stdp?: StdpConsolidee }): number[] {
  const spikes = reseau.step(entrees, pas);
  hooks.stdp?.appliquer(pas, spikes);
  hooks.homeo?.enregistrerPas(spikes);
  return spikes;
}

describe("Homéostasie adaptative", () => {
  it("guérit l'épilepsie : un neurone saturé voit son seuil monter et son taux baisser", () => {
    // Boucle résonante forte : 0 ↔ 1 (poids 1.0), injection continue.
    const sans = new ReseauNeuronalGen3({ seed: 5, density: 0 });
    sans.synapses.push(new Synapse(0, 1, 1.0), new Synapse(1, 0, 1.0));
    let spikesSans = 0;
    for (let t = 1; t <= 60; t++) spikesSans += sans.step({ 0: 0.8, 1: 0.8 }, t).length;

    const avec = new ReseauNeuronalGen3({ seed: 5, density: 0 });
    avec.synapses.push(new Synapse(0, 1, 1.0), new Synapse(1, 0, 1.0));
    const homeo = new Homeostasie({ periode: 10, gain: 0.2, tauxMax: 0.5 });
    homeo.suivre([...avec.neurones.values()]);
    let spikesAvec = 0;
    for (let t = 1; t <= 60; t++) spikesAvec += pasEntraînement(avec, t, { 0: 0.8, 1: 0.8 }, { homeo }).length;

    console.log("EPILEPSIE:", JSON.stringify({ spikesSans, spikesAvec, seuils: [...avec.neurones.values()].map((n) => n.threshold), regulations: homeo.regulations }));
    expect(spikesSans).toBeGreaterThan(100); // saturation quasi totale
    expect(homeo.regulations).toBeGreaterThan(3);
    expect(spikesAvec).toBeLessThan(spikesSans - 15); // l'homéostasie réduit le débit
    // Seuls les neurones ACTIFS (0, 1) doivent voir leur seuil MONTER ;
    // les silencieux baissent vers facteurMin (traitement de l'apathie).
    expect(avec.neurones.get(0)?.threshold ?? 0).toBeGreaterThan(1.0);
    expect(avec.neurones.get(1)?.threshold ?? 0).toBeGreaterThan(1.0);
  });

  it("guérit l'apathie : un neurone muet voit son seuil baisser jusqu'à spiker", () => {
    const reseau = new ReseauNeuronalGen3({ seed: 5, density: 0 });
    const n = reseau.neurones.get(3);
    if (n) n.threshold = 5.0; // seuil trop haut pour l'entrée (état stable 3.0)
    const homeo = new Homeostasie({ periode: 10, gain: 0.2, tauxMin: 0.02, facteurMin: 0.1 });
    homeo.suivre([...reseau.neurones.values()]);
    let spikes = 0;
    for (let t = 1; t <= 150; t++) spikes += pasEntraînement(reseau, t, { 3: 0.3 }, { homeo }).length;
    const seuilFinal = reseau.neurones.get(3)?.threshold ?? 0;
    console.log("APATHIE:", JSON.stringify({ spikes, seuilFinal, regulations: homeo.regulations }));
    expect(homeo.regulations).toBeGreaterThan(5);
    expect(seuilFinal).toBeLessThan(5.0);
    expect(spikes).toBeGreaterThan(0);
  });
});

describe("STDP avec fenêtre de consolidation", () => {
  interface BancOubli { poidsA: number; poidsB: number }
  /** Enseigne A (0→1) puis B (2→3) ; pendant B, la séquence 1-avant-0 déprime
   *  0→1 (oubli). Retourne les poids finaux. */
  function oubliCatastrophique(): BancOubli & { poidsApresA: number } {
    const reseau = new ReseauNeuronalGen3({ seed: 5, density: 0 });
    reseau.learningRate = 0; // isoler la STDP de la plasticité hebbienne native
    const sA = new Synapse(0, 1, 0.5);
    const sB = new Synapse(2, 3, 0.5);
    reseau.synapses.push(sA, sB);
    const stdp = new StdpConsolidee(reseau, { seuilConsolidation: 5, aPlus: 0.12, aMoins: 0.1, facteurLabile: 0.2 });
    let t = 0;
    // Phase A : 0 puis 1 (pré-avant-post) × 12 cycles, séparés par 5 pas de
    // silence (aucun croisement inter-cycle) → potentiation pure jusqu'au cap.
    for (let i = 0; i < 12; i++) {
      pasEntraînement(reseau, ++t, { 0: 2.0 }, { stdp });
      pasEntraînement(reseau, ++t, { 1: 2.0 }, { stdp });
      for (let g = 0; g < 5; g++) pasEntraînement(reseau, ++t, {}, { stdp });
    }
    const poidsApresA = sA.weight;
    // Phase B (incrémentale) : 2 puis 3 (potentiation pure de 2→3) ; en
    // parallèle la séquence 1-SUIVI-de-0 (post-avant-pré) déprime 0→1 ;
    // 6 pas de silence empêchent la potentiation croisée de B vers A.
    for (let i = 0; i < 12; i++) {
      pasEntraînement(reseau, ++t, { 1: 2.0, 2: 2.0 }, { stdp });
      pasEntraînement(reseau, ++t, { 0: 2.0, 3: 2.0 }, { stdp });
      for (let g = 0; g < 6; g++) pasEntraînement(reseau, ++t, {}, { stdp });
    }
    return { poidsA: sA.weight, poidsB: sB.weight, poidsApresA };
  }

  it("l'apprentissage incrémental érode le savoir ancien — la consolidation le protège", () => {
    const protege = oubliCatastrophique();
    // Référence sans protection : consolidation désactivée (seuil infini).
    const reseau = new ReseauNeuronalGen3({ seed: 5, density: 0 });
    reseau.learningRate = 0;
    const sA = new Synapse(0, 1, 0.5);
    const sB = new Synapse(2, 3, 0.5);
    reseau.synapses.push(sA, sB);
    const stdp = new StdpConsolidee(reseau, { seuilConsolidation: 1e9, aPlus: 0.12, aMoins: 0.1, facteurLabile: 1.0 });
    let t = 0;
    for (let i = 0; i < 12; i++) {
      pasEntraînement(reseau, ++t, { 0: 2.0 }, { stdp });
      pasEntraînement(reseau, ++t, { 1: 2.0 }, { stdp });
      for (let g = 0; g < 5; g++) pasEntraînement(reseau, ++t, {}, { stdp });
    }
    const poidsApresA = sA.weight;
    for (let i = 0; i < 12; i++) {
      pasEntraînement(reseau, ++t, { 1: 2.0, 2: 2.0 }, { stdp });
      pasEntraînement(reseau, ++t, { 0: 2.0, 3: 2.0 }, { stdp });
      for (let g = 0; g < 6; g++) pasEntraînement(reseau, ++t, {}, { stdp });
    }
    const sansProtection = { poidsA: sA.weight, poidsB: sB.weight, poidsApresA };
    console.log("OUBLI:", JSON.stringify({ protege, sansProtection }));
    // Les deux avaient atteint un haut niveau après la phase A ; l'incrémental érode :
    expect(sansProtection.poidsApresA).toBeGreaterThan(0.9);
    expect(protege.poidsApresA).toBeGreaterThan(0.9);
    expect(sansProtection.poidsA).toBeLessThan(sansProtection.poidsApresA);
    expect(protege.poidsA).toBeLessThan(protege.poidsApresA);
    // MAIS le protégé garde BEAUCOUP plus :
    expect(protege.poidsA).toBeGreaterThan(sansProtection.poidsA + 0.3);
    // Et B est appris dans les deux cas (potentialisation pure → cap) :
    expect(protege.poidsB).toBeGreaterThan(0.9);
    expect(sansProtection.poidsB).toBeGreaterThan(0.9);
  });
});

describe("Ensemble temporel (RTE)", () => {
  it("le vote majoritaire sur répllicas bruitées corrige les défaillances isolées", () => {
    // Deux codes (A, B) ; sous bruit σ, l'inférence mono-coup se trompe
    // parfois — l'ensemble vote et restaure la bonne clé.
    const codes: Record<string, number[]> = { A: [1, 1, 1, 1, 1, 1], B: [-1, -1, -1, -1, -1, -1] };
    const inference = (entree: number[]): string => {
      const da = entree.reduce((s, v) => s + Math.abs(v - 1), 0);
      const db = entree.reduce((s, v) => s + Math.abs(v + 1), 0);
      return da <= db ? "A" : "B";
    };
    const vrai = codes.A;
    let monos = 0;
    let ensembles = 0;
    for (let essai = 0; essai < 40; essai++) {
      const r = ensembleTemporel(vrai, inference, { replicas: 5, sigma: 1.8, graine: essai + 1 });
      // Mono-coup équivalent : une répllica au hasard — approximé par le vote à 1.
      if (r.votes.get("A") !== 5) monos++; // au moins une répllica fausse → mono incertain
      if (r.gagnant === "A") ensembles++;
    }
    console.log("RTE:", JSON.stringify({ ensembles, essaisFluctuants: monos }));
    expect(ensembles).toBe(40); // l'ensemble restaure TOUJOURS la vraie clé
    expect(monos).toBeGreaterThan(0); // le bruit fausse bien des répllicas isolées
  });
});
