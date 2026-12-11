import { describe, expect, it } from "vitest";

import {
  composerPilotage,
  detecterIntentionPilotage,
  executerPilotage,
  type ChargeursPilotage,
  type DonneesPilotage,
} from "./pilote";

/** Chargeurs déterministes pour les tests (données réelles simulées). */
function chargeursDeTest(
  donnees: Partial<DonneesPilotage> = {},
  echec?: keyof ChargeursPilotage,
): ChargeursPilotage {
  const base: ChargeursPilotage = {
    automatisations: async () => donnees.automatisations ?? { total: 3, enCours: 1, aValider: 1, terminees: 1 },
    projets: async () => donnees.projets ?? { total: 2, derniers: ["Refonte site", "Veille IA"] },
    fichiers: async () => donnees.fichiers ?? { total: 5, derniers: ["offre.pdf", "clients.csv"] },
    connaissances: async () => donnees.connaissances ?? { total: 7, dernieres: ["Préférence : réponses courtes"] },
    conversations: async () => donnees.conversations ?? { total: 12 },
    entrainements: async () => donnees.entrainements ?? { total: 1, modeles: 2 },
  };
  if (echec) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (base as any)[echec] = async () => {
      throw new Error("R2 indisponible");
    };
  }
  return base;
}

describe("détection d'intention de pilotage", () => {
  it("détecte les intentions spécifiques (avec accents et formulations variées)", () => {
    expect(detecterIntentionPilotage("où en sont mes automatisations ?")).toBe("automatisations");
    expect(detecterIntentionPilotage("Mes missions en cours")).toBe("automatisations");
    expect(detecterIntentionPilotage("état de mes projets")).toBe("projets");
    expect(detecterIntentionPilotage("quels sont mes fichiers importés")).toBe("fichiers");
    expect(detecterIntentionPilotage("combien j'ai de souvenirs en mémoire")).toBe("connaissances");
    expect(detecterIntentionPilotage("liste mes conversations")).toBe("conversations");
    expect(detecterIntentionPilotage("mes entraînements ont donné quoi ?")).toBe("entrainements");
  });

  it("détecte la vue d'ensemble (globale) quand aucune cible précise", () => {
    expect(detecterIntentionPilotage("état de la plateforme")).toBe("vue_ensemble");
    // Garde livrable (2026-12-11) : « fais-moi un tableau de bord » est une
    // CRÉATION de document (voie artifact.create) — plus du pilotage, en
    // cohérence avec engine-intent qui liste « tableau de bord » comme objet
    // de livrable.
    expect(detecterIntentionPilotage("fais-moi un tableau de bord")).toBeNull();
    expect(detecterIntentionPilotage("vue d'ensemble de mon espace")).toBe("vue_ensemble");
    expect(detecterIntentionPilotage("ce que tu pilotes")).toBe("vue_ensemble");
  });

  it("garde livrable : créer un rapport/PDF n'est jamais du pilotage (constat 2026-12-11)", () => {
    expect(detecterIntentionPilotage("donne moi un rapport détaillé sur l'ia dans un fichier pdf")).toBeNull();
    expect(detecterIntentionPilotage("prépare un rapport sur mes ventes")).toBeNull();
    expect(detecterIntentionPilotage("génère un document word avec le récapitulatif")).toBeNull();
    // Les consultations de statistiques restent du pilotage :
    expect(detecterIntentionPilotage("montre-moi mes fichiers importés")).toBe("fichiers");
    expect(detecterIntentionPilotage("combien de fichiers")).toBe("fichiers");
  });

  it("les intentions SPÉCIFIQUES priment sur la vue globale", () => {
    expect(detecterIntentionPilotage("état de mes automatisations")).toBe("automatisations");
    expect(detecterIntentionPilotage("tableau de bord de mes projets")).toBe("projets");
  });

  it("retourne null hors pilotage (la conversation continue normalement)", () => {
    expect(detecterIntentionPilotage("bonjour")).toBeNull();
    expect(detecterIntentionPilotage("qui es-tu ?")).toBeNull();
    expect(detecterIntentionPilotage("génère une image de chat")).toBeNull();
    expect(detecterIntentionPilotage("")).toBeNull();
    expect(detecterIntentionPilotage("   ")).toBeNull();
  });
});

describe("composition des réponses de pilotage", () => {
  it("compose une réponse vue d'ensemble avec des chiffres réels", () => {
    const reponse = composerPilotage("vue_ensemble", {
      automatisations: { total: 3, enCours: 1, aValider: 1, terminees: 1 },
      projets: { total: 2, derniers: ["Refonte site"] },
      fichiers: { total: 5, derniers: ["offre.pdf"] },
      connaissances: { total: 7, dernieres: [] },
      conversations: { total: 12 },
      entrainements: { total: 1, modeles: 2 },
    });
    expect(reponse.source).toBe("pilotage");
    expect(reponse.texte).toContain("3");
    expect(reponse.texte).toContain("2");
    expect(reponse.texte).toContain("12");
    expect(reponse.texte).toContain("Refonte site");
  });

  it("signale honnêtement une source indisponible (fail-soft, jamais de chiffre inventé)", () => {
    const reponse = composerPilotage("vue_ensemble", {
      automatisations: undefined,
      projets: { total: 0, derniers: [] },
    });
    expect(reponse.texte).toContain("je n'ai pas pu lire cette source");
    expect(reponse.texte).toContain("aucun");
  });

  it("espace vide : propositions d'action au lieu de zéros dénués de sens", () => {
    const reponse = composerPilotage("automatisations", {
      automatisations: { total: 0, enCours: 0, aValider: 0, terminees: 0 },
    });
    expect(reponse.texte).toContain("aucune");
    expect(reponse.texte).toContain("objectif");
  });
});

describe("exécution du pilotage", () => {
  it("retourne null sans userId (honnêteté : jamais de données fabriquées)", async () => {
    const resultat = await executerPilotage(chargeursDeTest(), "état de la plateforme", {});
    expect(resultat).toBeNull();
  });

  it("retourne null hors intention de pilotage", async () => {
    const resultat = await executerPilotage(chargeursDeTest(), "bonjour", { userId: "u1" });
    expect(resultat).toBeNull();
  });

  it("exécute un pilotage ciblé avec les données réelles", async () => {
    const resultat = await executerPilotage(chargeursDeTest(), "mes automatisations ?", { userId: "u1" });
    expect(resultat).not.toBeNull();
    expect(resultat?.source).toBe("pilotage");
    expect(resultat?.texte).toContain("3");
    expect(resultat?.texte).toContain("en cours");
  });

  it("un loader en échec est capté : le reste répond, la source est signalée", async () => {
    const resultat = await executerPilotage(chargeursDeTest({}, "fichiers"), "vue d'ensemble", { userId: "u1" });
    expect(resultat).not.toBeNull();
    expect(resultat?.texte).toContain("je n'ai pas pu lire cette source");
    expect(resultat?.texte).toContain("Refonte site"); // projets lus normalement
  });
});

/* ==================================================================== */
/* GARDE « FICHIER JOINT À ANALYSER » (réparation artefact — Job 478451) */
/* Le mot « fichier » ne doit PLUS déclencher le template de statistiques*/
/* quand le message demande une action sur le contenu d'un fichier joint */
/* : l'import réussissait (« Réussi ») mais Gen3 ne lisait jamais la     */
/* teneur — le court-circuit pilotage passait AVANT la composition.      */
/* ==================================================================== */
describe("garde « analyse d'un fichier joint » — pas du pilotage", () => {
  it("« lis le fichier joint… » retourne null (la conversation suit avec le contenu réel)", () => {
    expect(
      detecterIntentionPilotage("Lis le fichier joint et réponds avec la phrase exacte qui commence par « le mot de passe du trésor est »"),
    ).toBeNull();
  });

  it("les formulations d'analyse usuelles ne sont pas du pilotage", () => {
    expect(detecterIntentionPilotage("analyse ce fichier")).toBeNull();
    expect(detecterIntentionPilotage("résume le document joint")).toBeNull();
    expect(detecterIntentionPilotage("que contient la pièce jointe ?")).toBeNull();
    expect(detecterIntentionPilotage("extrais les données du fichier téléversé")).toBeNull();
  });

  it("les questions de STATISTIQUES restent du pilotage (aucune régression)", () => {
    expect(detecterIntentionPilotage("quels sont mes fichiers importés")).toBe("fichiers");
    expect(detecterIntentionPilotage("liste mes fichiers")).toBe("fichiers");
    expect(detecterIntentionPilotage("quels sont mes documents importés")).toBe("fichiers");
    expect(detecterIntentionPilotage("état de mes projets")).toBe("projets");
    expect(detecterIntentionPilotage("où en sont mes automatisations ?")).toBe("automatisations");
  });

  it("l'exécution de pilotage suit la garde (null pour une analyse de fichier joint)", async () => {
    const resultat = await executerPilotage(
      chargeursDeTest(),
      "lis le fichier joint et cite le marqueur secret",
      { userId: "u1" },
    );
    expect(resultat).toBeNull();
  });
});
