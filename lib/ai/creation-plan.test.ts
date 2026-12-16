import { describe, expect, it } from "vitest";

/**
 * PLANIFICATEUR DE CRÉATION (lib/ai/creation-plan.ts).
 *
 * Le plan est CALCULÉ (zéro variance LLM) : phases adaptées au type de
 * produit, fonctionnalités déroulées en étapes concrètes avec livrables,
 * durées estimées croissantes avec le nombre de fonctionnalités, points de
 * vigilance ciblés (paiement, stores, permissions, données personnelles),
 * rendus markdown complets (plan ET détail par écran).
 */

import { analyserIntentionCreation } from "./creation-intent";
import { detailsEnMarkdown, planEnMarkdown, planifierCreation } from "./creation-plan";

describe("planifierCreation — structure", () => {
  it("produit 6 phases pour un site vitrine précis", () => {
    const analyse = analyserIntentionCreation("Crée un site vitrine pour mon restaurant")!;
    const plan = planifierCreation(analyse);
    expect(plan.phases).toHaveLength(6);
    expect(plan.phases[0].nom).toContain("Cadrage");
    expect(plan.phases[5].nom).toContain("Mise en ligne");
    expect(plan.phases.every((p) => p.etapes.length > 0)).toBe(true);
    expect(plan.phases.every((p) => p.duree.length > 0)).toBe(true);
    expect(plan.prochaineAction).toContain("Gen3");
  });

  it("choisit React Native pour une app mobile sans techno citée", () => {
    const analyse = analyserIntentionCreation("Je veux une application mobile de suivi fitness")!;
    const plan = planifierCreation(analyse);
    expect(plan.technologie.choix).toContain("React Native");
    expect(plan.technologie.raison.length).toBeGreaterThan(10);
  });

  it("respecte la techno explicitement demandée", () => {
    const analyse = analyserIntentionCreation("Crée une application web de gestion de tâches en Vue")!;
    const plan = planifierCreation(analyse);
    expect(plan.technologie.choix).toContain("Vue");
    expect(plan.technologie.raison).toContain("explicitement");
  });

  it("ajoute les étapes des fonctionnalités demandées", () => {
    const analyse = analyserIntentionCreation(
      "Développe une boutique en ligne avec paiement par carte, comptes utilisateurs et blog",
    )!;
    const plan = planifierCreation(analyse);
    const actions = plan.phases.flatMap((p) => p.etapes.map((e) => e.action));
    expect(actions.some((a) => a.includes("paiement"))).toBe(true);
    expect(actions.some((a) => a.includes("authentification"))).toBe(true);
    expect(actions.some((a) => a.includes("publication d'articles"))).toBe(true);
  });

  it("estime une durée de développement plus longue quand il y a beaucoup de fonctionnalités", () => {
    const simple = planifierCreation(analyserIntentionCreation("Crée un site vitrine simple")!);
    const riche = planifierCreation(
      analyserIntentionCreation(
        "Crée une application web avec comptes utilisateurs, paiement, chat, blog, newsletter et statistiques",
      )!,
    );
    const dureeDev = (plan: ReturnType<typeof planifierCreation>) =>
      plan.phases.find((p) => p.nom.includes("Développement"))!.duree;
    expect(dureeDev(riche)).toContain("5 semaines");
    expect(dureeDev(simple)).toContain("3 à 7 jours");
  });

  it("avertit sur les paiements pour l'e-commerce et les stores pour le mobile", () => {
    const planEcom = planifierCreation(analyserIntentionCreation("Crée une boutique en ligne avec paiement")!);
    expect(planEcom.vigilances.some((v) => v.includes("Paiements"))).toBe(true);
    const planMobile = planifierCreation(analyserIntentionCreation("Je veux une application mobile Android")!);
    expect(planMobile.vigilances.some((v) => v.includes("stores"))).toBe(true);
  });
});

describe("rendus markdown", () => {
  it("planEnMarkdown : titre, reformulation, phases numérotées, récapitulatif", () => {
    const analyse = analyserIntentionCreation("Crée un site vitrine pour mon restaurant avec réservation")!;
    const markdown = planEnMarkdown(planifierCreation(analyse), analyse);
    expect(markdown).toContain("## Plan de création");
    expect(markdown).toContain("Compris de votre demande");
    expect(markdown).toContain("### Phase 1");
    expect(markdown).toContain("livrable :");
    expect(markdown).toContain("Récapitulatif");
    expect(markdown).not.toContain("undefined");
    expect(markdown).not.toContain("NaN");
  });

  it("detailsEnMarkdown : décomposition par écran selon le type", () => {
    const analyse = analyserIntentionCreation("Crée une boutique en ligne avec paiement et comptes utilisateurs")!;
    const details = detailsEnMarkdown(planifierCreation(analyse), analyse);
    expect(details).toContain("Fiche produit");
    expect(details).toContain("Connexion / inscription");
    expect(details).toContain("Priorité de construction");
  });

  it("les deux rendus restent complets même pour une demande vague (type inconnu)", () => {
    const analyse = analyserIntentionCreation("Je veux un site pour mon activité")!;
    const plan = planifierCreation(analyse);
    expect(plan.typeProduit).toBe("autre-web");
    const markdown = planEnMarkdown(plan, analyse);
    expect(markdown).toContain("Phase 3 — Développement");
    const details = detailsEnMarkdown(plan, analyse);
    expect(details).toContain("Écran principal");
  });
});
