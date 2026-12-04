/**
 * GARDE SCÈNE PHOTORÉALISTE COMMERCIALE (demande 2026-12-03 : « génération
 * réaliste prête à être commercialisée »). Verrous :
 *  1. Le catalogue de sujets couvre les demandes les plus vendues (animaux,
 *     personnes, lieux, objets) avec des specs ANGLAISES photographiques ;
 *  2. ANTI-FAUX-POSITIF : les mots courts ne déclenchent pas le mauvais
 *     sujet (« million » ≠ lion, « châteaux » ≠ chat) ;
 *  3. PROMPT IMAGE PROPRE : la demande compilée ne contient JAMAIS de
 *     texte hors-image (l'ancien enrichissement « contexte gen3 » collait
 *     des extraits de corpus textuel dans le prompt image et dégradait le
 *     rendu) ;
 *  4. Cas générique : noyaux de rendu professionnels identiques aux specs
 *     éprouvées (aucune demande « pauvre »).
 */
import { describe, expect, it } from "vitest";

import { compilerPromptImageDepuisDemande, extraireSpec } from "@/lib/multimodal/scene-spec";

describe("extraireSpec — catalogue commercial", () => {
  it("ours polaire : spec éprouvée conservée (régression zéro)", () => {
    const spec = extraireSpec("un ours polaire dans la neige");
    expect(spec.sujet).toContain("adult polar bear");
    expect(spec.action).toContain("fresh snow");
    expect(spec.style).toContain("National Geographic");
  });

  it("lion : spec éprouvée conservée", () => {
    const spec = extraireSpec("un lion qui rugit");
    expect(spec.sujet).toContain("male lion");
    expect(spec.cadrage).toBe("contre-plongée");
  });

  it("chat qui dort : spec nouvelle (animalerie)", () => {
    const spec = extraireSpec("un chat qui dort au soleil");
    expect(spec.sujet).toContain("tabby cat");
    expect(spec.action).toContain("curled up asleep");
    expect(spec.style).toContain("pet photography");
  });

  it("chien qui court : spec nouvelle", () => {
    const spec = extraireSpec("un chien qui court dans le parc");
    expect(spec.sujet).toContain("dog");
    expect(spec.action).toContain("running");
  });

  it("femme qui sourit : portrait commercial", () => {
    const spec = extraireSpec("une femme qui sourit");
    expect(spec.sujet).toContain("woman");
    expect(spec.action).toContain("smiling");
    expect(spec.style).toContain("portrait photography");
  });

  it("ville de nuit : scène urbaine lumineuse", () => {
    const spec = extraireSpec("une ville la nuit");
    expect(spec.sujet).toContain("city street");
    expect(spec.lumiere).toContain("blue hour");
    expect(spec.cadrage).toBe("large");
  });

  it("plage au coucher de soleil : voyage", () => {
    const spec = extraireSpec("une plage au coucher de soleil");
    expect(spec.sujet).toContain("beach");
    expect(spec.lumiere).toContain("sunset");
  });

  it("voiture : qualité publicitaire automobile", () => {
    const spec = extraireSpec("une voiture sportive sur la route");
    expect(spec.style).toContain("automotive photography");
    expect(spec.action).toContain("driving");
  });
});

describe("extraireSpec — anti-faux-positifs (mots ENTIERS)", () => {
  it("« million » ne déclenche PAS le spec lion", () => {
    const spec = extraireSpec("un million de visiteurs sur un site web");
    // cas générique : la demande EST le sujet, style professionnel neutre
    // (attention : « million » contient la sous-chaîne « lion » — on
    // vérifie donc le STYLE, pas une sous-chaîne du sujet).
    expect(spec.sujet).toBe("un million de visiteurs sur un site web");
    expect(spec.style).toContain("professional photography");
    expect(spec.style).not.toContain("wildlife");
  });

  it("« châteaux » ne déclenche PAS le spec chat", () => {
    const spec = extraireSpec("les châteaux de la Loire");
    expect(spec.sujet).not.toContain("cat");
  });

  it("« merci » ne déclenche PAS le spec mer", () => {
    const spec = extraireSpec("merci pour tout, une assiette de fruits");
    expect(spec.sujet).not.toContain("beach");
  });

  it("« ammunition » (dans un texte anglais) ne déclenche PAS le spec chat", () => {
    const spec = extraireSpec("a magazine cover about ammunition history");
    expect(spec.sujet).not.toContain("cat");
  });
});

describe("compilerPromptImageDepuisDemande — prompt PROPRE (jamais de corpus)", () => {
  it("compile en anglais photographique avec le ratio demandé", () => {
    const prompt = compilerPromptImageDepuisDemande("un ours polaire dans la neige", "16:9");
    expect(prompt).toContain("A photorealistic photograph of an adult polar bear");
    expect(prompt).toContain("aspect ratio 16:9");
    expect(prompt).toContain("professional photography");
  });

  it("ne contient JAMAIS l'ancien poison « contexte gen3 » ni d'extrait de corpus", () => {
    const prompt = compilerPromptImageDepuisDemande("un chat sur un canapé", "1:1");
    expect(prompt).not.toContain("contexte gen3");
    expect(prompt).not.toContain("corpus");
    // le « — aspect ratio » du gabarit est légitime ; aucun texte de
    // corpus métier ne doit s'y trouver (un prompt scene-spec compilé
    // reste court : < 600 caractères pour un sujet du catalogue).
    expect(prompt).toContain("aspect ratio 1:1");
    expect(prompt.length).toBeLessThan(600);
  });

  it("cas générique : noyaux professionnels présents (aucune demande pauvre)", () => {
    const spec = extraireSpec("un panier de fruits exotiques");
    expect(spec.lumiere).toContain("realistic shadows");
    expect(spec.style).toContain("professional photography");
    const prompt = compilerPromptImageDepuisDemande("un panier de fruits exotiques", "4:3");
    expect(prompt).toContain("natural textures");
    expect(prompt).toContain("realistic depth of field");
  });

  it("déterministe : même demande → même prompt bit à bit", () => {
    const a = compilerPromptImageDepuisDemande("un lion dans la savane", "16:9");
    const b = compilerPromptImageDepuisDemande("un lion dans la savane", "16:9");
    expect(a).toBe(b);
  });
});
