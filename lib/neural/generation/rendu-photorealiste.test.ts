import { describe, expect, it } from "vitest";

/**
 * GARDE PHOTORÉALISTE — calque de réalisme photographique (rendu-photorealiste).
 *
 * Contrats :
 *  - une demande photo/réaliste ACTIVE le calque, une demande abstraite NON ;
 *  - l'injection reste un SVG valide et ne duplique pas les identifiants ;
 *  - déterminisme : même (prompt, taille, seed) → même calque ;
 *  - JAMAIS bloquant : SVG invalide → rendu inchangé, `applique: false`.
 */

import {
  analyserDemandePhotorealiste,
  appliquerRenduPhotorealiste,
  genererCalquePhotorealiste,
} from "./rendu-photorealiste";

/** SVG de composition de base (forme la plus simple du moteur visuel). */
function svgBase(w = 1024, h = 1024): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#05050f"/><circle cx="${w / 2}" cy="${h / 2}" r="40" fill="#7C5CFF"/></svg>`;
}

describe("analyserDemandePhotorealiste", () => {
  it("active le calque pour une demande photo explicite", () => {
    const a = analyserDemandePhotorealiste("portrait photoréaliste d'une femme dans une forêt à l'aube, lumière naturelle");
    expect(a.activer).toBe(true);
    expect(a.niveau).toBe("photorealiste");
    expect(a.score).toBeGreaterThanOrEqual(0.5);
    expect(a.motifs.length).toBeGreaterThan(0);
  });

  it("active un traitement intermédiaire pour un sujet réaliste sans vocabulaire photo", () => {
    const a = analyserDemandePhotorealiste("une plage au coucher de soleil");
    expect(a.activer).toBe(true);
    expect(a.niveau).toBe("intermediaire");
    expect(a.scene).toBe("aube_crepuscule");
  });

  it("ne dénature PAS une demande assumée abstraite", () => {
    const a = analyserDemandePhotorealiste("constellation abstraite de l'état du réseau neuronal");
    expect(a.activer).toBe(false);
    expect(a.niveau).toBe("abstrait");
    expect(a.scene).toBe("neutre");
  });

  it("reconnaît les scènes motivées (ciel, lumière)", () => {
    expect(analyserDemandePhotorealiste("rue de Tokyo la nuit avec néons").scene).toBe("nuit_urbaine");
    expect(analyserDemandePhotorealiste("coraux sous l'océan").scene).toBe("sous_marin");
    expect(analyserDemandePhotorealiste("sommet enneigé, montagne alpine").scene).toBe("montagne_hiver");
  });
});

describe("appliquerRenduPhotorealiste", () => {
  it("injecte un calque valide dans un SVG photo", () => {
    const prompt = "portrait photoréaliste d'un homme au bureau, profondeur de champ";
    const r = appliquerRenduPhotorealiste(prompt, svgBase(), { w: 1024, h: 1024, seed: 42 });
    expect(r.applique).toBe(true);
    expect(r.svg).toContain("calque photoréaliste gen3");
    expect(r.svg.startsWith("<svg")).toBe(true);
    expect(r.svg.endsWith("</svg>")).toBe(true);
    // Le contenu d'origine est conservé (calque superposé, jamais substitué).
    expect(r.svg).toContain("#7C5CFF");
    // Identifiants préfixés — aucune collision de <defs>.
    expect(r.svg.match(/id="phr-/g)?.length).toBeGreaterThan(5);
  });

  it("ne touche PAS un SVG pour une demande abstraite", () => {
    const base = svgBase();
    const r = appliquerRenduPhotorealiste("dataviz minimaliste de synapses", base, { w: 1024, h: 1024 });
    expect(r.applique).toBe(false);
    expect(r.svg).toBe(base);
  });

  it("déterminisme : même prompt + seed → même calque", () => {
    const prompt = "photographier un paysage de montagne à l'aube, lumière naturelle";
    const a = appliquerRenduPhotorealiste(prompt, svgBase(), { w: 1280, h: 720, seed: 7 });
    const b = appliquerRenduPhotorealiste(prompt, svgBase(), { w: 1280, h: 720, seed: 7 });
    expect(a.svg).toBe(b.svg);
  });

  it("variabilité : deux prompts différents → deux calques différents", () => {
    const a = appliquerRenduPhotorealiste("photoréaliste : forêt de brume le matin", svgBase(), { w: 1024, h: 1024, seed: 3 });
    const b = appliquerRenduPhotorealiste("photoréaliste : désert de sable en plein jour", svgBase(), { w: 1024, h: 1024, seed: 3 });
    expect(a.svg).not.toBe(b.svg);
    expect(a.meta.scene).toBe("foret_nature");
    expect(b.meta.scene).toBe("plein_jour");
  });

  it("repli honnête : SVG invalide → inchangé, applique=false", () => {
    const r = appliquerRenduPhotorealiste("portrait photoréaliste", "pas un svg", { w: 512, h: 512 });
    expect(r.applique).toBe(false);
    expect(r.svg).toBe("pas un svg");
  });
});

describe("genererCalquePhotorealiste", () => {
  it("produit des couches physiques réalistes (grain, bokeh, vignette)", () => {
    const analyse = analyserDemandePhotorealiste("portrait photoréaliste, bokeh, objectif 85mm");
    const calque = genererCalquePhotorealiste(analyse, { w: 1024, h: 1024, seed: 11 });
    expect(calque).toContain("feTurbulence"); // grain argentique
    expect(calque).toContain("feGaussianBlur"); // bokeh + faisceau
    expect(calque).toContain("vignette");
    expect(calque).toContain("mix-blend-mode:overlay");
  });
});
