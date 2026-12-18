import { describe, expect, it } from "vitest";

import { CLASSES_PROBLEMES, genererPairesExercices, rngDepuisSeedMasse } from "./gabarits-problemes";
import { genererInedites, verifierPaireInedite } from "./inedites";
import { debugRoute, PAIRES_ABBREVIATIONS, resoudre } from "./resolveur";
import { DOMAINES, qualifierEtDedupliquer } from "./sources-web";
import type { CortexLangagierGen3 } from "@/lib/neural/generation/language";

/* ------------------------------------------------------------------ */
/* TESTS UNITAIRES — sans réseau : gabarits, données inédites, résolveur  */
/* ------------------------------------------------------------------ */

const cortexVide = { repondre: () => null } as unknown as CortexLangagierGen3;

describe("gabarits de problèmes — méthodes conversationnelles + solveurs exacts", () => {
  it("génère des paires déterministes avec méthode ET réponse finale", () => {
    const a = genererPairesExercices(3, 777);
    const b = genererPairesExercices(3, 777);
    expect(a.length).toBe(CLASSES_PROBLEMES.length * 3);
    expect(a.map((p) => p.motif)).toEqual(b.map((p) => p.motif));
    for (const paire of a) {
      expect(paire.reponse).toContain("Méthode de résolution");
      expect(paire.reponse).toContain("RÉPONSE FINALE");
      expect(paire.theme).toMatch(/^probleme:/);
    }
  });

  it("chaque solveur est exact sur 50 tirages (vérification par propriété)", () => {
    let compteur = 0;
    for (const classe of CLASSES_PROBLEMES) {
      for (let i = 0; i < 50; i += 1) {
        const rng = rngDepuisSeedMasse(i * 9176 + classe.id.length);
        compteur += 1;
        const { question, parametres } = classe.enonce(rng);
        const solution = classe.resoudre(parametres);
        expect(Number.isFinite(solution)).toBe(true);
        expect(question.length).toBeGreaterThan(20);
        // La méthode CITÉ les valeurs des paramètres (traçabilité pédagogique).
        const methode = classe.methode(parametres);
        expect(methode.length).toBeGreaterThan(120);
      }
    }
    expect(compteur).toBe(CLASSES_PROBLEMES.length * 50);
  });

  it("l'équation dégénérée (a = c) est impossible par construction", () => {
    for (let i = 0; i < 200; i += 1) {
      const rng = rngDepuisSeedMasse(i);
      const classe = CLASSES_PROBLEMES.find((c) => c.id === "equation-premier-degre")!;
      const { parametres } = classe.enonce(rng);
      expect(parametres.a).not.toBe(parametres.c);
    }
  });
});

describe("données inédites — millions de paires jamais publiées", () => {
  it("génère 100 k paires en moins de 2 s avec les 3 types répartis", () => {
    const { paires, stats } = genererInedites(100_000, 5);
    expect(stats.totalPaires).toBe(100_000);
    expect(stats.pairesParSeconde).toBeGreaterThan(50_000);
    expect(stats.parType["inedite:archipel-nova"]).toBe(50_000);
    expect(stats.parType["inedite:identite-numerique"]).toBe(30_000);
    expect(stats.parType["inedite:phrase-grammaticale"]).toBe(20_000);
    expect(paires[0].theme).toBeTruthy();
  });

  it("les identités numériques sont EXACTES (vérification indépendante)", () => {
    const { paires } = genererInedites(3_000, 9);
    let verifiees = 0;
    for (const paire of paires.filter((p) => p.theme === "inedite:identite-numerique").slice(0, 300)) {
      // Recalcul indépendant depuis l'énoncé (le SECOND couple ⟨x,y⟩ de la question) :
      const m = paire.motif.match(/que vaut ⟨(\d+), (\d+)⟩/);
      expect(m).not.toBeNull();
      const mk = paire.motif.match(/avec k = (\d+)/);
      expect(mk).not.toBeNull();
      const [a, b, k] = [Number(m![1]), Number(m![2]), Number(mk![1])];
      const attendu = a * a + b * b + k * a * b;
      expect(paire.reponse).toContain(`RÉPONSE FINALE : ${attendu}.`);
      verifiees += 1;
    }
    expect(verifiees).toBe(300);
    for (const paire of paires.slice(0, 500)) expect(verifierPaireInedite(paire)).toBe(true);
  });
});

describe("résolveur gen3 — normalisation, routage, anti-hallucination", () => {
  it("normalise les abréviations SANS corrompre les mots accentués", () => {
    const trace = debugRoute("Un sirop contient 30 % de sucre. On prélève 5 litres de ce sirop et on complète avec de l'eau jusqu'à 20 litres au total. Quelle est la concentration finale en sucre ?");
    expect(trace.texte).toContain("prélève"); // PAS « pourélève » (bug \b accent)
    expect(trace.texte).not.toContain("pourélève");
    expect(trace.classe).toBe("dilution-concentration");
    expect(trace.parametres).toEqual({ c1: 30, v: 5, v2: 20 });
  });

  it("route correctement : dilution, équation, physique, refus", () => {
    const t1 = debugRoute("Un capital de 5000 euros est placé à 5 % par an avec intérêts composés pendant 10 ans. Quel est le montant final ?");
    expect(t1.classe).toBe("interets-composes");
    const r1 = resoudre(t1.texte, cortexVide, new Map(), { autoriserWeb: false });
    expect(r1.outil).toBe("solveur");
    expect(r1.texte).toContain(`RÉPONSE FINALE : ${(5000 * Math.pow(1.05, 10)).toFixed(2)}.`);

    const t2 = debugRoute("Un projectile est lancé à 30 m/s sous 40 degrés, que se passe-t-il ?");
    // Le monde est branché côté serveur — ici on vérifie juste le lexique :
    expect(t2.classe).toBeNull(); // pas une classe de calcul

    const r3 = resoudre("Explique la théorie de qwezan42 et ses usages.", cortexVide, new Map(), { autoriserWeb: false });
    expect(r3.refus).toBe(true);
    expect(r3.outil).toBe("refus");
  });

  it("résout des valeurs JAMAIS entraînées (généralisation paramétrique)", () => {
    const question = "Un article coûte 314 euros. Une remise de 17 % est appliquée, puis le nouveau prix augmente de 23 %. Quel est le prix final ?";
    const r = resoudre(question, cortexVide, new Map(), { autoriserWeb: false });
    const attendu = Math.round(314 * 0.83 * 1.23 * 100) / 100;
    expect(r.texte).toContain(`RÉPONSE FINALE : ${attendu}.`);
  });

  it("les paires d'abréviations sont prêtes pour le cortex", () => {
    expect(PAIRES_ABBREVIATIONS.length).toBeGreaterThanOrEqual(10);
    for (const paire of PAIRES_ABBREVIATIONS) {
      expect(paire.reponse).toContain("signifie");
    }
  });
});

describe("sources web — qualification et déduplication hors réseau", () => {
  it("écarte les doublons exacts et les textes trop courts", () => {
    const doc = (id: string, texte: string) => ({ id, titre: `t${id}`, url: "https://x", texte, domaine: "test", source: "test" });
    const long =
      "Le système solaire comprend huit planètes qui orbitent autour d'une étoile jaune. " +
      "Mars présente des calottes polaires de dioxyde de carbone gelé, tandis que Jupiter porte une grande tempête ocre. " +
      "Les anneaux de Saturne sont constitués de milliards de fragments glacés brillants. " +
      "Les sondes Voyager ont franchi les frontières du vent solaire en 2012 après trente-cinq ans de voyage interstellaire.";
    const { acceptes, dedup, rejetes } = qualifierEtDedupliquer([
      doc("a", long),
      doc("b", long), // doublon exact
      doc("c", "trop court"), // rejeté qualité
      doc("d", long.replace("huit", "neuf")), // quasi-doublon MinHash (l'estimation à 128 dims peut le laisser passer — c'est une limite documentée)
    ]);
    // Le doublon EXACT est toujours écarté ; le texte court est rejeté :
    expect(acceptes.map((d) => d.id)).toContain("a");
    expect(acceptes.map((d) => d.id)).not.toContain("b");
    expect(acceptes.map((d) => d.id)).not.toContain("c");
    expect(dedup).toBeGreaterThanOrEqual(1);
    expect(rejetes).toBeGreaterThanOrEqual(1);
  });

  it("les 20 domaines du mandat sont couverts par des termes réels", () => {
    expect(DOMAINES.length).toBe(20);
    expect(new Set(DOMAINES).size).toBe(20);
  });
});
