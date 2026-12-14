import { describe, expect, it } from "vitest";

import {
  LOCUTIONS_FR_EN,
  nettoyerResidusFrancais,
  traduirePromptFrEn,
} from "./enrichissement-prompt";

/** Jetons français qui ne doivent JAMAIS survivre dans un prompt anglais. */
const RESIDUS_INTERDITS = [
  " et ",
  " de ",
  " des ",
  " du ",
  " dans ",
  " avec ",
  " sur ",
  " son ",
  " sa ",
  " ses ",
  " douce",
  " peau",
  " atelier",
  " menuisier",
  " lumière",
  " fenêtre",
];

describe("traduction FR→EN des prompts image", () => {
  it("conserve le sujet d'une scène métier (constat prod 2026-12-14)", () => {
    const en = traduirePromptFrEn(
      "photo d'un vieil artisan menuisier dans son atelier, lumière douce de fenêtre, textures de peau et de bois",
    );
    expect(en).toContain("carpenter");
    expect(en).toContain("workshop");
    // Locution figée : « lumière douce de fenêtre » → « soft window light »
    // (et non « light soft of window », qui faisait perdre le sujet à CLIP).
    expect(en).toContain("soft window light");
    expect(en).toContain("skin texture");
    expect(en).toContain("wood");
    for (const residu of RESIDUS_INTERDITS) {
      expect(en.toLowerCase()).not.toContain(residu);
    }
  });

  it("résout les locutions avant les mots isolés", () => {
    const en = traduirePromptFrEn("un chat roux assis sur un canapé gris");
    expect(en).toContain("ginger");
    expect(en).toContain("cat");
    expect(en).toContain("sitting");
    expect(en).toContain("gray");
    expect(en).toContain("sofa");
    expect(en).not.toMatch(/\b(canapé|assis|roux|gris)\b/);
  });

  it("laisse intact un prompt déjà anglais", () => {
    const source = "photo of a father and son sitting on a sofa in a warm living room";
    const en = traduirePromptFrEn(source);
    // « son », « a », « on », « car » ne doivent pas être retirés.
    expect(en).toContain("father and son");
    expect(en).toContain("sofa");
    expect(en).toContain("living room");
  });

  it("ne produit ni virgule doublée ni espace avant ponctuation", () => {
    const en = traduirePromptFrEn("un phare dans la brume ,, au lever de soleil");
    expect(en).not.toMatch(/,\s*,/);
    expect(en).not.toMatch(/\s,/);
    expect(en).toContain("lighthouse");
    expect(en).toContain("fog");
    expect(en).toContain("sunrise");
  });

  it("n'ajoute pas un second « realistic photo » quand le prompt le dit déjà", () => {
    const en = traduirePromptFrEn("photographie réaliste d'un marché africain au lever du soleil");
    expect(en.match(/realistic photo/gi) ?? []).toHaveLength(0);
    expect(en).toContain("sharp focus");
  });

  it("nettoie les résidus sans toucher aux mots anglais homographes", () => {
    expect(nettoyerResidusFrancais("a man on a sofa with a car")).toBe("a man on a sofa with a car");
    expect(nettoyerResidusFrancais("et le chat de la maison")).toBe("chat maison");
  });

  it("expose des locutions compilées valides", () => {
    for (const [re, en] of LOCUTIONS_FR_EN) {
      expect(re.test("test")).toBe(false);
      expect(typeof en).toBe("string");
      expect(en.length).toBeGreaterThan(0);
    }
  });
});
