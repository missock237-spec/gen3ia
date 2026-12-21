import { describe, it, expect } from "vitest";
import { CompartimentSciencesGen3 } from "./compartiment-sciences";
import { OrchestrateurRaisonnementGen3 } from "@/lib/neural/compartiments/orchestrateur-raisonnement";
import { creerCompartimentsGen3 } from "@/lib/neural/compartiments/compartiments";
import { CompartimentMondeGen3 } from "@/lib/neural/compartiments/monde-virtuel";

/** SESSION 21 — CÂBLAGE DE LA DÉRIVATION ET DE L'INTENTION :
 *  1. la dérivation pas à pas remonte du compartiment sciences JUSQU'AU
 *     résultat d'orchestration (donc jusqu'à la télémétrie du chat) ;
 *  2. une intention FORTE (mot exact d'une loi, ≥ 0,9) passe avant le monde :
 *     « force de Hooke » répond F = k·x, pas une oscillation amortie ;
 *  3. la transparence reste intacte : une question des modèles uniques du
 *     monde (équation de la chaleur) est toujours servie PAR LE MONDE. */

describe("dérivation pas à pas — remontée jusqu'au résultat de chat", () => {
  it("l'orchestrateur porte la dérivation du compartiment sciences", () => {
    const sciences = new CompartimentSciencesGen3();
    const orchestrateur = new OrchestrateurRaisonnementGen3({ sciences });
    const r = orchestrateur.resoudre("Un chariot de 12 kg roule à 4 m/s : son énergie cinétique ?");
    expect(r).not.toBeNull();
    expect(r!.derivation).toBeDefined();
    expect(r!.derivation!.length).toBeGreaterThanOrEqual(4);
    expect(r!.derivation![0].etape).toMatch(/1\./);
    expect(r!.derivation!.some((e) => /Calcul d[ée]riv[ée]/i.test(e.etape))).toBe(true);
    expect(r!.derivation!.every((e) => e.detail.length > 10)).toBe(true);
  });

  it("les candidats non-sciences n'emportent pas de dérivation (champ absent)", () => {
    const sciences = new CompartimentSciencesGen3();
    const orchestrateur = new OrchestrateurRaisonnementGen3({ sciences });
    const r = orchestrateur.resoudre("Raconte une histoire courte.");
    expect(r).toBeNull(); // savoir historique : pas de dérivation fabriquée
  });
});

describe("intention forte ≥ 0,9 — la loi visée passe avant les modèles voisins du monde", () => {
  it("« force de Hooke » au chemin réel : F = k·x (100 N), pas une oscillation", () => {
    const c = creerCompartimentsGen3();
    const r = c.orchestrateur.resoudre("Un ressort de raideur 200 N/m est comprimé de 0,5 m : quelle force de Hooke ?");
    expect(r).not.toBeNull();
    expect(r!.source).toBe("compartiment_sciences");
    expect(r!.texte).toMatch(/100/);
    expect(r!.texte).toMatch(/Hooke/);
    expect(r!.derivation).toBeDefined();
  });

  it("carnot abrégé (Th=600, Tf=300) : rendement 50 % dérivé", () => {
    const c = creerCompartimentsGen3();
    const r = c.orchestrateur.resoudre("Carnot Th=600 Tf=300 : rendement max ?");
    expect(r).not.toBeNull();
    expect(r!.texte).toMatch(/50/);
  });
});

describe("transparence préservée — les modèles uniques du monde restent au monde", () => {
  it("équation de la chaleur : le monde sert, sciences s'efface", () => {
    const monde = new CompartimentMondeGen3();
    const sciences = new CompartimentSciencesGen3();
    const orchestrateur = new OrchestrateurRaisonnementGen3({ monde, sciences });
    const r = orchestrateur.resoudre("Simulation de la diffusion de la chaleur dans une plaque de cuivre chauffée à 80 degrés");
    expect(r).not.toBeNull();
    expect(r!.source).toBe("compartiment_monde");
    expect(r!.derivation).toBeUndefined();
  });
});
