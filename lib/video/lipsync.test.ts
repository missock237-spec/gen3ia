import { describe, expect, it } from "vitest";

/**
 * GARDE LIP-SYNC — plan de visèmes morphologique FR/EN.
 *
 * Contrats (complément voice-sync.ts, qui pilote présence/rythme — PAS les
 * lèvres) :
 *  - « bonjour » commence par une fermeture labiale (M/B) puis s'ouvre (O/U) ;
 *  - la timeline couvre exactement la durée demandée (normalisation) ;
 *  - les pauses de ponctuation produisent des `sil` ;
 *  - keyTimes SMIL strictement croissants dans [0,1] ;
 *  - déterminisme et API purement locaux (aucun réseau).
 */

import {
  FORMES_BOUCHE,
  ouvertureA,
  planLipsync,
  sceneALocuteur,
  texteVersVisemes,
} from "./lipsync";

describe("texteVersVisemes", () => {
  it("« bonjour » : labiale close puis voyelle ouverte/arrondie", () => {
    const v = texteVersVisemes("bonjour", "fr").map((x) => x.viseme);
    expect(v[0]).toBe("MBP"); // b
    expect(v).toContain("O"); // on
    expect(v).toContain("U"); // our
    expect(v[v.length - 1]).toBe("sil"); // micro-pause finale
  });

  it("digraphes français gérés (ou, ch, ph, gn)", () => {
    const ou = texteVersVisemes("ou", "fr").map((x) => x.viseme);
    expect(ou[0]).toBe("U");
    expect(texteVersVisemes("chat", "fr").map((x) => x.viseme)).toContain("CH_SH");
    expect(texteVersVisemes("photo", "fr").map((x) => x.viseme)[0]).toBe("FV");
    expect(texteVersVisemes("montagne", "fr").map((x) => x.viseme)).toContain("TDN"); // gn
  });

  it("ponctuation → pauses sil (courte virgule, longue point)", () => {
    const avecPoint = texteVersVisemes("stop.", "fr");
    const fin = avecPoint[avecPoint.length - 1]!;
    expect(fin.viseme).toBe("sil");
    expect(fin.dureeMs).toBeGreaterThanOrEqual(300);
    const avecVirgule = texteVersVisemes("stop,", "fr");
    expect(avecVirgule[avecVirgule.length - 1]!.dureeMs).toBeLessThan(300);
  });

  it("texte vide → un sil honnête (jamais vide)", () => {
    const v = texteVersVisemes("", "fr");
    expect(v.length).toBe(1);
    expect(v[0]!.viseme).toBe("sil");
  });
});

describe("planLipsync", () => {
  it("couvre exactement la durée demandée", () => {
    const plan = planLipsync({ texte: "Voici une narration de démonstration pour la vidéo Gen3.", dureeSecondes: 8 });
    expect(plan.dureeSecondes).toBe(8);
    const dernier = plan.points[plan.points.length - 1]!;
    expect(dernier.t + dernier.dureeS).toBeGreaterThan(7.5);
    // t croissants.
    for (let i = 1; i < plan.points.length; i++) {
      expect(plan.points[i]!.t).toBeGreaterThanOrEqual(plan.points[i - 1]!.t);
    }
  });

  it("SMIL : keyTimes croissants dans [0,1], values dans [0,1]", () => {
    const plan = planLipsync({ texte: "Un personnage parle à la caméra avec une voix naturelle.", dureeSecondes: 5 });
    const keyTimes = plan.smil.keyTimes.split(";").map(Number);
    const values = plan.smil.values.split(";").map(Number);
    expect(keyTimes.length).toBe(values.length);
    expect(keyTimes[0]).toBe(0);
    expect(keyTimes[keyTimes.length - 1]).toBe(1);
    for (let i = 1; i < keyTimes.length; i++) {
      expect(keyTimes[i]).toBeGreaterThanOrEqual(keyTimes[i - 1]!);
    }
    for (const v of values) expect(v).toBeGreaterThanOrEqual(0);
    for (const v of values) expect(v).toBeLessThanOrEqual(1);
  });

  it("expression FFmpeg if() bien formée et évaluable logiquement", () => {
    const plan = planLipsync({ texte: "Lip-sync test pour l'expression FFmpeg.", dureeSecondes: 3 });
    expect(plan.exprOuverture.startsWith("if(lt(t,")).toBe(true);
    expect((plan.exprOuverture.match(/if\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("déterministe : même entrée → même plan", () => {
    const a = planLipsync({ texte: "Plan déterministe.", dureeSecondes: 2, langue: "fr" });
    const b = planLipsync({ texte: "Plan déterministe.", dureeSecondes: 2, langue: "fr" });
    expect(a.points).toEqual(b.points);
    expect(a.smil).toEqual(b.smil);
  });

  it("parole lente vs rapide : proportions phonétiques conservées", () => {
    const texte = "Salut toi, comment vas-tu aujourd'hui ?";
    const lent = planLipsync({ texte, dureeSecondes: 6 });
    const rapide = planLipsync({ texte, dureeSecondes: 2 });
    expect(lent.nbVisemes).toBe(rapide.nbVisemes);
  });

  it("ouvertureA : labiale fermée à t≈0 pour « bonjour »", () => {
    const plan = planLipsync({ texte: "bonjour", dureeSecondes: 1.2 });
    const ouvertureDebut = ouvertureA(plan, 0);
    expect(ouvertureDebut).toBeCloseTo(FORMES_BOUCHE.MBP.ouverture, 2);
    // Plus tard : une voyelle ouverte quelque part.
    const ouvertures = plan.points.map((p) => p.intensite);
    expect(Math.max(...ouvertures)).toBeGreaterThanOrEqual(0.6);
  });

  it("anglais : th → visème TH", () => {
    const plan = planLipsync({ texte: "This is a thinking machine.", dureeSecondes: 3, langue: "en" });
    expect(plan.points.some((p) => p.viseme === "TH")).toBe(true);
    expect(plan.meta.langue).toBe("en");
    expect(plan.meta.estimation).toBe(true);
  });
});

describe("sceneALocuteur", () => {
  it("person → vrai ; objet sans mention → faux ; portrait → vrai", () => {
    expect(sceneALocuteur({ subject: "person", visualPrompt: "" })).toBe(true);
    expect(sceneALocuteur({ subject: "object", visualPrompt: "un microscope sur une table" })).toBe(false);
    expect(sceneALocuteur({ subject: "object", visualPrompt: "portrait face caméra d'un chercheur" })).toBe(true);
  });
});
