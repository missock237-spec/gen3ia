import { describe, expect, it } from "vitest";

/**
 * INTENTION DE CRÉATION D'APP/SITE (lib/ai/creation-intent.ts).
 *
 * Détections FR/EN (accents compris — frontières unicode), exclusions
 * (documents/images/emails, questions méta), extraction PRÉCISE (type de
 * produit, plateforme, domaine, fonctionnalités, technologies, thème),
 * reformulation fidèle, questions de clarification ciblées, demandes
 * explicites de plan et suivi contextuel des réponses aux questions.
 */

import {
  analyserIntentionCreation,
  estDemandePlanExplicite,
  estQuestionClarificationCreation,
  informationsManquantes,
  questionsDeClarification,
  resoudreCreationDepuisContexte,
} from "./creation-intent";

/* ------------------------------------------------------------------ */
/* Détection directe FR                                                */
/* ------------------------------------------------------------------ */

describe("analyserIntentionCreation — détection directe", () => {
  it("détecte un site vitrine (verbe fort)", () => {
    const analyse = analyserIntentionCreation("Crée un site vitrine pour mon restaurant à Lyon");
    expect(analyse).not.toBeNull();
    expect(analyse?.estCreation).toBe(true);
    expect(analyse?.confiance).toBe("high");
    expect(analyse?.typeProduit).toBe("site-vitrine");
    expect(analyse?.domaine).toBe("restaurant");
  });

  it("détecte une application mobile Android avec plateforme précise", () => {
    const analyse = analyserIntentionCreation("Je veux une application mobile Android de suivi fitness");
    expect(analyse).not.toBeNull();
    expect(analyse?.typeProduit).toBe("app-mobile");
    expect(analyse?.plateforme).toBe("android");
    expect(analyse?.confiance).toBe("medium"); // « je veux » = verbe faible
    expect(analyse?.domaine).toBe("sport");
  });

  it("détecte une boutique en ligne avec paiement", () => {
    const analyse = analyserIntentionCreation(
      "Développe une boutique en ligne pour vendre mes bijoux avec paiement par carte et panier",
    );
    expect(analyse?.typeProduit).toBe("e-commerce");
    expect(analyse?.fonctionnalites).toContain("paiement en ligne");
    expect(analyse?.fonctionnalites).toContain("panier / catalogue");
  });

  it("détecte un tableau de bord avec statistiques", () => {
    const analyse = analyserIntentionCreation("Construis un tableau de bord avec statistiques des ventes");
    expect(analyse?.typeProduit).toBe("dashboard");
    expect(analyse?.fonctionnalites).toContain("statistiques / analytics");
  });

  it("détecte une landing page en anglais", () => {
    const analyse = analyserIntentionCreation("Build me a landing page for my SaaS with a newsletter form");
    expect(analyse).not.toBeNull();
    expect(analyse?.typeProduit).toBe("landing-page");
    expect(analyse?.fonctionnalites).toContain("newsletter / contact");
  });

  it("détecte un jeu web", () => {
    const analyse = analyserIntentionCreation("Crée un jeu web de mémoire avec des cartes");
    expect(analyse?.typeProduit).toBe("jeu");
  });

  it("extrait les technologies citées et le thème", () => {
    const analyse = analyserIntentionCreation(
      "Crée une application web de gestion de tâches en React avec un mode sombre et une sauvegarde des données",
    );
    expect(analyse?.technos).toContain("React");
    expect(analyse?.theme).toBe("dark");
    expect(analyse?.fonctionnalites).toContain("sauvegarde des données");
  });

  it("détecte un portfolio avec galerie", () => {
    const analyse = analyserIntentionCreation("J'aimerais un portfolio avec une galerie photos");
    expect(analyse?.typeProduit).toBe("portfolio");
    expect(analyse?.fonctionnalites).toContain("galerie photos / vidéos");
    expect(analyse?.confiance).toBe("medium");
  });

  it("gère les verbes accentués (« créé » à la forme forte reste compris)", () => {
    const analyse = analyserIntentionCreation("Fais-moi une application web de réservation de rendez-vous");
    expect(analyse?.fonctionnalites).toContain("réservation / rendez-vous");
    expect(analyse?.confiance).toBe("high");
  });
});

/* ------------------------------------------------------------------ */
/* Exclusions — GEN3 ne se précipite PAS sur les faux amis             */
/* ------------------------------------------------------------------ */

describe("analyserIntentionCreation — exclusions", () => {
  it("n'applique pas l'intention création à un document PDF", () => {
    expect(analyserIntentionCreation("Crée un PDF avec la liste des clients")).toBeNull();
  });

  it("n'applique pas l'intention création à un graphique", () => {
    expect(analyserIntentionCreation("Génère un graphique en barres des ventes")).toBeNull();
  });

  it("n'applique pas l'intention création à une question méta", () => {
    expect(analyserIntentionCreation("C'est quoi un site vitrine ?")).toBeNull();
    expect(analyserIntentionCreation("Comment créer une fonction en JavaScript ?")).toBeNull();
  });

  it("ignore les messages trop courts ou sans objet produit", () => {
    expect(analyserIntentionCreation("salut")).toBeNull();
    expect(analyserIntentionCreation("quel temps fait-il aujourd'hui ?")).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Reformulation fidèle + clarification                                */
/* ------------------------------------------------------------------ */

describe("reformulation et clarification", () => {
  it("reformule avec type, domaine et fonctionnalités", () => {
    const analyse = analyserIntentionCreation(
      "Crée un site vitrine pour mon restaurant avec réservation et menu du jour",
    )!;
    expect(analyse.reformulation).toContain("site vitrine");
    expect(analyse.reformulation).toContain("restaurant");
    expect(analyse.reformulation).toContain("réservation / rendez-vous");
  });

  it("liste les informations manquantes quand la demande est vague", () => {
    const analyse = analyserIntentionCreation("Je veux un site pour mon activité")!;
    const manquantes = informationsManquantes(analyse);
    expect(manquantes.length).toBeGreaterThan(0);
    const questions = questionsDeClarification(analyse);
    expect(questions.length).toBeGreaterThan(0);
    expect(questions[0]).toMatch(/type de produit|fonctionnalité principale/i);
  });

  it("ne pose AUCUNE question quand la demande est déjà précise", () => {
    const analyse = analyserIntentionCreation(
      "Crée un site vitrine pour mon restaurant avec réservation de tables et galerie photos",
    )!;
    expect(informationsManquantes(analyse)).toHaveLength(0);
    expect(questionsDeClarification(analyse)).toHaveLength(0);
  });

  it("extrait un titre court exploitable", () => {
    const analyse = analyserIntentionCreation("Bonjour, peux-tu créer une application web de liste de tâches en React ?");
    expect(analyse?.titre.toLowerCase()).toContain("liste de tâches");
  });
});

/* ------------------------------------------------------------------ */
/* Demande explicite de plan / détail                                  */
/* ------------------------------------------------------------------ */

describe("estDemandePlanExplicite", () => {
  it("détecte les demandes de plan", () => {
    expect(estDemandePlanExplicite("Donne-moi un plan détaillé pour créer un site de vente")).toBe(true);
    expect(estDemandePlanExplicite("Quelles sont les étapes pour créer une application mobile ?")).toBe(true);
    expect(estDemandePlanExplicite("Détaille le plan d'action étape par étape")).toBe(true);
    expect(estDemandePlanExplicite("Give me a step-by-step plan")).toBe(true);
  });

  it("ne détecte PAS un plan dans une demande de création directe", () => {
    expect(estDemandePlanExplicite("Crée un site vitrine pour mon restaurant")).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Suivi contextuel — réponse aux questions de clarification            */
/* ------------------------------------------------------------------ */

describe("resoudreCreationDepuisContexte — suivi contextuel", () => {
  const questionAssistant =
    "🔄 Précision — Quel type de produit voulez-vous exactement : un site vitrine, une application web interactive, une application mobile ou une boutique en ligne ?";

  it("fusionne la demande d'origine avec les précisions du message suivant", () => {
    const historique = [
      { role: "user", content: "Je veux créer un site pour mon activité de fitness" },
      { role: "assistant", content: questionAssistant },
    ];
    const resultat = resoudreCreationDepuisContexte("une application mobile avec comptes utilisateurs", historique);
    expect(resultat?.source).toBe("contexte");
    expect(resultat?.analyse.typeProduit).toBe("app-mobile");
    expect(resultat?.analyse.domaine).toBe("sport");
    expect(resultat?.analyse.fonctionnalites).toContain("comptes utilisateurs / connexion");
    expect(resultat?.analyse.confiance).toBe("high");
  });

  it("retourne la demande directe quand le message est auto-suffisant", () => {
    const resultat = resoudreCreationDepuisContexte("Crée un site vitrine pour mon restaurant", []);
    expect(resultat?.source).toBe("direct");
    expect(resultat?.analyse.typeProduit).toBe("site-vitrine");
  });

  it("ne fusionne PAS hors contexte de clarification", () => {
    const historique = [{ role: "assistant", content: "Voici une analyse du marché immobilier." }];
    expect(resoudreCreationDepuisContexte("une application mobile", historique)).toBeNull();
  });

  it("ignore un refus (« annule »)", () => {
    expect(resoudreCreationDepuisContexte("annule", [{ role: "assistant", content: questionAssistant }])).toBeNull();
  });

  it("reconnaît sa propre question de clarification", () => {
    expect(estQuestionClarificationCreation(questionAssistant)).toBe(true);
    expect(estQuestionClarificationCreation("Quelle est la fonctionnalité principale attendue (ex. : prise de rendez-vous) ?")).toBe(false);
  });
});
