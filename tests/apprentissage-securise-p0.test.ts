/**
 * TESTS P0-4 — APPRENTISSAGE AUTONOME SÉCURISÉ (6 cas de la mission) :
 *  A1. apprentissage sans dégradation → conservé ;
 *  A2. apprentissage contradictoire (collision de clé) → détection + rollback ;
 *  A3. apprentissage MULTI-THÈMES (chaque paire un thème différent) →
 *      rollback annule TOUTES les paires du lot ;
 *  A4. rollback COMPLET : aucune trace du lot après annulation ;
 *  A5. restauration des poids d'usage après rollback ;
 *  A6. prévention de l'oubli catastrophique : le savoir antérieur reste
 *      identique après N cycles d'apprentissage évalué.
 */

import { describe, expect, it } from "vitest";

import { CortexLangagierGen3, cleMotif } from "../lib/neural/generation/language";
import { apprendreSecurise } from "../lib/neural/apprentissage/apprentissage-evalue";

describe("P0-4 — apprentissage sécurisé (6 cas)", () => {
  it("A1 — sans dégradation : conservé", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre([{ motif: "Décris la vexillologie", reponse: "La vexillologie est l'étude des drapeaux.", theme: "a1-sonde" }], { personnalisees: false });
    const r = apprendreSecurise(cortex, [{ motif: "Décris la conchologie", reponse: "La conchologie est l'étude des coquillages.", theme: "a1-nouveau" }], ["Décris la vexillologie"]);
    expect(r.accepte).toBe(true);
    expect(r.rollbackEffectue).toBe(false);
    expect(cortex.repondre("Décris la conchologie")?.texte).toContain("coquillages");
  });

  it("A2 — contradictoire : détection puis rollback", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre([{ motif: "Décris la falconologie", reponse: "La falconologie est l'étude des faucons.", theme: "a2-sonde" }], { personnalisees: false });
    // Sonde SANS clé exacte (rappel IDF) + paire qui crée une clé exacte
    // divergente sur le même sujet → le rappel bascule → dégradation.
    const sonde = "Décris la falconologie moderne";
    const r = apprendreSecurise(cortex, [{ motif: sonde, reponse: "La falconologie est une marque de voitures.", theme: "a2-collision" }], [sonde]);
    expect(r.accepte).toBe(false);
    expect(r.rollbackEffectue).toBe(true);
    expect(cortex.repondre(sonde)?.texte).toContain("faucons"); // baseline restaurée
  });

  it("A3 — multi-thèmes : le rollback annule TOUTES les paires du lot", () => {
    const cortex = new CortexLangagierGen3();
    // Savoir antérieur (protégé) :
    cortex.apprendre([{ motif: "Décris la gemmologie", reponse: "La gemmologie est l'étude des pierres précieuses.", theme: "a3-antérieur" }], { personnalisees: false });
    // Lot avec TROIS thèmes différents — la sonde est dégradée par l'une des
    // paires (clé exacte divergente) : le rollback doit retirer LES TROIS
    // paires du lot, pas seulement celle qui partage un thème.
    const sonde = "Décris la gemmologie moderne";
    const r = apprendreSecurise(
      cortex,
      [
        { motif: sonde, reponse: "La gemmologie est une marque de bijoux.", theme: "lot-theme-1" },
        { motif: "Décris la conchologie", reponse: "La conchologie est l'étude des coquillages.", theme: "lot-theme-2" },
        { motif: "Décris la carcinologie", reponse: "La carcinologie est l'étude des crabes.", theme: "lot-theme-3" },
      ],
      [sonde, "Décris la gemmologie"],
    );
    expect(r.accepte).toBe(false);
    expect(r.rollbackEffectue).toBe(true);
    // AUCUNE des trois paires du lot ne doit survivre (thèmes différents) :
    // le rappel retombe par IDF sur le savoir antérieur — jamais leur contenu.
    expect(cortex.repondre("Décris la conchologie")?.texte).not.toContain("coquillages");
    expect(cortex.repondre("Décris la carcinologie")?.texte).not.toContain("crabes");
    // Le savoir ANTÉRIEUR est intact :
    expect(cortex.repondre("Décris la gemmologie")?.texte).toContain("précieuses");
    expect(cortex.repondre(sonde)?.texte).toContain("précieuses"); // baseline restaurée
  });

  it("A4 — rollback complet : les clés du lot disparaissent du cortex", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre([{ motif: "Décris la xenologie", reponse: "La xenologie est l'étude des étrangers.", theme: "a4-sonde" }], { personnalisees: false });
    const sonde = "Décris la xenologie moderne";
    apprendreSecurise(
      cortex,
      [
        { motif: sonde, reponse: "La xenologie est un jeu vidéo.", theme: "a4-t1" },
        { motif: "Décris la dactylologie", reponse: "La dactylologie est l'étude des doigts.", theme: "a4-t2" },
      ],
      [sonde],
    );
    const clesRestantes = new Set(cortex.exporterEtat().pairesPersonnalisees?.map((p) => cleMotif(p.motif)) ?? []);
    expect(clesRestantes.has(cleMotif(sonde))).toBe(false);
    expect(clesRestantes.has(cleMotif("Décris la dactylologie"))).toBe(false);
    // Antérieur intact : le rappel porte toujours son contenu :
    expect(cortex.repondre("Décris la xenologie")?.texte).toContain("étrangers");
  });

  it("A5 — les poids d'usage sont restaurés après rollback", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre([{ motif: "Décris la carcinologie", reponse: "La carcinologie est l'étude des crabes.", theme: "a5-sonde" }], { personnalisees: false });
    // Renforcement réel AVANT l'apprentissage risqué :
    cortex.repondre("Décris la carcinologie");
    const poidsAvant = cortex.exporterEtat().poidsUsage ?? {};
    const r = apprendreSecurise(
      cortex,
      [{ motif: "Décris la carcinologie moderne", reponse: "La carcinologie est un jeu de cartes.", theme: "a5-collision" }],
      ["Décris la carcinologie moderne"],
    );
    expect(r.rollbackEffectue).toBe(true);
    const poidsApres = cortex.exporterEtat().poidsUsage ?? {};
    // Les poids d'usage sont RESTAURÉS du snapshot, à l'incrément de
    // renforcement près de la sonde POST-rollback elle-même (vérifier le
    // rappel est un usage réel — +0,15) : sans restauration, l'écart serait
    // le cumul des sondes avant + après (+0,45).
    for (const [cle, poids] of Object.entries(poidsAvant)) {
      expect(poidsApres[cle] ?? poids).toBeLessThanOrEqual(poids + 0.16);
    }
  });

  it("A6 — prévention de l'oubli catastrophique : 3 cycles évalués, savoir antérieur intact", () => {
    const cortex = new CortexLangagierGen3();
    cortex.apprendre(
      [
        { motif: "Décris la chrématistique", reponse: "La chrématistique est l'étude de la richesse.", theme: "a6-sonde" },
        { motif: "Décris la xenologie moderne", reponse: "La xenologie moderne est l'étude des étrangers lointains.", theme: "a6-sonde" },
      ],
      { personnalisees: false },
    );
    const cycles: Array<{ motif: string; reponse: string; theme: string }> = [
      { motif: "Décris la ergologie", reponse: "La ergologie est l'étude du travail.", theme: "c1" },
      { motif: "Décris la dactylologie", reponse: "La dactylologie est l'étude des doigts.", theme: "c2" },
      { motif: "Décris la glossologie", reponse: "La glossologie est l'étude des langues.", theme: "c3" },
    ];
    let rollbacks = 0;
    for (const paire of cycles) {
      const r = apprendreSecurise(cortex, [paire], ["Décris la chrématistique", "Décris la xenologie moderne"]);
      if (r.rollbackEffectue) rollbacks += 1;
    }
    expect(rollbacks).toBe(0);
    expect(cortex.repondre("Décris la chrématistique")?.texte).toContain("richesse");
    expect(cortex.repondre("Décris la xenologie moderne")?.texte).toContain("lointains");
  });
});
