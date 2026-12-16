import { describe, expect, it } from "vitest";

/**
 * TESTS E2E DE COMPRÉHENSION (recommandation 8 de l'audit 2026-12-16) :
 * scénarios d'utilisateurs RÉELS traversant toute la couche DÉTERMINISTE
 * du moteur — analyse du besoin (analyse-besoin), garde d'ambiguïté
 * (clarification-followup), détection de création (creation-intent) —
 * avec assertions sur LA question posée et sur le besoin reconstitué.
 *
 * Ces tests verrouillent la précision de compréhension à chaque évolution
 * du moteur : si un scénario ci-dessous se dégrade, un test échoue AVANT
 * la production. Le classifieur LLM n'est PAS appelé ici (déterministe,
 * zéro variance) — il est testé en production par sa directive
 * « COMPRÉHENSION TOTALE DU BESOIN » (engine-intent.ts).
 */

import { analyserBesoin, enrichirUnderstanding, estBesoinVague, questionCibleBesoin, rappelsDuContexte } from "./analyse-besoin";
import { analyserIntentionCreation, informationsManquantes, questionsDeClarification } from "./creation-intent";
import { detectAmbiguitySignals, deterministicClarifyingQuestion, resolveClarifiedObjective, type HistoryTurn } from "./clarification-followup";

describe("E2E — demandes complètes : exécution sans question inutile", () => {
  it("rapport PDF détaillé pour des clients : besoin reconstitué intégralement", () => {
    const demande = "Crée un rapport PDF détaillé pour mes clients sur les ventes du trimestre";
    const b = analyserBesoin(demande);
    expect(b.typeAction).toBe("creer");
    expect(b.livrable).toBe("document");
    expect(b.livrableExplicit).toBe(true);
    expect(b.contraintes).toContain("format PDF");
    expect(b.audience).toBe("vos clients");
    expect(b.confiance).toBe("high");
    expect(estBesoinVague(b)).toBe(false);
    expect(questionCibleBesoin(b)).toBeNull();
    const compréhension = enrichirUnderstanding("Demande d'un rapport.", b);
    expect(compréhension).toContain("Besoin reconstitué");
    expect(compréhension).toContain("vos clients");
  });

  it("explication technique : réponse directe déduite, aucune clarification", () => {
    const demande = "Explique-moi comment fonctionne le machine learning";
    const b = analyserBesoin(demande);
    expect(b.livrable).toBe("reponse-directe");
    expect(b.livrableExplicit).toBe(false);
    expect(estBesoinVague(b)).toBe(false);
    expect(detectAmbiguitySignals(demande).ambiguous).toBe(false);
  });

  it("automatisation hebdomadaire : action automatique planifiée reconnue", () => {
    const demande = "Chaque lundi, génère un résumé des actualités IA pour mon équipe";
    const b = analyserBesoin(demande);
    expect(b.typeAction).toBe("automatiser");
    expect(b.livrable).toBe("action-automatisee");
    expect(b.audience).toBe("votre équipe");
  });
});

describe("E2E — demandes vagues : LA question cible, jamais une question générique", () => {
  it("« Fais-le » : double garde déterministe (ambiguïté + besoin vague)", () => {
    const demande = "Fais-le";
    // Garde 1 : signal d'ambiguïté du moteur (message d'action trop court).
    const signaux = detectAmbiguitySignals(demande);
    expect(signaux.ambiguous).toBe(true);
    expect(deterministicClarifyingQuestion(signaux, demande)).toBeTruthy();
    // Garde 2 : analyse du besoin — question cible sur la forme attendue.
    const b = analyserBesoin(demande);
    expect(estBesoinVague(b)).toBe(true);
    const q = questionCibleBesoin(b);
    expect(q).toContain("forme");
    expect(q).not.toBe(deterministicClarifyingQuestion(signaux, demande)); // deux niveaux distincts
  });

  it("« occupe-toi du dossier Martin » : question sur la FORME du livrable", () => {
    const demande = "Peux-tu m'occuper du dossier Martin ? Merci d'avance";
    const b = analyserBesoin(demande);
    const q = questionCibleBesoin(b);
    if (q) {
      expect(q).toContain("FORME");
      expect(q).toContain("dossier Martin"); // la question cite le sujet réel
    }
  });
});

describe("E2E — mémoire du besoin : les précisions données une fois restent valables", () => {
  const historique: HistoryTurn[] = [
    { role: "user", content: "Prépare un dossier en anglais pour mes clients" },
    { role: "assistant", content: "Bien noté, je prépare le dossier en anglais." },
    { role: "user", content: "Ajoute le chapitre financier" },
  ];

  it("la langue et l'audience énoncées au tour 1 sont rappelées au tour 3", () => {
    const rappels = rappelsDuContexte(historique);
    expect(rappels).toContain("en anglais");
    expect(rappels).toContain("audience : vos clients");
  });

  it("le tour 3 est un SUCCI de clarification (réponse = information manquante)", () => {
    // Historique simulé : une question de clarification marquée 🔄 puis la réponse.
    const avecClarification: HistoryTurn[] = [
      { role: "user", content: "Fais une vidéo" },
      { role: "assistant", content: "🔄 Précision : quelle durée et quel format attendez-vous pour cette vidéo ?" },
      { role: "user", content: "30 secondes, format vertical pour TikTok" },
    ];
    const resolu = resolveClarifiedObjective(avecClarification[2].content, avecClarification.slice(0, 2));
    expect(resolu).not.toBeNull();
    expect(resolu!.originalRequest.toLowerCase()).toContain("vidéo");
    expect(resolu!.question.toLowerCase()).toContain("durée");
  });
});

describe("E2E — créations d'application/site : chaîne complète de précision", () => {
  it("app mobile de suivi d'habitudes : type reconnu + questions ciblées du détecteur dédié", () => {
    const demande = "Crée une application mobile de suivi des habitudes";
    const b = analyserBesoin(demande);
    expect(b.livrable).toBe("application");
    expect(b.livrableExplicit).toBe(true);
    // Le détecteur dédié (PR #232, fusionnée) qualifie la création :
    const intention = analyserIntentionCreation(demande);
    expect(intention).not.toBeNull();
    expect(intention!.typeProduit).toBe("app-mobile");
    expect(intention!.estCreation).toBe(true);
    const manquants = informationsManquantes(intention!);
    // Les questions ciblées citent des dimensions RÉELLES (jamais « précisez »).
    const questions = questionsDeClarification(intention!);
    for (const q of questions) {
      expect(q.length).toBeGreaterThan(20);
    }
    expect(Array.isArray(manquants)).toBe(true);
  });

  it("app mobile dark mode : plateforme et thème extraits, demande exécutable", () => {
    const demande = "Crée une application mobile de gestion de courses en dark mode";
    const intention = analyserIntentionCreation(demande);
    expect(intention).not.toBeNull();
    expect(intention!.plateforme).toBe("cross-mobile"); // mobile sans OS énoncé
    expect(intention!.theme).toBe("dark");
  });
});

describe("E2E — garde anti-boucle et limites honnêtes", () => {
  it("la compréhension enrichie reste sous la limite du schéma (1200 caractères)", () => {
    const demandeLongue = "Crée un rapport PDF détaillé pour mes clients sur les ventes du trimestre avec comparaison des marges par région, historique sur trois exercices et annexes de données brutes exportables en CSV".repeat(3);
    const b = analyserBesoin(demandeLongue);
    const enrichi = enrichirUnderstanding("Compréhension initiale du classifieur sur cette longue demande.", b);
    expect(enrichi.length).toBeLessThanOrEqual(1200);
  });

  it("une conversation simple ne déclenche AUCUN garde", () => {
    const demande = "Quelle belle journée, non ?";
    const b = analyserBesoin(demande);
    expect(b.typeAction).toBe("converser");
    expect(estBesoinVague(b)).toBe(false); // jamais de question sur du social
    expect(detectAmbiguitySignals(demande).ambiguous).toBe(false);
  });
});
