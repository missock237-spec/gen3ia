import { describe, expect, it } from "vitest";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { DOMAINES, paireDe, sondesDe } from "@/scripts/corpus-supervise-verrouille";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import {
  CRITERES_CERTIFICATION,
  entraînerEleve,
  partagerEnTrainEtTemoin,
  passerEpreuve,
  reunirBaseDeConnaissances,
} from "./entraineur-eleve";

/**
 * PREUVE QUE GEN3 ENTRAÎNE RÉELLEMENT UNE IA (demande utilisateur
 * 2026-12-10). Tout est réel : la base de connaissances est celle de gen3
 * (connaissances savantes du corpus verrouillé + corpus conversationnel +
 * paires enseignées par les utilisateurs), l'élève est une instance NEUVE du
 * cerveau langagier Gen3, l'entraînement est la plasticité réelle
 * (apprendre), et les épreuves passent par la MÊME machinerie de réponse que
 * le chat (construction). Aucun mock du cerveau, aucune réponse prétendue.
 */

describe("partage déterministe entraînement/témoin", () => {
  const base = DOMAINES.flatMap((d) => d.entrees.map((e) => ({ ...e, domaine: d.nom })));

  it("sépare en lots DISJOINTS (les témoins ne sont jamais entraînés)", () => {
    const { train, temoin } = partagerEnTrainEtTemoin(base, 7);
    expect(train.length + temoin.length).toBe(base.length);
    const vus = new Set(train.map((c) => c.x));
    for (const t of temoin) expect(vus.has(t.x)).toBe(false);
    expect(temoin.length).toBeGreaterThan(0);
  });

  it("est déterministe : même graine → même partage (épreuve reproductible)", () => {
    const a = partagerEnTrainEtTemoin(base, 42);
    const b = partagerEnTrainEtTemoin(base, 42);
    expect(a.temoin.map((c) => c.x)).toEqual(b.temoin.map((c) => c.x));
    const c = partagerEnTrainEtTemoin(base, 43);
    expect(c.temoin.map((x) => x.x)).not.toEqual(a.temoin.map((x) => x.x));
  });
});

describe("élève neuf — il ne sait RIEN avant l'entraînement", () => {
  it("échoue à une épreuve réelle tant que rien ne lui a été enseigné", () => {
    const premiere = DOMAINES[0]?.entrees[0];
    expect(premiere).toBeDefined();
    const sondes = [sondesDe(premiere!).rappel];
    const resultat = passerEpreuve([], sondes); // paires de l'élève : AUCUNE
    expect(resultat.taux).toBe(0);
    expect(resultat.reussites).toBe(0);
  });
});

describe("pipeline END-TO-END réel : gen3 entraîne une AUTRE IA", () => {
  it(
    "la base de connaissances réunie est la vraie (savant + conversationnel, non vide)",
    { timeout: 180_000 },
    async () => {
      const base = await reunirBaseDeConnaissances();
      expect(base.connaissances.length).toBeGreaterThanOrEqual(100);
      const noms = base.sources.map((s) => s.source).join(",");
      expect(noms).toContain("corpus-savant-verrouille");
      expect(noms).toContain("corpus-conversationnel");
      for (const s of base.sources) {
        if (s.source !== "paires-enseignees-utilisateurs") expect(s.volume).toBeGreaterThan(0);
      }
    },
  );

  it(
    "PREUVE COMPLÈTE : élève vierge échoue AVANT (0 %), réussit APRÈS le rappel ET la reformulation (questions jamais montrées), infère la déduction jamais enseignée, ignore les témoins, refuse les néologismes — verdict CERTIFIÉ cohérent avec les mesures",
    { timeout: 240_000 },
    async () => {
      // Isolation RÉELLE : gen3 ne s'entraîne PAS lui-même — son cortex vivant
      // doit avoir exactement le même nombre de paires avant et après.
      const runtime = getNeuralRuntime();
      const pairesGen3Avant = runtime.cortex.nbPaires;

      const rapport = await entraînerEleve({ graine: 7 });

      // 1. gen3 n'a pas bougé : c'est bien une AUTRE IA qui a été entraînée.
      expect(runtime.cortex.nbPaires).toBe(pairesGen3Avant);

      // 2. L'élève était vierge et l'entraînement a réellement inscrit des paires.
      expect(rapport.avant.taux).toBeLessThanOrEqual(CRITERES_CERTIFICATION.avantMax);
      expect(rapport.elevePaires).toBeGreaterThan(0);
      expect(rapport.conceptsEntrainement).toBeGreaterThan(0);
      expect(rapport.conceptsTemoin).toBeGreaterThan(0);

      // 3. Mesures réelles (seuils calibrés sur la réalité du 2026-12-10 :
      //    rappel 0,948 · reformulation 0,948 · déduction 0,911 · témoin 0,00).
      expect(rapport.rappel.taux).toBeGreaterThanOrEqual(CRITERES_CERTIFICATION.rappelMin);
      expect(rapport.reformulation.taux).toBeGreaterThanOrEqual(CRITERES_CERTIFICATION.reformulationMin);
      expect(rapport.deduction.taux).toBeGreaterThan(0); // inférence réelle démontrée
      expect(rapport.temoin.taux).toBeLessThanOrEqual(CRITERES_CERTIFICATION.temoinMax);
      expect(rapport.gain).toBeGreaterThanOrEqual(CRITERES_CERTIFICATION.gainMin);
      expect(rapport.refusInconnues.refusees).toBeGreaterThan(0); // refus honnête des néologismes

      // 4. Le verdict suit EXACTEMENT les mesures (jamais déclaratif).
      const certifieeAttendue =
        rapport.avant.taux <= CRITERES_CERTIFICATION.avantMax &&
        rapport.rappel.taux >= CRITERES_CERTIFICATION.rappelMin &&
        rapport.reformulation.taux >= CRITERES_CERTIFICATION.reformulationMin &&
        rapport.gain >= CRITERES_CERTIFICATION.gainMin &&
        rapport.temoin.taux <= CRITERES_CERTIFICATION.temoinMax;
      expect(rapport.certifiee).toBe(certifieeAttendue);
      expect(rapport.raison).toContain(certifieeAttendue ? "CERTIFIÉ" : "REFUSÉ");
    },
  );

  it(
    "l'entraînement est TRANSFÉRABLE : un élève entraîné répond à son savoir par la machinerie réelle (et ignore le non-enseigné)",
    { timeout: 180_000 },
    async () => {
      const { train, temoin } = partagerEnTrainEtTemoin(
        DOMAINES.flatMap((d) => d.entrees.map((e) => ({ ...e, domaine: d.nom }))),
        11,
      );
      const eleve = new CortexLangagierGen3();
      eleve.apprendre(train.slice(0, 60).map((e) => paireDe(e, e.domaine)), { pourMesure: true });
      const pairesEleve = eleve.pairesPourConstruction();
      expect(pairesEleve.length).toBeGreaterThan(0);

      // Question ENTRAÎNÉE : l'élève restitue la catégorie apprise.
      const connue = train[0];
      const sondesConnue = sondesDe(connue);
      const resultatConnue = passerEpreuve(pairesEleve, [sondesConnue.rappel]);
      expect(resultatConnue.reussites).toBe(1);

      // Question JAMAIS ENSEIGNÉE : l'élève ne prétend pas connaître.
      const inconnu = temoin[0];
      const resultatInconnu = passerEpreuve(pairesEleve, [
        { question: `Qu'est-ce que ${inconnu.ax === "" ? "" : `${inconnu.ax} `}${inconnu.x} ?`, attendu: inconnu.a1.split(" ").pop() ?? inconnu.a1 },
      ]);
      expect(resultatInconnu.reussites).toBe(0);
    },
  );
});
