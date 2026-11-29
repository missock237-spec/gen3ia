/**
 * TESTS APPRENTISSAGE SÉCURISÉ (ÉTAPE G) :
 *  G1. apprentissage inoffensif → conservé (aucune dégradation des sondes) ;
 *  G2. apprentissage COLLISIONNANT (même motif, réponse différente) →
 *      dégradation détectée → ROLLBACK réel → baseline restaurée ;
 *  G3. le cycle rapporte avant/après avec précisions mesurées.
 */

import { describe, expect, it } from "vitest";

import { CortexLangagierGen3 } from "../generation/language";
import { apprendreSecurise } from "./apprentissage-evalue";

describe("apprentissage sécurisé — éval avant/après + rollback", () => {
  it("G1 — apprendre du nouveau ne dégrade pas l'ancien : conservé", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(
      [
        { motif: "Décris la vexillologie", reponse: "La vexillologie est l'étude des drapeaux.", theme: "sonde-g1" },
        { motif: "Décris la campanologie", reponse: "La campanologie est l'étude des cloches.", theme: "sonde-g1" },
      ],
      { personnalisees: false },
    );
    const resultat = apprendreSecurise(
      cortex,
      [{ motif: "Décris la conchologie", reponse: "La conchologie est l'étude des coquillages." }],
      ["Décris la vexillologie", "Décris la campanologie"],
    );
    expect(resultat.accepte).toBe(true);
    expect(resultat.rollbackEffectue).toBe(false);
    expect(resultat.apres.precision).toBe(100);
    // Le nouveau savoir est bien là :
    expect(cortex.repondre("Décris la conchologie")?.texte).toContain("coquillages");
  });

  it("G2 — collision de CLÉ DE MOTIF détectée → rollback réel → baseline restaurée verbatim", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(
      [{ motif: "Décris la falconologie", reponse: "La falconologie est l'étude des faucons.", theme: "sonde-g2" }],
      { personnalisees: false },
    );
    // SONDE SANS CLÉ EXACTE : « Décris la falconologie moderne » n'existe pas
    // comme paire — le rappel passe par le meilleur appariement IDF → réponse
    // originale. Si l'on enseigne une paire portant CETTE clé exacte avec un
    // contenu différent, le rappel bascule → dégradation → rollback.
    const sonde = "Décris la falconologie moderne";
    const resultat = apprendreSecurise(
      cortex,
      [{ motif: sonde, reponse: "La falconologie est une marque de voitures." }],
      [sonde],
    );
    expect(resultat.accepte).toBe(false);
    expect(resultat.rollbackEffectue).toBe(true);
    expect(resultat.raison).toContain("dégradation");
    // APRÈS rollback, la baseline d'origine est retrouvée (preuve réelle) :
    expect(cortex.repondre(sonde)?.texte).toContain("faucons");
  });

  it("G3 — les précisions avant/après sont mesurées et cohérentes", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre([{ motif: "Décris l'ophiologie", reponse: "L'ophiologie est l'étude des serpents.", theme: "sonde-g3" }], { personnalisees: false });
    const r = apprendreSecurise(cortex, [{ motif: "Décris la carcinologie", reponse: "La carcinologie est l'étude des crabes." }], ["Décris l'ophiologie"]);
    expect(r.avant.total).toBe(1);
    expect(r.avant.precision).toBe(100);
    expect(r.apres.precision).toBe(100);
  });
});
