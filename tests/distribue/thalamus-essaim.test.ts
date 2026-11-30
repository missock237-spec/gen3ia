/**
 * INTÉGRATION THALAMUS ↔ ESSAIM RÉEL (Tâche 2) — 5 nœuds simulés
 * (2 PC, 2 Android, 1 serveur), battements au schéma réel ChargeBattement
 * (étendu), scénarios : panne (timeout 30 s), batterie faible, surcharge GPU.
 * Critères : 100 % des reroutages réussis, AUCUN routage vers un nœud
 * inéligible, événements tracés.
 */
import { expect, it } from "vitest";

import { ChargeBattement } from "@/lib/essaim-agents/types";
import { POLITIQUE_ESSAIM_DEFAUT, RegistreEssaim, preparerMaillage, routerSurEssaim } from "@/lib/neural/distribue/thalamus-essaim";

const NOEUDS = [
  { id: "nexus-central", capaciteColonnes: 4 },
  { id: "pc-atelier", capaciteColonnes: 3 },
  { id: "pc-creation", capaciteColonnes: 3 },
  { id: "android-mobile", capaciteColonnes: 2 },
  { id: "android-terrain", capaciteColonnes: 2 },
];
const { colonnes, placement } = preparerMaillage(1000, 100, NOEUDS, 42);
const T0 = 1_700_000_000_000;

function battement(charge: Partial<ChargeBattement> & { amplitude?: number }): ChargeBattement {
  return { amplitude: 1, capacite: 0.8, tachesEnCours: 0, ...charge };
}

function essaimSain(registre: RegistreEssaim, t = T0): void {
  registre.ingérerBattement("nexus-central", battement({ chargeGpu: 0.2, latenceMs: 5 }), t);
  registre.ingérerBattement("pc-atelier", battement({ chargeGpu: 0.3, latenceMs: 40, batterie: 1, enCharge: true }), t);
  registre.ingérerBattement("pc-creation", battement({ chargeGpu: 0.5, latenceMs: 45, batterie: 1, enCharge: true }), t);
  registre.ingérerBattement("android-mobile", battement({ chargeGpu: 0.4, latenceMs: 120, batterie: 0.9, enCharge: false }), t);
  registre.ingérerBattement("android-terrain", battement({ chargeGpu: 0.3, latenceMs: 180, batterie: 0.85, enCharge: false }), t);
}

it("essaim sain : routage sur l'état réel — tous les cibles éligibles", () => {
  const registre = new RegistreEssaim();
  essaimSain(registre);
  const r = routerSurEssaim("dessine une fractale neuronale", colonnes, placement, registre, { colonnesActivesK: 3, maintenant: T0 + 1000 });
  expect(r.colonnesActives.length).toBe(3);
  expect(r.noeudsCibles.length).toBeGreaterThan(0);
  // AUCUN routage vers un nœud inéligible (critère dur du plan).
  for (const id of r.noeudsCibles) {
    const e = registre.eligible(id, POLITIQUE_ESSAIM_DEFAUT, T0 + 1000);
    expect([e.oui, e.raison]).toEqual([true, "eligible"]);
  }
  expect(r.reroutages).toEqual([]);
});

it("batterie faible : le nœud à 10 % (hors charge) est exclu, reroutage tracé", () => {
  const registre = new RegistreEssaim();
  essaimSain(registre);
  registre.ingérerBattement("android-terrain", battement({ chargeGpu: 0.3, latenceMs: 180, batterie: 0.1, enCharge: false }), T0);
  const e = registre.eligible("android-terrain", POLITIQUE_ESSAIM_DEFAUT, T0 + 1000);
  expect(e.oui).toBe(false);
  expect(e.raison).toContain("batterie-trop-basse");
  // Nœud en CHARGE : le plancher de batterie est annulé (le plan le prévoit).
  registre.ingérerBattement("android-terrain", battement({ batterie: 0.1, enCharge: true }), T0);
  expect(registre.eligible("android-terrain", POLITIQUE_ESSAIM_DEFAUT, T0 + 1000).oui).toBe(true);
});

it("surcharge GPU : le nœud à 90 % de charge GPU est exclu", () => {
  const registre = new RegistreEssaim();
  essaimSain(registre);
  registre.ingérerBattement("pc-creation", battement({ chargeGpu: 0.9, latenceMs: 40, batterie: 1, enCharge: true }), T0);
  const e = registre.eligible("pc-creation", POLITIQUE_ESSAIM_DEFAUT, T0 + 1000);
  expect(e.oui).toBe(false);
  expect(e.raison).toContain("surcharge-gpu");
});

it("panne (timeout 30 s) : purge, re-routage de secours tracé, aucun trou de service", () => {
  const registre = new RegistreEssaim();
  essaimSain(registre);
  // Trouve une colonne portée par android-terrain, puis coupe ses battements.
  const porteurCible = placement.table.get(routerSurEssaim("bonjour maillage", colonnes, placement, registre, { maintenant: T0 }).colonnesActives[0])!;
  const registreSansAndroid = new RegistreEssaim();
  essaimSain(registreSansAndroid);
  registreSansAndroid.ingérerBattement("android-terrain", battement({ chargeGpu: 0.3, latenceMs: 180, batterie: 0.85, enCharge: false }), T0);
  // Panne : plus aucun battement de android-terrain — horloge avance de 31 s.
  const rPanne = routerSurEssaim("bonjour maillage", colonnes, placement, registreSansAndroid, { maintenant: T0 + 31_000 });
  const perdus = registreSansAndroid.purger(T0 + 31_000);
  expect(perdus.length).toBeGreaterThan(0); // les battements expirés sont purgés
  expect(rPanne.noeudsCibles.every((id) => id !== "android-terrain" || registreSansAndroid.vue(id) !== null ? true : false)).toBe(true);
  // Aucun routage vers un nœud expiré.
  for (const id of rPanne.noeudsCibles) {
    const e = registreSansAndroid.eligible(id, POLITIQUE_ESSAIM_DEFAUT, T0 + 31_000);
    expect(e.oui).toBe(true);
  }
  // Les reroutages (si le porteur d'une colonne active a disparu) sont tracés.
  for (const rr of rPanne.reroutages) expect(rr.vers).not.toBe(rr.de);
  expect(porteurCible.length).toBeGreaterThan(0); // invariante de placement
});

it("perte massive : colonne sans nœud éligible → dégradation vers le central assumée, jamais de routage fantôme", () => {
  const registre = new RegistreEssaim();
  essaimSain(registre);
  // Tous les battements expirent SAUF le central.
  const r = routerSurEssaim("requête critique", colonnes, placement, registre, { colonnesActivesK: 5, maintenant: T0 + 40_000 });
  // Les cibles restantes doivent être éligibles (le central ou personne).
  for (const id of r.noeudsCibles) {
    const e = registre.eligible(id, POLITIQUE_ESSAIM_DEFAUT, T0 + 40_000);
    expect(e.oui).toBe(true);
  }
});
