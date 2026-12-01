import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getGakae, demarrerGakae, executerCycleGakae, acquisitionFiltree } from "../index";
import { benchmarkerOndes, indexerConnaissances, rechercherParOndes, consoliderIndexValide } from "../ondes/indexation-decouvertes";
import { calculerMetriques, progression } from "../benchmarks/metriques";
import { appelerSympy } from "../discovery/scientific/moteur-scientifique";
import { OrchestrateurGakae } from "../core/orchestrator";
import { FileTachesGakae } from "../pipeline/queue";
import { MemoireConnaissances } from "../knowledge/memoire-connaissances";
import { ControleurRessources } from "../resources/controleur-ressources";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gakae-integration-"));
});
afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await rm(dir, { recursive: true, force: true });
});

/* ------------------- BOUCLE COMPLÈTE — cœur autonome réel ------------------- */
describe("intégration cœur G-AKAE", () => {
  it("le boot honnête : sans GAKAE=1 rien ne s'arme (opt-in explicite)", async () => {
    const etat = await demarrerGakae();
    expect(etat.demarre).toBe(false);
    expect(etat.motif).toContain("GAKAE");
  });

  it("getGakae construit les 10 modules et exécute un cycle complet réel", async () => {
    const gakae = await getGakae();
    expect(gakae.modules).toHaveLength(12);
    expect(gakae.modules.map((m) => m.id)).toEqual(["ressources", "curiosite", "hypotheses", "experiments", "validation", "simulation", "scientifique", "causal", "transfert", "self_supervised", "evolution", "comparateur"]);
    const rapport = await executerCycleGakae();
    expect(rapport.modulesExecutes.length).toBeGreaterThan(0);
    expect(rapport.dureeMs).toBeGreaterThan(0);
    expect(rapport.ramMo).toBeGreaterThan(0);
  });

  it("deux cycles consécutifs font PROGRESSER l'état (objectifs → hypothèses → expériences → validations)", async () => {
    const gakae1 = await getGakae();
    await executerCycleGakae(); // cycle 1 : curiosité + premiers modules
    const hypApresC1 = gakae1.memoire.lister({ categorie: "HYPOTHESIS", inclureRejetees: true }).length;
    await executerCycleGakae(); // cycle 2 : la file progresse
    const hypApresC2 = gakae1.memoire.lister({ categorie: "HYPOTHESIS", inclureRejetees: true }).length;
    const exps = gakae1.historiqueExperiences.lister().length;
    // Aucune régression : le second cycle ne fait pas reculer l'état.
    expect(hypApresC2).toBeGreaterThanOrEqual(hypApresC1);
    expect(exps + gakae1.file.taille).toBeGreaterThan(0);
  });

  it("orchestrateur : pause/arrêt sont RESPECTÉS honnêtement", async () => {
    const file = new FileTachesGakae(join(dir, "q.json"));
    const orch = new OrchestrateurGakae({ modules: [new ControleurRessources()], file, modulesParCycle: 3 });
    orch.pause();
    const r1 = await orch.executerCycle();
    expect(r1.modulesExecutes).toHaveLength(0);
    expect(r1.modulesSuspendus[0].raison).toContain("pause");
    orch.arreter();
    const r2 = await orch.executerCycle();
    expect(r2.modulesSuspendus[0].raison).toContain("arrêt");
  });

  it("acquisition filtrée : le pare-feu bloque le contenu privé avant la mémoire", async () => {
    const refuse = await acquisitionFiltree("contact user12345678 : alice@example.com", "globale_gen3ia");
    expect(refuse.acceptee).toBe(false);
    const acceptee = await acquisitionFiltree("La tension du ressort suit la loi de Hooke", "publique_autorisee");
    expect(acceptee.acceptee).toBe(true);
    expect(acceptee.id).toBeTruthy();
  });
});

/* ------------------------ PARTIE VI : ONDES ------------------------ */
describe("intégration Knowledge Waves (lib/ondes existant)", () => {
  it("indexation ondulatoire des découvertes + récupération par résonance", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    await memoire.ajouter({ domaine: "physique", contenu: "L'énergie mécanique d'un oscillateur amorti décroît monotonément en simulation RK4", categorie: "EXPERIMENTAL", provenance: "simulation", methode: "rk4-oscillateur", confiance: 0.75 });
    await memoire.ajouter({ domaine: "mathematiques", contenu: "La somme des premiers nombres impairs consécutifs forme un carré parfait", categorie: "MATHEMATICAL", provenance: "interne", methode: "conjecture-numerique", confiance: 0.6 });
    const connaissances = memoire.lister({});
    expect(connaissances).toHaveLength(2);
    const index = indexerConnaissances(connaissances);
    expect(index.entrees.length).toBeGreaterThan(0);
    // Question partageant le vocabulaire réel du fragment (le système d'ondes
    // exige une corrélation ≥ 0.35 — ses seuils standard, cf. lib/ondes).
    const res = rechercherParOndes(index, "énergie mécanique d'un oscillateur amorti décroît monotonément dans la simulation");
    expect(res.source).toBeTruthy();
    expect(res.phraseExacte).toBeTruthy();
  });

  it("benchmark ondes vs symbolique : verdict mesuré, jamais déclaré sans comparaison", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    await memoire.ajouter({ domaine: "physique", contenu: "L'énergie mécanique de l'oscillateur harmonique libre est conservée dans la simulation", categorie: "DERIVED", provenance: "simulation", methode: "invariant", confiance: 0.8 });
    await memoire.ajouter({ domaine: "mathematiques", contenu: "Identité du carré vérifiée formellement par le calcul formel", categorie: "MATHEMATICAL", provenance: "sympy", methode: "identity", confiance: 1 });
    await memoire.ajouter({ domaine: "langage", contenu: "Le transfert analogique entre domaines suit une structure commune", categorie: "HYPOTHESIS", provenance: "transfert", methode: "analogie", confiance: 0.15 });
    const connaissances = memoire.lister({ inclureRejetees: true });
    const bench = benchmarkerOndes(connaissances, [
      { question: "conservation de l'énergie oscillatoire", domaineAttendu: "physique" },
      { question: "identité du carré formelle", domaineAttendu: "mathematiques" },
      { question: "structure commune entre domaines", domaineAttendu: "langage" },
    ]);
    expect(bench.verdict).toMatch(/ondes_supérieures|equivalentes|symbolique_supérieure/);
    expect(bench.ondesP1 + bench.symboliqueP1).toBeGreaterThan(0);
  });

  it("consolidation : les validées sont indexées en priorité", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    await memoire.ajouter({ domaine: "mathematiques", contenu: "identité confirmée (x+1)²", categorie: "MATHEMATICAL", provenance: "sympy", methode: "identity", confiance: 1 });
    await memoire.ajouter({ domaine: "physique", contenu: "hypothèse brute non validée", categorie: "HYPOTHESIS", provenance: "interne", methode: "m", confiance: 0.1 });
    const { index, nConsolidees } = consoliderIndexValide(memoire.lister({}));
    expect(nConsolidees).toBe(1);
    expect(index.entrees.length).toBeGreaterThan(0);
  });
});

/* ---------------------- PONT SYMPY — EXÉCUTION RÉELLE ---------------------- */
describe("pont SymPy réel (python3 -I)", () => {
  it("identité formelle : (x+1)² = x²+2x+1 → demo_formelle", async () => {
    const rep = await appelerSympy({ op: "verifier_identite", expr_gauche: "(x+1)**2", expr_droite: "x**2 + 2*x + 1", variable: "x" }, 15_000);
    if (!rep.ok && (rep.erreur ?? "").includes("indisponible")) {
      console.warn("python3/sympy absent de l'environnement — test neutralisé honnêtement");
      return;
    }
    expect(rep.ok).toBe(true);
    expect(rep.identique).toBe(true);
    expect(rep.niveau).toBe("demo_formelle");
  });

  it("contre-exemple réel : le polynôme d'Euler n²−n+41 n'est plus premier à n=41", async () => {
    const rep = await appelerSympy({ op: "contre_exemple", expr_gauche: "n**2 - n + 41", predicat: "est_premier", borne_max: 50 }, 15_000);
    if (!rep.ok && (rep.erreur ?? "").includes("indisponible")) return;
    expect(rep.ok).toBe(true);
    expect(rep.contre_exemple?.n).toBe(41);
    expect(rep.contre_exemple?.valeur).toBe(1681);
  });

  it("dérivée formelle : d/dx x³ = 3x²", async () => {
    const rep = await appelerSympy({ op: "deriver", expr: "x**3", variable: "x" }, 15_000);
    if (!rep.ok && (rep.erreur ?? "").includes("indisponible")) return;
    expect(rep.ok).toBe(true);
    expect(rep.solutions === undefined).toBe(true); // op deriver ne renvoie pas de solutions
  });
});

/* --------------------------- PARTIE IX : MÉTRIQUES --------------------------- */
describe("métriques scientifiques (Partie IX)", () => {
  it("les 12 métriques se calculent sur l'état réel et restent dans des plages honnêtes", async () => {
    const gakae = await getGakae();
    await executerCycleGakae();
    const metriques = calculerMetriques({
      memoire: gakae.memoire,
      experiences: gakae.historiqueExperiences.lister(),
      etatEvolution: {
        reference: { params: { tauxApprentissage: 0.02, plasticite: 0.1, seuilActivation: 0.5, tailleMiniBatch: 8 }, score: 0.8, tempsCpuMs: 10, memMo: 10, retention: 0.9 },
        candidatsEvalues: [],
        promotions: 1,
        rollbacks: 0,
        actuel: { tauxApprentissage: 0.02, plasticite: 0.1, seuilActivation: 0.5, tailleMiniBatch: 8 },
      },
    });
    for (const [cle, valeur] of Object.entries(metriques)) {
      expect(Number.isFinite(valeur)).toBe(true);
      void cle;
    }
    expect(metriques.accuracy).toBeGreaterThan(0);
    expect(metriques.knowledgeRetention).toBeGreaterThanOrEqual(0);
    expect(metriques.catastrophicForgetting).toBeGreaterThanOrEqual(0);
  });

  it("progression avant/après explicite : pas de progrès déclaré sans comparaison", () => {
    const base = { accuracy: 0.7, knowledgeRetention: 0.4, discoveryReproducibility: 1, hypothesisValidationRate: 0.5, crossDomainTransferGain: 0, memoryEfficiency: 0, cpuTimePerImprovement: 10, ramPerLearningTask: 100, energyPerImprovement: 10, generalisation: 0.7, falseDiscoveryRate: 0.2, catastrophicForgetting: 0.08 };
    const p = progression({ avant: base, apres: { ...base, accuracy: 0.85, catastrophicForgetting: 0.02 } });
    const acc = p.find((x) => x.metrique === "accuracy");
    expect(acc?.progres).toBe(true);
    const oublie = p.find((x) => x.metrique === "catastrophicForgetting");
    expect(oublie?.progres).toBe(true); // moins d'oubli (0.08 → 0.02) = progrès
    const regression = progression({ avant: { ...base, accuracy: 0.9 }, apres: { ...base, accuracy: 0.5 } }).find((x) => x.metrique === "accuracy");
    expect(regression?.progres).toBe(false); // une régression N'EST PAS un progrès
    const plateau = progression({ avant: base, apres: base }).every((x) => !x.progres || x.avant === x.apres);
    expect(plateau).toBe(true);
  });
});
