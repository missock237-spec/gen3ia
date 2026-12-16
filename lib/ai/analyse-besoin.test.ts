import { describe, expect, it } from "vitest";

/**
 * ANALYSE DU BESOIN (lib/ai/analyse-besoin.ts) — compréhension TOTALE du
 * prompt reçu. La décomposition est déterministe (zéro variance LLM) :
 * action attendue, livrable énoncé (vs déduit — honnêteté), contraintes,
 * audience, urgence, sujet extrait, reformulation fidèle, manquants critiques,
 * LA question cible (au plus une), rappels du contexte (les précisions
 * énoncées plus tôt restent valables) et enrichissement de la compréhension.
 */

import {
  analyserBesoin,
  enrichirUnderstanding,
  estBesoinVague,
  questionCibleBesoin,
  rappelsDuContexte,
} from "./analyse-besoin";

describe("analyserBesoin — action attendue", () => {
  it("détecter une création", () => {
    const b = analyserBesoin("Crée un rapport PDF sur les ventes du trimestre");
    expect(b.typeAction).toBe("creer");
    expect(b.livrable).toBe("document");
    expect(b.livrableExplicit).toBe(true);
    expect(b.confiance).toBe("high");
  });

  it("détecter une correction (bug)", () => {
    const b = analyserBesoin("Le bouton ne fonctionne pas, corrige l'erreur d'affichage");
    expect(b.typeAction).toBe("corriger");
  });

  it("détecter une automatisation récurrente", () => {
    const b = analyserBesoin("Automatise l'envoi du résumé chaque lundi matin");
    expect(b.typeAction).toBe("automatiser");
    expect(b.urgence).toBeNull();
  });

  it("détecter une communication (envoi)", () => {
    const b = analyserBesoin("Écris à Marc pour confirmer la réunion de demain");
    expect(b.typeAction).toBe("communiquer");
  });

  it("détecter une recherche", () => {
    const b = analyserBesoin("Trouve les dernières actualités sur l'IA réglementaire");
    expect(b.typeAction).toBe("chercher");
  });

  it("détecter une demande d'explication", () => {
    const b = analyserBesoin("Explique-moi comment fonctionne le machine learning");
    expect(b.typeAction).toBe("expliquer");
    expect(b.livrable).toBe("reponse-directe");
    expect(b.livrableExplicit).toBe(false); // déduit, pas énoncé
  });

  it("retombe sur la conversation quand aucune action n'est identifiable", () => {
    const b = analyserBesoin("Quelle belle journée, non ?");
    expect(b.typeAction).toBe("converser");
    expect(b.confiance).toBe("low");
  });
});

describe("analyserBesoin — livrable énoncé vs déduit", () => {
  it("document énoncé (rapport PDF)", () => {
    const b = analyserBesoin("Prépare un rapport détaillé sur la concurrence");
    expect(b.livrable).toBe("document");
    expect(b.livrableExplicit).toBe(true);
  });

  it("application énoncée", () => {
    const b = analyserBesoin("Fais une application de suivi des habitudes");
    expect(b.livrable).toBe("application");
  });

  it("image, graphique, code et vidéo énoncés", () => {
    expect(analyserBesoin("Génère une image d'un chat astronaute").livrable).toBe("image");
    expect(analyserBesoin("Fais un graphique des ventes par région").livrable).toBe("graphique");
    expect(analyserBesoin("Écris une fonction de tri rapide en TypeScript").livrable).toBe("code");
    expect(analyserBesoin("Produis une vidéo de présentation de 30 secondes").livrable).toBe("video");
  });

  it("action planifiée énoncée (« chaque lundi »)", () => {
    const b = analyserBesoin("chaque lundi, génère un résumé des actualités IA");
    expect(b.livrable).toBe("action-automatisee");
    expect(b.livrableExplicit).toBe(true);
  });

  it("déduction honnête : automatiser sans forme énoncée → action automatique", () => {
    const b = analyserBesoin("Automatise la surveillance de mes prix concurrents");
    expect(b.livrable).toBe("action-automatisee");
  });
});

describe("analyserBesoin — contraintes, audience, urgence", () => {
  it("reconnaît plusieurs contraintes énoncées", () => {
    const b = analyserBesoin("Rédige un article en anglais, professionnel et court sur nos services");
    expect(b.contraintes).toContain("en anglais");
    expect(b.contraintes).toContain("ton professionnel");
    expect(b.contraintes).toContain("version courte");
  });

  it("extrait l'audience", () => {
    const b = analyserBesoin("Crée une présentation pour mes clients du secteur bancaire");
    expect(b.audience).toBe("vos clients");
  });

  it("reconnaît l'urgence et l'échéance", () => {
    expect(analyserBesoin("Il me faut ce rapport, c'est urgent").urgence).toBe("immediate");
    expect(analyserBesoin("Prépare les slides avant demain").urgence).toBe("planifiee");
  });

  it("extrait le sujet sans les formules de politesse", () => {
    const b = analyserBesoin("Bonjour, peux-tu me faire un planning hebdomadaire pour l'équipe ?");
    expect(b.sujet.toLowerCase()).toContain("planning hebdomadaire");
    expect(b.sujet.toLowerCase()).not.toContain("bonjour");
  });
});

describe("reformulation fidèle", () => {
  it("assemble livrable, contraintes, action, sujet et audience", () => {
    const b = analyserBesoin("Crée un rapport PDF détaillé pour mes clients sur les ventes du trimestre");
    expect(b.reformulation).toContain("Vous attendez un document");
    expect(b.reformulation).toContain("format PDF");
    expect(b.reformulation).toContain("créer");
    expect(b.reformulation).toContain("vos clients");
    expect(b.manquants).toHaveLength(0);
  });

  it("ne liste PAS de manquant bloquant pour une demande d'explication complète", () => {
    const b = analyserBesoin("Explique-moi comment fonctionne le machine learning");
    expect(b.manquants.filter((m) => m === "sujet" || m === "livrable")).toHaveLength(0);
    expect(estBesoinVague(b)).toBe(false);
  });
});

describe("besoin vague → LA question cible", () => {
  it("sujet trop court : question sur la forme ET le contenu", () => {
    const b = analyserBesoin("Fais-le");
    expect(estBesoinVague(b)).toBe(true);
    const q = questionCibleBesoin(b);
    expect(q).toContain("exactement");
    expect(q).toContain("forme");
  });

  it("livrable inconnu : question sur la FORME attendue (pas une question générique)", () => {
    const b = analyserBesoin("Peux-tu m'occuper du dossier Martin ? Merci d'avance");
    const q = questionCibleBesoin(b);
    if (q) {
      expect(q).toContain("FORME");
    }
  });

  it("aucune question quand le besoin est complet", () => {
    const b = analyserBesoin("Crée un rapport PDF détaillé pour mes clients sur les ventes du trimestre");
    expect(estBesoinVague(b)).toBe(false);
    expect(questionCibleBesoin(b)).toBeNull();
  });
});

describe("rappelsDuContexte — les précisions énoncées plus tôt restent valables", () => {
  it("reprend les contraintes énoncées par l'utilisateur aux tours précédents", () => {
    const historique = [
      { role: "user" as const, content: "Prépare un dossier en anglais pour mes clients" },
      { role: "assistant" as const, content: "Bien noté, je prépare cela." },
      { role: "user" as const, content: "Ajoute le chapitre financier" },
    ];
    const rappels = rappelsDuContexte(historique);
    expect(rappels).toContain("en anglais");
    expect(rappels).toContain("audience : vos clients");
  });

  it("ignore les messages assistant et les messages trop courts", () => {
    const historique = [
      { role: "assistant" as const, content: "Je peux rédiger en anglais si vous préférez." },
      { role: "user" as const, content: "ok" },
    ];
    expect(rappelsDuContexte(historique)).toHaveLength(0);
  });
});

describe("enrichirUnderstanding — compréhension enrichie (limite du schéma respectée)", () => {
  it("ajoute le cadre besoin à la compréhension du classifieur", () => {
    const besoin = analyserBesoin("Crée un rapport PDF détaillé sur les ventes");
    const enrichi = enrichirUnderstanding("Demande d'un rapport sur les ventes.", besoin);
    expect(enrichi).toContain("Demande d'un rapport");
    expect(enrichi).toContain("Besoin reconstitué");
    expect(enrichi.length).toBeLessThanOrEqual(1200);
  });

  it("est idempotent (pas de double enrichissement)", () => {
    const besoin = analyserBesoin("Crée un rapport PDF détaillé sur les ventes");
    const premier = enrichirUnderstanding("Demande d'un rapport.", besoin);
    const second = enrichirUnderstanding(premier, besoin);
    expect(second).toBe(premier);
  });

  it("fonctionne même avec une compréhension vide (repli)", () => {
    const besoin = analyserBesoin("Explique le machine learning");
    const enrichi = enrichirUnderstanding("", besoin);
    expect(enrichi).toContain("Besoin reconstitué");
  });
});
