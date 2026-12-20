import { describe, it, expect } from "vitest";
import { CompartimentSciencesGen3 } from "./compartiment-sciences";
import { OrchestrateurRaisonnementGen3 } from "@/lib/neural/compartiments/orchestrateur-raisonnement";
import { creerCompartimentsGen3 } from "@/lib/neural/compartiments/compartiments";

/** SESSION 20 — BRANCHEMENT CHAT : le compartiment sciences (monde → solveur
 *  → règles d'étude) est le REPLI AUTOMATIQUE de l'orchestrateur pour chaque
 *  question utilisateur. Le banc prouve : dérivation servie par défaut dans
 *  le pipeline réel, règles apprises de l'utilisateur utilisables dans le
 *  chat, aucune régression (conversation → savoir historique inchangé). */

describe("CompartimentSciencesGen3 — le repli automatique", () => {
  const sciences = new CompartimentSciencesGen3();

  it("dérive une question scientifique (jamais « je ne sais pas »)", () => {
    const r = sciences.repondre("Un chariot de 12 kg roule à 4 m/s : quelle est son énergie cinétique ?");
    expect(r).not.toBeNull();
    expect(r!.derive).toBe(true);
    expect(r!.score).toBe(0.85);
    expect(r!.texte).toMatch(/96/);
    expect(/je ne sais pas|je ne connais pas/i.test(r!.texte)).toBe(false);
    expect(r!.derivation.length).toBeGreaterThanOrEqual(3);
  });

  it("sert un encadrement ÉTIQUETÉ estimation quand aucune loi ne couvre la question", () => {
    // NB : « chaleur » est couverte par le monde virtuel existant (équation de
    // la chaleur 2D) — question choisie hors de tout interprète et toute règle.
    const r = sciences.repondre("Combien de masse perdra un coureur de 70 kg après avoir parcouru 10 km ?");
    expect(r).not.toBeNull();
    expect(r!.derive).toBe(false);
    expect(r!.score).toBe(0.25);
    expect(r!.texte).toMatch(/ESTIMATION/);
  });

  it("s'efface sur la conversation pure (le savoir historique répond, comme avant)", () => {
    expect(sciences.repondre("Bonjour, qui es-tu ?")).toBeNull();
    expect(sciences.repondre("")).toBeNull();
  });
});

describe("règles d'étude apprises DANS le chat — utilisables immédiatement", () => {
  const sciences = new CompartimentSciencesGen3();

  it("apprend la règle de l'utilisateur (si vérifiée) puis l'applique à une question suivante", () => {
    const ok = sciences.apprendreRegle({
      id: "chat-conso", nom: "Consommation aux 100 km", domaine: "personnalisee",
      entrees: ["litres", "km"], sortie: "conso", unite: "L/100km",
      formule: "litres / km * 100", verifications: [{ entree: { litres: 6, km: 100 }, attendu: 6 }],
    });
    expect(ok.acceptee).toBe(true);

    const r = sciences.repondre("Consommation d'une voiture : 8 litres sur 200 km ?");
    expect(r).not.toBeNull();
    expect(r!.derive).toBe(true);
    expect(r!.texte).toMatch(/VOTRE règle d'étude/);
    expect(r!.texte).toMatch(/4/); // 8 / 200 × 100 = 4 L/100km — dérivé, pas recopié
  });

  it("refuse une règle fausse — jamais apprise, jamais appliquée", () => {
    const faux = sciences.apprendreRegle({
      id: "chat-fausse", nom: "Loi inventée au chat", domaine: "personnalisee",
      entrees: ["x"], sortie: "y", unite: "u",
      formule: "x * 3", verifications: [{ entree: { x: 2 }, attendu: 5 }],
    });
    expect(faux.acceptee).toBe(false);
    expect(sciences.regleParId("chat-fausse")).toBeNull();
  });
});

describe("ORCHESTRATEUR — le repli est dans le pipeline réel du chat", () => {
  const sciences = new CompartimentSciencesGen3();

  it("une question scientifique est servie par le compartiment sciences (source + trace)", () => {
    const orchestrateur = new OrchestrateurRaisonnementGen3({ sciences });
    const r = orchestrateur.resoudre("Un chariot de 12 kg roule à 4 m/s : son énergie cinétique ?");
    expect(r).not.toBeNull();
    expect(r!.source).toBe("compartiment_sciences");
    expect(r!.texte).toMatch(/96/);
    expect(r!.trace.elu).toBe("sciences");
    expect(r!.trace.intention).toBe("derivation");
    expect(r!.trace.raison).toMatch(/repli automatique sciences/);
  });

  it("sans substance scientifique : délégation au savoir historique — zéro régression", () => {
    const orchestrateur = new OrchestrateurRaisonnementGen3({ sciences });
    expect(orchestrateur.resoudre("Raconte-moi une histoire courte.")).toBeNull();
    expect(orchestrateur.resoudre("   ")).toBeNull();
  });

  it("une question EXÉCUTION n'est jamais détournée vers sciences", () => {
    const orchestrateur = new OrchestrateurRaisonnementGen3({ sciences });
    expect(orchestrateur.resoudre("aide")).toBeNull(); // terminal absent : candidat terminal seulement
    expect(orchestrateur.dernierRaisonnement()?.candidats.some((c) => c.compartiment === "sciences")).toBe(false);
  });
});

describe("FABRIQUE RÉELLE — gen3 branché au démarrage", () => {
  it("creerCompartimentsGen3 expose sciences et l'orchestrateur dérive par défaut", () => {
    const c = creerCompartimentsGen3();
    expect(c.sciences).toBeInstanceOf(CompartimentSciencesGen3);
    const r = c.orchestrateur.resoudre("Rendement d'une machine de Carnot avec Th 600 et Tf 300 ?");
    expect(r).not.toBeNull();
    expect(r!.source).toBe("compartiment_sciences");
    expect(r!.texte).toMatch(/50/); // (1 − 300/600) × 100 = 50 % — calcul réel
  });
});
