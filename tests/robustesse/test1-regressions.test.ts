/**
 * TEST 1 AUDIT — RÉGRESSIONS DES CORRECTIFS ROBUSTESSE.
 *
 * Correctifs couverts :
 *  - profil utilisateur : déclaration de prénom → rappel fiable (même tour
 *    et tour suivant), réponse honnête si inconnu, garde anti-faux-positif ;
 *  - salutation d'ouverture : acollée une seule fois, jamais doublonnée ;
 *  - article indéfini : « un paragraphe » (et non « une paragraphe ») ;
 *  - POS des verbes conjugués du dialogue : « appelle » n'est plus un sujet.
 */
import { describe, expect, it } from "vitest";

import {
  composerReponsePrenom,
  extrairePrenom,
  estQuestionPrenom,
  ouvertureSalutation,
} from "@/lib/neural/generation/profil-utilisateur";
import { articleIndefini, genreNombre } from "@/lib/neural/construction/lineariseur-grammatical";
import { devinerPOS } from "@/lib/neural/construction/extraction-construction";
import { NeuralEngine } from "@/lib/neural/engine";
import { createRng } from "@/lib/neural/core/rng";
import { EspaceFiltreResonant } from "@/lib/neural/core/resonant-space";
import { GenerateurAutoOscillation } from "@/lib/neural/core/auto-oscillation";
import { NoyauCentralGen3 } from "@/lib/neural/core/central-core";
import { ReseauNeuronalGen3 } from "@/lib/neural/core/network";
import { CANAL_UTILISATEUR_IN } from "@/lib/neural/core/types";

describe("profil utilisateur (Test 1 audit)", () => {
  it("extrait le prénom déclaré (variantes)", () => {
    expect(extrairePrenom("Je m'appelle Karim et j'adore les fusées.")).toBe("Karim");
    expect(extrairePrenom("Moi c'est Marie-Claire.")).toBe("Marie-Claire");
    expect(extrairePrenom("Mon prénom est Awa")).toBe("Awa");
    expect(extrairePrenom("Appelle-moi Jean")).toBe("Jean");
  });

  it("refuse les faux positifs d'état", () => {
    expect(extrairePrenom("Je suis fatigué aujourd'hui")).toBeNull();
    expect(extrairePrenom("Je suis content de te voir")).toBeNull();
  });

  it("détecte les questions de rappel", () => {
    expect(estQuestionPrenom("Quel est mon prénom ?")).toBe(true);
    expect(estQuestionPrenom("Comment je m'appelle ?")).toBe(true);
    expect(estQuestionPrenom("Tu connais mon nom ?")).toBe(true);
    expect(estQuestionPrenom("Quel temps fait-il ?")).toBe(false);
  });

  it("répond honnêtement (connu / inconnu)", () => {
    expect(composerReponsePrenom("Karim")).toContain("Karim");
    expect(/pas encore|je préfère/i.test(composerReponsePrenom(null))).toBe(true);
  });

  it("rappel au tour SUIVANT (mémoire par conversation)", () => {
    const moteur = monterMoteur();
    const options = { task: "chat" as const, messages: [{ role: "user" as const, content: "" }] };
    moteur.testCompositionProfil("Je m'appelle Karim", options);
    const composition = moteur.testCompositionProfil("Quel est mon prénom ?", options);
    expect(composition?.texte).toContain("Karim");
    // Sans déclaration préalable (NOUVEAU moteur) : honnêteté (jamais d'invention).
    const vierge = monterMoteur();
    const autre = vierge.testCompositionProfil("Quel est mon prénom ?", options);
    expect(autre?.texte).not.toContain("Karim");
    expect(/pas encore|je préfère/i.test(autre?.texte ?? "")).toBe(true);
  });
});

describe("salutation d'ouverture (Test 1 audit)", () => {
  it("reconnaît les ouvertures", () => {
    expect(ouvertureSalutation("Salut 🚀🔥 — ça va ?")).toBe("Salut !");
    expect(ouvertureSalutation("bonjour, présente-toi")).toBe("Bonjour !");
    expect(ouvertureSalutation("Quel temps fait-il ?")).toBeNull();
  });
});

describe("grammaire (Test 1 audit)", () => {
  it("accorde les masculins en -phe/-ème/-xe", () => {
    expect(articleIndefini("paragraphe")).toBe("un");
    expect(articleIndefini("problème")).toBe("un");
    expect(articleIndefini("système")).toBe("un");
    expect(articleIndefini("texte")).toBe("un");
    // Les féminins restent féminins :
    expect(articleIndefini("allée")).toBe("une");
    expect(articleIndefini("phrase")).toBe("une");
  });

  it("genreNombre : les -ose féminins ne sont plus masculins", () => {
    expect(genreNombre("chose").genre).toBe("f");
    expect(genreNombre("glucose").genre).toBe("m");
  });

  it("POS : les verbes conjugués du dialogue ne sont pas des noms", () => {
    expect(devinerPOS("appelle")).toBe("verbe");
    expect(devinerPOS("collectionne")).toBe("verbe");
    expect(devinerPOS("paragraphe")).toBe("nom");
  });
});

/** Moteur minimal avec accès test à la composition profil (méthode privée). */
function monterMoteur(): {
  testCompositionProfil: (
    message: string,
    options?: unknown,
  ) => { texte: string } | null;
} {
  const reseau = new ReseauNeuronalGen3({ seed: 1, density: 0 });
  const espace = new EspaceFiltreResonant();
  espace.registerInputPool(CANAL_UTILISATEUR_IN, [0, 1, 2]);
  const veille = new GenerateurAutoOscillation(reseau, 0.15, 0.15, createRng(11));
  const noyau = new NoyauCentralGen3(reseau, espace, veille);
  const moteur = new NeuralEngine(noyau, espace);
  return {
    testCompositionProfil(message, options) {
      const opt = (options ?? { task: "chat", messages: [] }) as Parameters<
        NeuralEngine["generate"]
      >[0];
      // Accès test à la méthode privée (contrat stable, contrat testé).
      const privée = (
        moteur as unknown as {
          compositionProfil: (
            m: string,
            o: unknown,
          ) => { texte: string } | null;
        }
      ).compositionProfil;
      return privée.call(moteur, message, opt);
    },
  };
}
