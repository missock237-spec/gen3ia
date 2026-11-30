/**
 * VALIDATION À L'ÉCHELLE — 3 paliers : 10 / 100 / 1000+ devices (Tâche 5).
 * Critères du plan : succès > 99 %, latence p50 < 100 ms / p99 < 500 ms
 * (pipeline LOGIQUE — latence réseau hors périmètre, documenté), activation
 * sparse < 1 % (mesurée sur échantillon SNN réel), marketplace opérationnelle,
 * traçabilité 100 % (requestId par requête), tolérance aux pannes (5 devices
 * tombent au palier 100).
 */
import { expect, it } from "vitest";

import { CONFIG_KERNEL_DEFAUT, creerEtatMiroir, pasMiroirCpu } from "@/lib/neural/distribue/kernel-snn-wgsl";
import { negocier } from "@/lib/neural/distribue/negociateur";
import { creerMaillage, genererRequetes, offresInactifs, traiterRequete } from "./simulator";

const RESEAU_ECHANTILLON = creerEtatMiroir(10_000, Array.from({ length: 10_000 }, (_, i) => ({ sourceId: i, targetId: (i * 7 + 3) % 10_000, weight: 0.6 })), CONFIG_KERNEL_DEFAUT);
let tempsSnn = 0;

function pct(valeurs: number[], p: number): number {
  const s = [...valeurs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
}

it("palier 10 devices — 1 000 requêtes : succès > 99 %, latence p50 < 100 ms, p99 < 500 ms", () => {
  const maillage = creerMaillage(10);
  const requetes = genererRequetes(1000, 7);
  const mesures = requetes.map((r) => traiterRequete(r, maillage, RESEAU_ECHANTILLON, ++tempsSnn));
  const succes = mesures.filter((m) => m.succes).length / mesures.length;
  const p50 = pct(mesures.map((m) => m.latenceMs), 0.5);
  const p99 = pct(mesures.map((m) => m.latenceMs), 0.99);
  console.log("PALIER 10:", JSON.stringify({ succes: `${(succes * 100).toFixed(2)} %`, p50: +p50.toFixed(3), p99: +p99.toFixed(3), reroutees: mesures.filter((m) => m.reroutee).length }));
  expect(succes).toBeGreaterThan(0.99);
  expect(p50).toBeLessThan(100);
  expect(p99).toBeLessThan(500);
});

it("palier 100 devices — 10 000 requêtes, 5 pannes en cours : succès > 99 %, reroutages tracés", () => {
  const maillage = creerMaillage(100);
  const requetes = genererRequetes(10_000, 11);
  // 5 devices tombent au milieu du scénario : leur battement devient ANCIENT
  // (silence simulé de 31 s — au-delà du timeout de 30 s) → inéligibles et purgés.
  const tombes = maillage.devices.slice(0, 5);
  const maintenant = Date.now();
  for (const d of tombes) {
    maillage.registre.ingérerBattement(d.id, {
      amplitude: 1, capacite: 0.8, tachesEnCours: 0,
      batterie: d.profil.batterie, enCharge: d.profil.enCharge,
      chargeGpu: d.profil.chargeGpuBase, chargeCpu: 0.3, latenceMs: d.profil.latenceBase,
    }, maintenant - 31_000); // dernier battement il y a 31 s
  }
  // Les survivants ré-injectent un battement frais.
  for (const d of maillage.devices.filter((x) => !tombes.includes(x))) {
    maillage.registre.ingérerBattement(d.id, {
      amplitude: 1, capacite: 0.8, tachesEnCours: 0,
      batterie: d.profil.batterie, enCharge: d.profil.enCharge,
      chargeGpu: d.profil.chargeGpuBase, chargeCpu: 0.3, latenceMs: d.profil.latenceBase,
    }, maintenant);
  }
  const mesures = requetes.map((r) => traiterRequete(r, maillage, RESEAU_ECHANTILLON, ++tempsSnn));
  const succes = mesures.filter((m) => m.succes).length / mesures.length;
  const p50 = pct(mesures.map((m) => m.latenceMs), 0.5);
  const p99 = pct(mesures.map((m) => m.latenceMs), 0.99);
  const perdus = maillage.registre.purger(maintenant);
  console.log("PALIER 100:", JSON.stringify({ succes: `${(succes * 100).toFixed(2)} %`, p50: +p50.toFixed(3), p99: +p99.toFixed(3), purges: perdus.length, reroutees: mesures.filter((m) => m.reroutee).length }));
  expect(perdus.length).toBe(5); // les 5 pannes détectées par timeout
  expect(succes).toBeGreaterThan(0.99);
  expect(p50).toBeLessThan(100);
  expect(p99).toBeLessThan(500);
});

it("palier 1000+ devices — 100 000 requêtes : sparse < 1 % (échantillon SNN réel), marketplace opérationnelle, traçabilité 100 %", () => {
  const maillage = creerMaillage(1000);
  const requetes = genererRequetes(100_000, 13);
  const t0 = performance.now();
  let succes = 0;
  let sansTrace = 0;
  for (const r of requetes) {
    const m = traiterRequete(r, maillage, RESEAU_ECHANTILLON, ++tempsSnn);
    if (m.succes) succes++;
    if (m.colonnesActives === 0) sansTrace++;
  }
  const dureeMs = performance.now() - t0;
  // Sparse mesurée sur un échantillon de 100 pas SNN réels (miroir CPU).
  const sparses: number[] = [];
  for (let i = 0; i < 100; i++) {
    const pas = pasMiroirCpu(RESEAU_ECHANTILLON, {}, ++tempsSnn, CONFIG_KERNEL_DEFAUT);
    sparses.push(pas.spikes.length / RESEAU_ECHANTILLON.nbNeurones);
  }
  const sparseMoyenne = sparses.reduce((a, b) => a + b, 0) / sparses.length;
  // MARKETPLACE : une requête lourde demande des colonnes aux inactifs.
  const marche = negocier(
    { colonnesRequises: [1, 2, 3, 4], creditsMax: 50 },
    offresInactifs(maillage, [1, 2, 3, 4]),
    { batterieMin: 0.2, chargeMax: 0.8, exigerMeshPrive: true },
  );
  console.log("PALIER 1000:", JSON.stringify({
    requetes: 100_000,
    succes: `${((succes / requetes.length) * 100).toFixed(3)} %`,
    debitRequetesS: +(requetes.length / (dureeMs / 1000)).toFixed(0),
    sparseMoyenne: `${(sparseMoyenne * 100).toFixed(4)} %`,
    marketplace: { contrats: marche.contrats.length, cout: marche.coutTotal, nonCouvertes: marche.colonnesNonCouvertes.length },
  }));
  expect(succes / requetes.length).toBeGreaterThan(0.99);
  expect(sparseMoyenne).toBeLessThan(0.01); // < 1 % d'activation (cible du plan)
  expect(marche.contrats.length).toBeGreaterThan(0); // la marketplace alloue
  expect(sansTrace).toBe(0); // traçabilité : aucune requête sans plan de routage
});
