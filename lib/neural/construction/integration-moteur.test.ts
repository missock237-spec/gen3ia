/**
 * INTÉGRATION MOTEUR × CONSTRUCTION (P0-1) — preuves réelles sur le runtime :
 *  · l'adaptateur compose une phrase JUSTIFIÉE depuis le corpus vivant du
 *    cortex (paires enseignées au runtime dans CE fichier — vitest isole les
 *    modules par fichier) ;
 *  · le concept placé dans la RÉPONSE (jamais dans le motif) fait que le
 *    rappel verbatim RATE : la cascade descend jusqu'à la CONSTRUCTION ;
 *  · le refus honnête reste intact (sujet hors mémoire → pas de construction).
 */

import { describe, expect, it } from "vitest";

import { getNeuralRuntime } from "../runtime";
import { composerDepuisConstruction } from "./integration-moteur";

// Paires d'épreuve : le CONCEPT à construire (luminothérapie) n'apparaît
// QUE dans les réponses — aucun motif ne contient ses mots d'interrogation,
// donc le rappel IDF ne peut pas gagner : seule la CONSTRUCTION peut répondre.
const PAIRES_EPREUVE = [
  {
    motif: "Enseigne-moi la botanique lumineuse",
    reponse: "La luminothérapie est un traitement par la lumière. La luminothérapie permet de régler l'humeur.",
    theme: "construction-preuve",
  },
  {
    motif: "Parle-moi de l'horticulture moderne",
    reponse: "Le luminaire horticole est un dispositif d'éclairage. Le luminaire horticole permet de nourrir les plantes.",
    theme: "construction-preuve",
  },
];

describe("intégration moteur × construction sans prédiction", () => {
  it("le runtime connaît les paires d'épreuve et la construction couvre le concept-réponse", () => {
    const runtime = getNeuralRuntime();
    const stats = runtime.cortex.apprendre(PAIRES_EPREUVE, { personnalisees: false, pourMesure: true });
    expect(stats.pairesAjoutees).toBe(PAIRES_EPREUVE.length);

    const paires = runtime.cortex.pairesPourConstruction();
    expect(paires.length).toBeGreaterThan(20);

    const composition = composerDepuisConstruction({
      message: "Qu'est-ce que la luminothérapie ?",
      paires,
    });
    expect(composition).not.toBeNull();
    expect(composition!.texte.toLowerCase()).toContain("luminoth");
    expect(composition!.justification.vocabulaireFerme).toBe(true);
    expect(composition!.justification.sousButs.length).toBe(5);
    expect(composition!.justification.energie.totale).toBeGreaterThan(0);
    // Multi-faits (P1-3) : le plan avait plusieurs propriétés — la phrase
    // rapporte au moins la première, et le plan les trace.
    expect(composition!.justification.faits.length).toBeGreaterThan(0);

    // Déterminisme : même corpus → même phrase (construction, pas prédiction).
    const b = composerDepuisConstruction({ message: "Qu'est-ce que la luminothérapie ?", paires });
    expect(b!.texte).toBe(composition!.texte);
  });

  it("sujet hors mémoire → null (la cascade du moteur poursuit honnêtement)", () => {
    const runtime = getNeuralRuntime();
    const paires = runtime.cortex.pairesPourConstruction();
    expect(composerDepuisConstruction({ message: "Qu'est-ce que la zqrqv lévitation quantique xyz ?", paires })).toBeNull();
  });

  it("la cascade du moteur répond sans casser et rapporte sa source", async () => {
    const runtime = getNeuralRuntime();
    const reponse = await runtime.engine.generate({
      task: "chat",
      messages: [{ role: "user", content: "Bonjour, présente-toi brièvement." }],
    });
    expect(reponse.text.length).toBeGreaterThan(0);
    const langage = reponse.raw as {
      langage?: { source?: string; construction?: { vocabulaireFerme?: boolean } | null };
    };
    expect(langage.langage?.source).toBeDefined();
    // INVARIANT DE TRAÇABILITÉ : une justification de construction n'apparaît
    // QUE sur la source construction_graphe (jamais ailleurs — honnêteté).
    if (langage.langage?.source === "construction_graphe") {
      expect(langage.langage.construction?.vocabulaireFerme).toBe(true);
    } else {
      expect(langage.langage?.construction ?? null).toBeNull();
    }
  });

  it("PREUVE END-TO-END : concept placé dans la réponse → le moteur CONSTRUIT", async () => {
    const runtime = getNeuralRuntime();
    // Paires UNIQUES à ce test (les doublons seraient dédupliqués sans
    // incrémenter la version du corpus — et le cache moteur resterait).
    runtime.cortex.apprendre(
      [
        {
          motif: "Éclaire-moi sur la cryothérapie nasale",
          reponse: "La cryothérapie est un traitement par le froid. La cryothérapie permet de réduire l'inflammation.",
          theme: "construction-preuve-2",
        },
        {
          motif: "Décris la sericulture ancienne",
          reponse: "La sériciculture est un élevage de vers à soie. La sériciculture permet de produire de la soie.",
          theme: "construction-preuve-2",
        },
      ],
      { personnalisees: false, pourMesure: true },
    );
    // « cryothérapie » n'est dans AUCUN motif : le rappel verbatim rate,
    // le graphe (extrait des réponses) couvre → construction_graphe.
    const reponse = await runtime.engine.generate({
      task: "chat",
      messages: [{ role: "user", content: "Qu'est-ce que la cryothérapie ?" }],
    });
    const langage = reponse.raw as {
      langage?: { source?: string; construction?: { patron?: string; noeuds?: string[]; faits?: Array<{ sujet: string }> } | null };
    };
    expect(langage.langage?.source).toBe("construction_graphe");
    expect(langage.langage!.construction!.patron.length).toBeGreaterThan(0);
    expect(langage.langage!.construction!.noeuds.length).toBeGreaterThan(0);
    expect(langage.langage!.construction!.faits.length).toBeGreaterThan(0);
    expect(reponse.text.toLowerCase()).toContain("cryoth");
  });
});
