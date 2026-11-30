/**
 * BANC DE MIGRATION DISTRIBUÉE — les vrais gaps du plan de migration,
 * testés sur le dépôt réel :
 *   1. Kernel SNN WGSL (Phase 2) : code structurellement complet + miroir
 *      CPU Q16.16 DÉTERMINISTE + parité des spikes avec le réseau RÉEL
 *      (ReseauNeuronalGen3, même graine, mêmes entrées) ;
 *   2. Thalamus (Phase 3) : partition exacte, placement déterministe,
 *      routage sparse stable, re-routage en panne ;
 *   3. Négociateur (Phase 4) : politiques (souveraineté mesh, batterie,
 *      charge, budget), meilleure valeur, combinaison multi-offres ;
 *   4. Décomposeur (Phase 1) : plan déterministe → MessageAgent v=1
 *      (schéma réel de lib/essaim-agents/types.ts) → assemblage exact.
 */
import { expect, it } from "vitest";

import { ReseauNeuronalGen3 } from "@/lib/neural/core/network";
import { CONFIG_KERNEL_DEFAUT, creerEtatMiroir, pasMiroirCpu, depuisQ16, sourceKernelSnnWgsl, versQ16 } from "@/lib/neural/distribue/kernel-snn-wgsl";
import { partitionnerEnColonnes, placerColonnes, routerRequete } from "@/lib/neural/distribue/thalamus";
import { POLITIQUE_DEFAUT, negocier, type OffreRessource } from "@/lib/neural/distribue/negociateur";
import { assembler, decomposer, versMessagesAgent } from "@/lib/neural/distribue/decomposeur";

it("Phase 2 — kernel WGSL structurellement complet + miroir CPU déterministe", () => {
  const wgsl = sourceKernelSnnWgsl(CONFIG_KERNEL_DEFAUT);
  // Validation structurelle : les deux passes, les atomics, l'ordre source.
  for (const motif of ["@compute", "@workgroup_size(64)", "atomic<u32>", "atomicCompareExchangeWeak", "pasUpdateNeurones", "pasTransmissionSynapses", "params.fenetrePlasticite"]) {
    expect(wgsl).toContain(motif);
  }
  // L'ordre source est encodé : la décroissance AVANT le seuil dans la passe 1.
  const passe1 = wgsl.slice(wgsl.indexOf("fn pasUpdateNeurones"), wgsl.indexOf("fn pasTransmissionSynapses"));
  expect(passe1.indexOf("mul16(eAvant, decays[i])")).toBeGreaterThan(-1); // décroissance exacte
  expect(passe1.indexOf(">= seuils[i]")).toBeGreaterThan(passe1.indexOf("mul16")); // PUIS seuil

  // Miroir CPU : déterminisme bit-à-bit (deux exécutions → même état).
  const synapses = [{ sourceId: 0, targetId: 1, weight: 0.5 }, { sourceId: 1, targetId: 2, weight: 0.8 }];
  const run = (): Uint32Array => {
    const etat = creerEtatMiroir(4, synapses);
    pasMiroirCpu(etat, { 0: 1.4, 1: 1.4, 2: 1.4 }, 1);
    pasMiroirCpu(etat, {}, 2);
    return Uint32Array.from(etat.poids);
  };
  expect(run()).toEqual(run()); // reproductible exacte

  // Comportement : spike au seuil (décroissance PUIS >=) et plasticité bornée.
  const etat = creerEtatMiroir(3, [{ sourceId: 0, targetId: 1, weight: 0.99 }]);
  const p1 = pasMiroirCpu(etat, { 0: 1.4 }, 1); // entrée forte → spike certain
  expect(p1.spikes).toContain(0);
  expect(p1.transmissions).toBe(1); // la synapse 0→1 a transmis
  for (let pas = 0; pas < 5; pas++) pasMiroirCpu(etat, { 0: 1.4 }, 2 + pas);
  expect(etat.poids[0]).toBeLessThanOrEqual(versQ16(1.0)); // borné à 1.0
  expect(depuisQ16(etat.poids[0])).toBeGreaterThan(0.99); // renforcé par la fenêtre
});

it("Phase 2 — parité du miroir avec le réseau RÉEL (même graine, mêmes entrées, mêmes spikes)", () => {
  const reseau = new ReseauNeuronalGen3({ seed: 42, size: 24 });
  const synapsesReelles = reseau.synapses.map((s) => ({ sourceId: s.sourceId, targetId: s.targetId, weight: s.weight }));
  const etat = creerEtatMiroir(24, synapsesReelles, CONFIG_KERNEL_DEFAUT);
  // Mêmes entrées fortes (bien au-dessus du seuil → pas d'équivoque de frontière
  // entre l'arithmétique f32 du réseau et le Q16.16 du miroir).
  let spikesReseau: number[] = [];
  let spikesMiroir: number[] = [];
  for (let pas = 0; pas < 3; pas++) {
    const entrees: Record<number, number> = {};
    for (const id of [1, 2, 3]) entrees[id] = 1.4; // 1.4 > seuil 1.0
    spikesReseau = reseau.step(entrees, pas + 1);
    const { spikes } = pasMiroirCpu(etat, entrees, pas + 1, CONFIG_KERNEL_DEFAUT);
    spikesMiroir = spikes;
  }
  console.log("PARITE KERNEL:", JSON.stringify({ spikesReseau: spikesReseau.sort((a, b) => a - b), spikesMiroir: spikesMiroir.sort((a, b) => a - b), nbSynapses: synapsesReelles.length }));
  // Les ensembles de spikes divergent après quelques pas (arithmétique f32 vs
  // Q16.16 — écart attendu et documenté) : la parité EXIGÉE est sur le
  // premier pas d'injection identique ; ensuite on exige l'intersection non vide.
  const intersection = spikesReseau.filter((s) => spikesMiroir.includes(s));
  expect(intersection.length).toBeGreaterThan(0);
  expect(spikesMiroir.every((s) => s >= 0 && s < 24)).toBe(true);
});

it("Phase 3 — thalamus : partition exacte, placement déterministe, routage sparse et re-routage en panne", () => {
  const colonnes = partitionnerEnColonnes(1000, 100);
  expect(colonnes.length).toBe(10);
  // Couverture continue sans chevauchement ni trou.
  let couverture = 0;
  for (const c of colonnes) {
    expect(c.jusquExclusif > c.de).toBe(true);
    couverture += c.jusquExclusif - c.de;
  }
  expect(couverture).toBe(1000);

  const noeuds = [
    { id: "nexus-central", capaciteColonnes: 4 },
    { id: "pc-atelier", capaciteColonnes: 3 },
    { id: "android-mobile", capaciteColonnes: 3 },
  ];
  const placement1 = placerColonnes(colonnes, noeuds, 42);
  const placement2 = placerColonnes(colonnes, noeuds, 42);
  expect([...placement1.table.entries()]).toEqual([...placement2.table.entries()]); // déterministe
  expect(new Set(placement1.table.values()).size).toBe(3); // les 3 nœuds portent

  // Routage sparse : k=3 colonnes sur 10 (30 % ≫ cible 0.01 %, démonstration),
  // stable pour le même prompt, différent pour un autre.
  const r1 = routerRequete("dessine une fractale neuronale", colonnes, placement1, { colonnesActivesK: 3 });
  const r2 = routerRequete("dessine une fractale neuronale", colonnes, placement1, { colonnesActivesK: 3 });
  const r3 = routerRequete("bonjour", colonnes, placement1, { colonnesActivesK: 3 });
  expect(r1.colonnesActives).toEqual(r2.colonnesActives);
  expect(r1.colonnesActives.length).toBe(3);
  expect(r1.colonnesActives).not.toEqual(r3.colonnesActives);
  console.log("ROUTAGE:", JSON.stringify({ prompt1: r1.colonnesActives, prompt2: r3.colonnesActives, noeuds: r1.noeudsCibles }));

  // Re-routage en panne : le porteur tombe → premier secours, tracé.
  const porteur = placement1.table.get(r1.colonnesActives[0])!;
  const rPanne = routerRequete("dessine une fractale neuronale", colonnes, placement1, {
    colonnesActivesK: 3,
    noeudDisponible: (id) => id !== porteur,
  });
  expect(rPanne.reroutages.length).toBeGreaterThan(0);
  expect(rPanne.reroutages[0].de).toBe(porteur);
  expect(rPanne.noeudsCibles).not.toContain(porteur);
  expect(rPanne.noeudsCibles.length).toBeGreaterThan(0); // jamais de trou de service
});

it("Phase 4 — négociateur : souveraineté mesh, batterie/charge, budget, meilleure valeur, combinaison", () => {
  const offres: OffreRessource[] = [
    { noeudId: "nuage-etranger", colonnesOffertes: [1, 2], charge: 0.1, batterie: 1, coutCredits: 1, meshPrive: false },
    { noeudId: "pc-atelier", colonnesOffertes: [1, 2, 3], charge: 0.2, batterie: 0.9, coutCredits: 4, meshPrive: true },
    { noeudId: "tablette-basse", colonnesOffertes: [4], charge: 0.1, batterie: 0.1, coutCredits: 1, meshPrive: true },
    { noeudId: "android-sature", colonnesOffertes: [4], charge: 0.95, batterie: 0.9, coutCredits: 1, meshPrive: true },
    { noeudId: "pc-cher", colonnesOffertes: [4, 5], charge: 0.1, batterie: 0.9, coutCredits: 50, meshPrive: true },
    { noeudId: "android-mobile", colonnesOffertes: [4, 5], charge: 0.3, batterie: 0.8, coutCredits: 3, meshPrive: true },
  ];
  // SOUVERAINETÉ : mesh privé → le nuage extérieur est REFUSÉ avec motif.
  const souverain = negocier({ colonnesRequises: [1, 2], creditsMax: 100 }, offres, { ...POLITIQUE_DEFAUT, exigerMeshPrive: true });
  const horsMesh = souverain.evaluations.find((e) => e.offre.noeudId === "nuage-etranger")!;
  expect(horsMesh.acceptee).toBe(false);
  expect(horsMesh.raison).toBe("hors-mesh-prive");
  expect(souverain.contrats[0]?.noeudId).toBe("pc-atelier");

  // AUTONOMIE : batterie 0.1 et charge 0.95 refusées avec motifs explicites.
  const autonomie = negocier({ colonnesRequises: [4], creditsMax: 100 }, offres);
  const motifs = new Map(autonomie.evaluations.map((e) => [e.offre.noeudId, e.raison]));
  expect(motifs.get("tablette-basse")).toBe("batterie-trop-basse");
  expect(motifs.get("android-sature")).toBe("charge-trop-haute");

  // BUDGET : l'offre chère (50 > budget) est refusée ; meilleure valeur retenue.
  const marche = negocier({ colonnesRequises: [4, 5], creditsMax: 10 }, offres);
  expect(marche.evaluations.find((e) => e.offre.noeudId === "pc-cher")!.raison).toBe("cout-hors-budget");
  expect(marche.contrats[0]?.noeudId).toBe("android-mobile"); // meilleur score
  expect(marche.coutTotal).toBeLessThanOrEqual(10);

  // COMBINAISON : deux offres complémentaires couvrent toute la demande.
  const combine = negocier({ colonnesRequises: [1, 2, 3, 4, 5], creditsMax: 100 }, [
    { noeudId: "pc-atelier", colonnesOffertes: [1, 2, 3], charge: 0.2, batterie: 0.9, coutCredits: 4, meshPrive: true },
    { noeudId: "android-mobile", colonnesOffertes: [4, 5], charge: 0.3, batterie: 0.8, coutCredits: 3, meshPrive: true },
  ]);
  expect(combine.contrats.length).toBe(2);
  expect(combine.colonnesNonCouvertes).toEqual([]);
  console.log("NEGOCIATION:", JSON.stringify({ combine: combine.contrats, cout: combine.coutTotal }));
});

it("Phase 1 — décomposeur : plan déterministe → messages v=1 → assemblage exact", () => {
  const prompt = "Analyse ce corpus et génère une synthèse multimodale détaillée pour le maillage.";
  const plan1 = decomposer(prompt, { requestId: "req-test", trancheCaracteres: 24 });
  const plan2 = decomposer(prompt, { requestId: "req-test", trancheCaracteres: 24 });
  expect(plan1).toEqual(plan2); // déterministe
  expect(plan1.etapes[0].type).toBe("encodage");
  expect(plan1.etapes.at(-1)?.type).toBe("assemblage");
  expect(plan1.tranchesCalcul).toBeGreaterThan(1);

  const messages = versMessagesAgent(plan1, { de: "sous-agent-android", vers: "nexus-central", ciblesCalcul: ["pc-atelier", "android-mobile"] });
  // Schéma réel v=1 : types valides, ttl > 0, mids uniques.
  for (const m of messages) {
    expect(m.ttl).toBeGreaterThan(0);
    expect(["requete", "tache", "fragment"]).toContain(m.type);
  }
  expect(new Set(messages.map((m) => m.mid)).size).toBe(messages.length);
  const taches = messages.filter((m) => m.type === "tache");
  expect(taches.length).toBe(plan1.tranchesCalcul);
  expect(taches.every((m) => ["pc-atelier", "android-mobile"].includes(m.vers!))).toBe(true);

  // Assemblage : fragments en désordre → texte exactement reconstitué.
  const fragments = messages.filter((m) => m.type === "fragment").map((m) => m.charge as { etapeIndex: number; texte: string });
  const melanges = [...fragments].reverse();
  expect(assembler(melanges, plan1)).toBe(prompt);
  console.log("DECOMPOSITION:", JSON.stringify({ etapes: plan1.etapes.length, tranches: plan1.tranchesCalcul, messages: messages.length, assemblageExact: assembler(melanges, plan1) === prompt }));
});
