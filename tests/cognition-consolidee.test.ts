/**
 * COGNITION CONSOLIDÉE — tests des modules 2, 3 et 5 du plan 2026 :
 *  · consensus multi-trajectoires (blackboard) ;
 *  · retour arrière avec sauvegarde d'état ;
 *  · distillation à double gate (contradiction bloquée, fait neuf accepté) ;
 *  · stabilité du proposeur sous bruit VSA.
 */
import { describe, expect, it } from "vitest";

import { creerBlackboard } from "@/lib/neural/cognition-etendue";
import {
  clonerBlackboard,
  _coherenceInterne,
  distillerAvecGateDouble,
  resoudreAvecConsensus,
  resoudreAvecRetourArriere,
  stabiliteClassementSousBruit,
} from "@/lib/neural/cognition-consolidee";
import { construireEspaceVSA } from "@/lib/neural/construction/vsa-creativite";
import { extraireVocabulaire } from "@/lib/neural/construction/extraction-construction";
import { poserSousBut, proposerCandidates } from "@/lib/neural/cognition-etendue";
// Corpus VERROUILLÉ restauré (d40c469) — les épreuves de ce banc sont
// calibrées sur ses faits (mitochondrie→centrale→énergie, phare→gardien→
// navires) et le gate de contradiction doit y retrouver la connaissance de
// base : le corpus adaptateur conversationnel ne l'énonce pas (85c47bc).
import { DOMAINES, paireDe } from "@/scripts/corpus-supervise-verrouille";

const CORPUS = DOMAINES.flatMap((d) => d.entrees.map((e) => paireDe(e, d.nom)));

describe("Module 3 — consensus multi-trajectoires", () => {
  it("la solution majoritaire gagne ; l'étape sans majorité est marquée", async () => {
    const bb = creerBlackboard();
    const espace = construireEspaceVSA(extraireVocabulaire(CORPUS));
    // Résolveur fiable ; résolveur bruité : correct à l'étape 1, vide à l'étape 2.
    const fiable = async (q: string) => (q.includes("mitochondrie") ? "La mitochondrie est une centrale." : "La centrale permet de fournir l'énergie.");
    const bruite = async (q: string) => (q.includes("mitochondrie") ? "La mitochondrie est une centrale." : "");
    const r = await resoudreAvecConsensus(bb, espace, [
      { id: "s1", texte: () => "Qu'est-ce que la mitochondrie ?" },
      { id: "s2", texte: () => "À quoi sert centrale ?" },
    ], [
      { nom: "fiable", resoudre: fiable },
      { nom: "bruite", resoudre: bruite },
    ]);
    console.log("CONSENSUS:", JSON.stringify(r.traces, null, 0));
    expect(r.traces[0].consensus).toBe(true);
    expect(r.traces[1].consensus).toBe(false); // le bruité a échoué → majorité impossible
    expect(r.reponseFinale).toContain("énergie"); // le premier résolveur poursuit
  });

  it("retour arrière : la première alternative cohérente est retenue, les échecs audités", async () => {
    const espace = construireEspaceVSA(extraireVocabulaire(CORPUS));
    let appel = 0;
    const resolveur = async () => {
      appel += 1;
      return appel === 1 ? "" : "Le gardien permet de guider les navires."; // 1re alternative vide
    };
    const r = await resoudreAvecRetourArriere(espace, [
      { id: "alt1", etapes: [{ id: "s1", texte: () => "Qu'est-ce que le phare ?" }] },
      { id: "alt2", etapes: [{ id: "s1", texte: () => "À quoi sert le phare ?" }] },
    ], resolveur, (rep) => rep.includes("navires"));
    console.log("RETOUR ARRIÈRE:", JSON.stringify({ alternativeRetenue: r.alternativeRetenue, audit: r.audit }));
    expect(r.alternativeRetenue).toBe(1);
    expect(r.audit).toEqual([{ alternative: 0, acceptee: false }, { alternative: 1, acceptee: true }]);
    expect(r.reponseFinale).toContain("navires");
  });

  it("le clonage du blackboard protège la sauvegarde d'état (mutation isolée)", () => {
    const bb = creerBlackboard();
    const espace = construireEspaceVSA(extraireVocabulaire(CORPUS));
    poserSousBut(bb, espace, "s1", "Qu'est-ce que l'ADN ?");
    const copie = clonerBlackboard(bb);
    copie.sousButs[0].texte = "CORROMPU";
    copie.sousButs[0].modulation[0] = 999;
    expect(bb.sousButs[0].texte).not.toBe("CORROMPU");
    expect(bb.sousButs[0].modulation[0]).not.toBe(999);
  });
});

describe("Module 5 — distillation à double gate", () => {
  it("bloque la contradiction avec le corpus, accepte le fait neuf cohérent", async () => {
    const enseignantMenteur = { nom: "test", repondre: async (_q: string) => ({ texte: "La mitochondrie est une voiture.", confiance: 0.9 }) };
    const r1 = await distillerAvecGateDouble(enseignantMenteur, ["Qu'est-ce que la mitochondrie ?"], CORPUS);
    console.log("DOUBLE GATE contradiction:", JSON.stringify(r1));
    expect(r1.valides).toHaveLength(0);
    expect(r1.rejets[0].raison).toContain("contradiction-corpus");

    const enseignantNeuf = { nom: "test", repondre: async (_q: string) => ({ texte: "L'hélium est un gaz noble utilisé dans les ballons.", confiance: 0.9 }) };
    const r2 = await distillerAvecGateDouble(enseignantNeuf, ["Qu'est-ce que l'hélium ?"], CORPUS);
    expect(r2.valides).toHaveLength(1); // fait neuf : pas de contradiction → ingéré
    expect(r2.rejets).toHaveLength(0);

    const enseignantFlou = { nom: "test", repondre: async () => ({ texte: "c'est compliqué", confiance: 0.4 }) };
    const r3 = await distillerAvecGateDouble(enseignantFlou, ["Qu'est-ce que la gravité ?"], CORPUS);
    expect(r3.valides).toHaveLength(0); // gate externe : confiance + fait extractable
  });
});

describe("Module 2 — proposeur : stabilité du classement sous bruit VSA", () => {
  it("mesure la rétention du top-1 et la corrélation d'ordre sous bruit", () => {
    const espace = construireEspaceVSA(extraireVocabulaire(CORPUS));
    const faits = [
      { sujet: "la mitochondrie", relation: "permet", cible: "l'énergie" },
      { sujet: "la mitochondrie", relation: "est", cible: "une centrale" },
      { sujet: "le gardien", relation: "permet", cible: "les navires" },
    ];
    const candidates = proposerCandidates(espace, "Qu'est-ce que la mitochondrie ?", faits);
    const verdict = stabiliteClassementSousBruit(espace, "Qu'est-ce que la mitochondrie ?", candidates, { replicas: 12, sigma: 0.08, graine: 11 });
    console.log("PROPOSEUR STABILITÉ:", JSON.stringify({ top1: candidates[0]?.texte, verdict }));
    expect(verdict.replicas).toBe(12);
    expect(verdict.retentionTop1).toBeGreaterThan(0);
    expect(verdict.correlationOrdre).toBeGreaterThan(0.5); // le classement résiste globalement
  });
});
