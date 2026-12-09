import { describe, expect, it } from "vitest";

import {
  estDemandeMusiqueAvecClip,
  estVideoCourteRéaliste,
  extrairePhraseÀDire,
  intentionMédiaÉtiquetée,
  looksLikeVoixHumaineRequest,
} from "./engine-media";

describe("intentionMédiaÉtiquetée — format « Image : … » de l'utilisateur", () => {
  it("reconnaît les 2 étiquettes exactes de la mission (image, voix — vidéo retirée it.153)", () => {
    expect(intentionMédiaÉtiquetée("Image : un chat noir")).toBe("image");
    expect(intentionMédiaÉtiquetée("Voix : une narration grave")).toBe("voix");
    expect(intentionMédiaÉtiquetée("Vidéo : un clip")).toBeNull();
  });

  it("refuse les messages sans étiquette en tête", () => {
    expect(intentionMédiaÉtiquetée("j'aimerais une image de chat")).toBeNull();
    expect(intentionMédiaÉtiquetée("c'est quoi une bonne vidéo ?")).toBeNull();
  });
});


describe("looksLikeVoixHumaineRequest — détection serrée", () => {
  it("accepte la demande de référence de l'utilisateur", () => {
    expect(
      looksLikeVoixHumaineRequest("Voix: le message vocal doit être <<Je viens pour manger sur le bord de la route>> ( voix humaine)"),
    ).toBe(true);
  });

  it("accepte une formulation avec verbe de création", () => {
    expect(looksLikeVoixHumaineRequest("génère une voix qui dit bonjour")).toBe(true);
    expect(looksLikeVoixHumaineRequest("fais une voix humaine disant merci")).toBe(true);
  });

  it("refuse les agents téléphoniques et le mot voix seul", () => {
    expect(looksLikeVoixHumaineRequest("crée un agent standardiste")).toBe(false);
    expect(looksLikeVoixHumaineRequest("quelle est la voix passive en grammaire ?")).toBe(false);
  });
});

describe("extrairePhraseÀDire — citation prioritaire", () => {
  it("extrait la citation entre guillemets français", () => {
    expect(
      extrairePhraseÀDire("Voix : le message doit être <<Je viens pour manger sur le bord de la route>> merci"),
    ).toBe("Je viens pour manger sur le bord de la route");
  });

  it("extrait la citation entre guillemets droits", () => {
    expect(extrairePhraseÀDire('dis une voix qui dit "bonjour à tous"')).toBe("bonjour à tous");
  });

  it("retourne la demande entière sans citation", () => {
    expect(extrairePhraseÀDire("dis bonjour à tous avec une voix claire")).toBe(
      "dis bonjour à tous avec une voix claire",
    );
  });
});

describe("looksLikeVoixHumaineRequest — « message vocal » (fix production 19:12)", () => {
  it("détecte LA demande exacte restée sans réponse exécutable en production", () => {
    expect(looksLikeVoixHumaineRequest("Crée une message vocal d'une femme qui se présente devant un homme")).toBe(true);
    expect(looksLikeVoixHumaineRequest("Crée un message vocal de bienvenue pour mes clients")).toBe(true);
    expect(looksLikeVoixHumaineRequest("fais-moi une note vocale d'encouragement")).toBe(true);
    expect(looksLikeVoixHumaineRequest("je veux un vocal qui dit à bientôt")).toBe(true);
  });

  it("exclut toujours les agents téléphoniques et les questions méta", () => {
    expect(looksLikeVoixHumaineRequest("configure l'agent vocal de mon standard")).toBe(false);
    expect(looksLikeVoixHumaineRequest("c'est quoi un message vocal ?")).toBe(false);
  });

  it("conserve les détections historiques (« voix » + verbe)", () => {
    expect(looksLikeVoixHumaineRequest("génère une voix qui dit bonjour")).toBe(true);
  });
});

