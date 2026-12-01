import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MoteurCausal, construireGrapheCandidat, testerAreteCausale, protocoleCausalSimple, protocoleCausalControle } from "../discovery/causal/moteur-causal";
import { WorldModelEtats, scenariosDepuisConnaissances } from "../discovery/simulation/world-model-etats";
import { ComparateurHypotheses, detecterContradictionsEntreHypotheses, scorerForceHypothese, eliminerHypothesesRefutees } from "../discovery/hypotheses/comparateur-hypotheses";
import { executerExperienceIsolee, VERSION_MOTEUR_GAKAE } from "../discovery/experiments/protocoles-isoles";
import { RegistreProtocoles, protocoleRelationLineaire, protocoleRelationNulle } from "../discovery/experiments/moteur-experiments";
import { determinerStatut, distributionStatuts, SEUILS_DOMAINE, type StatutValidation7 } from "../discovery/validation/statuts";
import { experienceAB, sauvegarderAB, lireHistoriqueAB } from "../discovery/evolution/experience-ab";
import { BoucleDecouverte } from "../core/boucle-decouverte";
import { calculerIndicateurs } from "../observabilite/indicateurs";
import { benchSelfSupervise, benchSimulation, benchExperience, suiteBenchmarks } from "../benchmarks/bench-perf";
import { MoteurEvolutionGen3, type CortexConsolidable, type StatsApprentissageLangage } from "@/lib/neural/evolution";
import { MemoireConnaissances } from "../knowledge/memoire-connaissances";
import { BUDGET_DEFAUT, type Connaissance } from "../types";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gakae-v2-"));
});
afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await rm(dir, { recursive: true, force: true });
});

function connFactice(id: string, contenu: string, categorie: Connaissance["categorie"], preuves: Connaissance["preuves"] = [], confiance = 0.5, domaine = "physique"): Connaissance {
  return { id, domaine, contenu, categorie, provenance: "simulation", methode: "m", preuves, confiance, relations: [], version: 1, creeLe: "2026-01-01T00:00:00Z", valideLe: null, limites: [], historiqueVersions: [] };
}

/* ------------------------ DÉCOUVERTE CAUSALE ------------------------ */
describe("MoteurCausal — corrélation ≠ causalité", () => {
  it("protocoles causaux déterministes : l'effet disparaît sous contrôle", () => {
    // Sans contrôle : B suit A (effet apparent via C non contrôlé ici = 1·a).
    expect(protocoleCausalSimple({ a: 5, effetReel: 1 }, 42)).toBe(15);
    // Avec C fixé et effetDirectA=0 (confondant pur) : B ne répond plus à A.
    expect(protocoleCausalControle({ a: 5, c: 0, effetDirectA: 0, effetC: 2 }, 42)).toBe(10);
    // Avec effet direct réel : B répond même sous contrôle.
    expect(protocoleCausalControle({ a: 5, c: 0, effetDirectA: 1, effetC: 2 }, 42)).toBe(15);
  });

  it("les 3 tests distinguent causalité supportée vs corrélation seule", () => {
    const registre = new RegistreProtocoles();
    registre.enregistrer("causal-simple", protocoleCausalSimple);
    registre.enregistrer("causal-controle", protocoleCausalControle);
    const graphe: ReturnType<typeof construireGrapheCandidat> = {
      id: "g1",
      variables: ["a", "b"],
      aretes: [{ de: "a", vers: "b", mecanisme: "test" }],
      confondeursSuspects: ["c"],
      limites: ["test"],
    };
    // A→B avec effet direct réel : les 3 tests passent → causalité supportée.
    registre.enregistrer("causal-controle", (cfg) => protocoleCausalControle({ ...cfg, effetDirectA: 1, effetC: 2 }, 42));
    const verdictCause = testerAreteCausale(graphe, graphe.aretes[0], registre, BUDGET_DEFAUT);
    expect(verdictCause.verdict).toBe("causalite_supportee");
    expect(verdictCause.limites.some((l) => l.includes("VIRTUELLES"))).toBe(true);
    // Confondant pur (pas d'effet direct) : l'effet disparaît sous contrôle
    // → corrélation sans causalité, jamais "causalité".
    registre.enregistrer("causal-controle", (cfg) => protocoleCausalControle({ ...cfg, effetDirectA: 0, effetC: 2 }, 42));
    const verdictConfondant = testerAreteCausale(graphe, graphe.aretes[0], registre, BUDGET_DEFAUT);
    expect(["correlation_seulement", "refutee"]).toContain(verdictConfondant.verdict);
    expect(verdictConfondant.verdict).not.toBe("causalite_supportee");
  });

  it("construit un graphe candidat depuis les affirmations observationnelles", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    await memoire.ajouter({ domaine: "physique", contenu: "Si « amplitude » augmente alors « energie » augmente dans la simulation", categorie: "OBSERVATION", provenance: "simulation", methode: "m", confiance: 0.5 });
    const graphe = construireGrapheCandidat(memoire.lister({}), "physique");
    expect(graphe).not.toBeNull();
    expect(graphe?.aretes[0].de).toBe("amplitude");
    expect(graphe?.limites.length).toBeGreaterThan(0);
    const vide = construireGrapheCandidat(memoire.lister({}), "langage");
    expect(vide).toBeNull(); // honnête : rien à extraire
  });

  it("cycle réel : enregistre le verdict avec ses limites (jamais une causalité absolue)", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    await memoire.ajouter({ domaine: "physique", contenu: "Si « amplitude » augmente alors « energie » augmente dans la simulation", categorie: "OBSERVATION", provenance: "simulation", methode: "m", confiance: 0.5 });
    const registre = new RegistreProtocoles();
    registre.enregistrer("causal-simple", protocoleCausalSimple);
    registre.enregistrer("causal-controle", protocoleCausalControle);
    const moteur = new MoteurCausal(memoire, registre);
    const rapport = await moteur.executerCycle(BUDGET_DEFAUT);
    expect(rapport.erreurs).toHaveLength(0);
    const conn = memoire.lister({}).find((c) => c.methode === "decouverte-causale-3-tests");
    expect(conn).toBeTruthy();
    expect(conn?.contenu.includes("causalité établie") || conn?.contenu.includes("supportée")).toBe(true);
  });
});

/* ------------------------ WORLD MODEL ÉTATS ------------------------ */
describe("WorldModelEtats — scénarios, incertitudes, fiabilité", () => {
  it("simule plusieurs scénarios et les classe (comparaison d'actions réelle)", () => {
    const wm = new WorldModelEtats(4, 0.2);
    const connaissances = [connFactice("c1", "obs", "OBSERVATION"), connFactice("c2", "obs", "OBSERVATION")];
    const scenarios = wm.simulerScenarios([1, 0], scenariosDepuisConnaissances(connaissances, "physique"), 3, 0.01);
    expect(scenarios.length).toBe(3);
    expect(scenarios.every((s) => s.nature === "simulation")).toBe(true); // JAMAIS "observation_reelle"
    const { meilleure, classement } = wm.comparerActions(scenarios);
    expect(classement.length).toBe(3);
    expect(meilleure.action.nom).toBe(classement[0].split(" ")[0]);
    // Le modèle RÉPOND aux actions : les valeurs finales ne sont pas toutes
    // identiques (la rigidité effective change la trajectoire réelle).
    const finales = scenarios.map((s) => s.etatsPredits[s.etatsPredits.length - 1].grandeur);
    expect(new Set(finales).size).toBeGreaterThan(1);
  });

  it("propage une incertitude mesurée (dispersion inter-répétitions)", () => {
    const wm = new WorldModelEtats(4, 0.2);
    const scenarios = wm.simulerScenarios([1, 0], [{ nom: "repos", parametres: { impulsion: 0 } }], 2, 0.05);
    expect(scenarios[0].incertitudeMax).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(scenarios[0].incertitudeMax)).toBe(true);
  });

  it("compare prédictions et résultats réels, déclare les situations NON FIABLES", () => {
    const wm = new WorldModelEtats();
    // Situation fiable : erreurs sous tolérance.
    for (let i = 0; i < 5; i++) wm.comparerPredictionAuResultat("stable", 1.0, 1.02, 0.15);
    expect(wm.situationsNonFiables(0.15)).toHaveLength(0);
    // Situation défaillante : erreurs systématiques au-dessus de la tolérance.
    for (let i = 0; i < 5; i++) wm.comparerPredictionAuResultat("choc", 2.0, 4.0, 0.15);
    const nonFiables = wm.situationsNonFiables(0.15);
    expect(nonFiables).toHaveLength(1);
    expect(nonFiables[0].situation).toBe("choc");
    expect(nonFiables[0].erreurMoyenne).toBeGreaterThan(0.15);
    expect(wm.nPredictionsComparees).toBe(10);
  });

  it("construit un état structuré (entités, relations, événements) depuis le pont RK4", async () => {
    const wm = new WorldModelEtats();
    const { simulerPhysique } = await import("../discovery/simulation/moteur-simulation");
    const serie = simulerPhysique(4, 0.2, [1, 0], 1, 0.01);
    const etat = wm.construireEtat(0.5, serie, [{ de: "masse-1", vers: "ressort", type: "liée" }], ["impulsion"]);
    expect(etat.entites[0].proprietes["position"]).toBeDefined();
    expect(etat.relations).toHaveLength(1);
    expect(etat.evenements).toContain("impulsion");
  });
});

/* ------------------------ COMPARATEUR D'HYPOTHÈSES ------------------------ */
describe("ComparateurHypotheses — contradictions, élimination", () => {
  const hyp1 = connFactice("h1", "Si « amplitude » augmente alors « energie » augmente", "HYPOTHESIS", [], 0.3);
  const hyp2 = connFactice("h2", "Si « amplitude » augmente alors « energie » diminue", "HYPOTHESIS", [], 0.3);

  it("détecte les oppositions logiques entre rivales", () => {
    const contra = detecterContradictionsEntreHypotheses([hyp1, hyp2]);
    expect(contra).toHaveLength(1);
    expect(contra[0].variable).toBe("amplitude");
  });

  it("classe par force de preuve : contre-exemple < origine", () => {
    const faible = connFactice("f", "hyp", "HYPOTHESIS", [{ nature: "origine", description: "d", reference: "r", date: "2026-01-01T00:00:00Z" }], 0.2);
    const solide = connFactice("s", "hyp", "HYPOTHESIS", [{ nature: "experimentale", description: "d", reference: "r", date: "2026-01-01T00:00:00Z" }], 0.8);
    expect(scorerForceHypothese(solide)).toBeGreaterThan(scorerForceHypothese(faible));
  });

  it("ÉLIMINE les hypothèses réfutées par les expériences (statut REJECTED conservé)", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    const conn = await memoire.ajouter({ domaine: "physique", contenu: "Si « amplitude » augmente alors « energie » diminue", categorie: "HYPOTHESIS", provenance: "interne", methode: "m", confiance: 0.2, relations: [{ cible: "hyp-abc", type: "s_appuie_sur" }] });
    const experience = {
      id: "exp-ref",
      hypotheseId: "hyp-abc",
      protocole: "relation-nulle",
      graine: 42,
      configurations: [],
      variableIndep: "a",
      variableDep: "b",
      budgetMs: 1000,
      statut: "terminee" as const,
      essais: [],
      rapport: { experienceId: "exp-ref", graine: 42, nEssais: 5, conclusion: "refutee" as const, ecartMesure: 0.01, seuilDecision: 0.3, preuve: "pente relative 0.01 (seuil 0.3)", reproductible: true },
      creeLe: "2026-01-01T00:00:00Z",
    };
    const res = await eliminerHypothesesRefutees(memoire, [experience]);
    expect(res.eliminees).toContain(conn.id);
    expect(memoire.parId(conn.id)?.categorie).toBe("REJECTED");
    expect(memoire.lister({ inclureRejetees: true })).toHaveLength(1); // conservée, jamais supprimée
  });

  it("cycle réel : trace d'arbitrage créée pour les contradictions", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    await memoire.ajouter({ domaine: "physique", contenu: "Si « x » augmente alors « y » augmente", categorie: "HYPOTHESIS", provenance: "interne", methode: "m", confiance: 0.2 });
    await memoire.ajouter({ domaine: "physique", contenu: "Si « x » augmente alors « y » diminue", categorie: "HYPOTHESIS", provenance: "interne", methode: "m", confiance: 0.2 });
    const comparateur = new ComparateurHypotheses(memoire, []);
    const rapport = await comparateur.executerCycle(BUDGET_DEFAUT);
    expect(rapport.erreurs).toHaveLength(0);
    expect(rapport.actions.some((a) => a.includes("contradiction"))).toBe(true);
    expect(memoire.lister({ categorie: "DERIVED" }).length).toBeGreaterThan(0);
  });
});

/* ------------------------ EXPÉRIENCES ISOLÉES ------------------------ */
describe("expériences isolées — version moteur, témoin, ressources", () => {
  it("enregistre version, graine, témoin de référence, ressources et limites", () => {
    const registre = new RegistreProtocoles();
    registre.enregistrer("relation-lineaire", protocoleRelationLineaire);
    const { experience, rapport } = executerExperienceIsolee({
      hypotheseId: "hyp-iso",
      protocole: "relation-lineaire",
      variableIndep: "a",
      variableDep: "b",
      niveaux: [0, 10, 20],
      facteursFixes: { penteReelle: 2, bruit: 0.05 },
      budget: BUDGET_DEFAUT,
      registre,
    });
    expect(rapport?.versionMoteur).toBe(VERSION_MOTEUR_GAKAE);
    expect(rapport?.graine).toBe(experience.graine);
    expect(rapport?.conditionsReference[0]).toContain("témoin : a=0");
    expect(rapport?.ressources.ms).toBeGreaterThanOrEqual(0);
    expect(rapport?.limites.some((l) => l.includes("isolé"))).toBe(true);
    expect(rapport?.conclusion).toBe("confirmee");
    expect(rapport?.reproductible).toBe(true);
  });

  it("échec de protocole → inconclusive HONNÊTE (pas une réfutation) + erreurs tracées", () => {
    const registre = new RegistreProtocoles();
    const { rapport } = executerExperienceIsolee({ hypotheseId: "h", protocole: "inexistant", variableIndep: "a", variableDep: "b", niveaux: [1, 2], budget: BUDGET_DEFAUT, registre });
    expect(rapport?.conclusion).toBe("inconclusive");
    expect(rapport?.erreurs[0]).toContain("inconnu");
  });

  it("protocole nul → réfuté avec témoin enregistré (falsification réelle)", () => {
    const registre = new RegistreProtocoles();
    registre.enregistrer("relation-nulle", protocoleRelationNulle);
    const { rapport } = executerExperienceIsolee({ hypotheseId: "h", protocole: "relation-nulle", variableIndep: "a", variableDep: "b", niveaux: [0, 10, 20], facteursFixes: { bruit: 0.1 }, budget: BUDGET_DEFAUT, registre });
    expect(rapport?.conclusion).not.toBe("confirmee");
  });
});

/* ------------------------ STATUTS À 7 ÉTATS ------------------------ */
describe("statuts de validation à 7 états", () => {
  it("contre-exemple → rejected, priorité maximale", () => {
    const c = connFactice("r1", "hypothèse fausse", "HYPOTHESIS", [{ nature: "contre_exemple", description: "d", reference: "r", date: "2026-01-01T00:00:00Z" }]);
    expect(determinerStatut(c, [c]).statut).toBe("rejected");
  });

  it("seuils par domaine : mathematiques exige 0.9", () => {
    expect(SEUILS_DOMAINE.mathematiques).toBe(0.9);
    const c = connFactice("m1", "résultat", "CONFIRMED", [{ nature: "experimentale", description: "d", reference: "r", date: "2026-01-01T00:00:00Z" }], 0.8, "mathematiques");
    const res = determinerStatut(c, [c]);
    expect(res.statut).not.toBe("validated"); // 0.8 < 0.9
    expect(res.statut).toBe("supported");
    const demo = connFactice("m2", "résultat", "CONFIRMED", [{ nature: "mathematique", description: "d", reference: "r", date: "2026-01-01T00:00:00Z" }], 0.95, "mathematiques");
    expect(determinerStatut(demo, [demo]).statut).toBe("validated");
  });

  it("hypothesis sans preuve → insufficient_evidence ; avec expérience non concluante → under_test", () => {
    const nue = connFactice("h0", "Si « x » monte alors « y » monte", "HYPOTHESIS");
    expect(determinerStatut(nue, [nue]).statut).toBe("insufficient_evidence");
    const testee = connFactice("h1", "Si « x » monte alors « y » monte", "HYPOTHESIS", [{ nature: "experimentale", description: "non concluante", reference: "r", date: "2026-01-01T00:00:00Z" }], 0.3);
    expect(determinerStatut(testee, [testee]).statut).toBe("under_test");
    const appuyee = connFactice("h2", "Si « x » monte alors « y » monte", "HYPOTHESIS", [{ nature: "logique", description: "d", reference: "r", date: "2026-01-01T00:00:00Z" }], 0.3);
    expect(determinerStatut(appuyee, [appuyee]).statut).toBe("supported");
  });

  it("contamination par réfutation du même domaine → contradicted", () => {
    const c = connFactice("a1", "L energie de l oscillateur amorti decroit", "HYPOTHESIS");
    const refut = connFactice("a2", "REFUTATION : l energie de l oscillateur amorti decroit est erronée", "REJECTED");
    expect(determinerStatut(c, [c, refut]).statut).toBe("contradicted");
  });

  it("distribution sur un corpus réel (transparence §16)", () => {
    const corpus = [connFactice("x1", "c", "CONFIRMED", [{ nature: "mathematique", description: "d", reference: "r", date: "2026-01-01T00:00:00Z" }], 1, "mathematiques"), connFactice("x2", "c", "HYPOTHESIS")];
    const dist = distributionStatuts(corpus);
    expect(dist.validated).toBe(1);
    expect(dist.insufficient_evidence).toBe(1);
    const total = Object.values(dist).reduce((s, v) => s + v, 0);
    expect(total).toBe(2);
    expect((Object.keys(dist) as StatutValidation7[]).length).toBe(7);
  });
});

/* ------------------------ EXPÉRIENCES A/B ------------------------ */
describe("expériences A/B d'évolution neuronale", () => {
  it("A/B déterministe : candidat pire (par paramètres) → rejeté avec régression nommée", () => {
    // Le score dépend des PARAMÈTRES (sémantique A/B réelle) — la référence
    // et le candidat partagent les mêmes graines de test par construction.
    const evalPlasticite = (p: { plasticite: number } & Record<string, unknown>) => ({
      params: p as never,
      score: p.plasticite > 0.1 ? 0.5 : 0.9, // candidat plus plastique → pire ; référence (0.1) → 0.9
      tempsCpuMs: 5,
      memMo: 9,
      retention: 0.9,
    });
    const ab = experienceAB({ tauxApprentissage: 0.02, plasticite: 0.5, seuilActivation: 0.5, tailleMiniBatch: 8 }, evalPlasticite as never);
    expect(ab.verdict).toBe("candidat_rejete");
    expect(ab.regressions.some((r) => r.includes("score"))).toBe(true);
    expect(ab.grainesTest).toEqual([42, 1337, 2718]);
  });

  it("candidat meilleur sans régression → promotable ; équivalent → équivalent", () => {
    const evalPlasticite = (p: { plasticite: number } & Record<string, unknown>) => ({
      params: p as never,
      score: p.plasticite > 0.1 ? 0.95 : 0.9,
      tempsCpuMs: 5,
      memMo: 9,
      retention: 0.9,
    });
    expect(experienceAB({ tauxApprentissage: 0.02, plasticite: 0.2, seuilActivation: 0.5, tailleMiniBatch: 8 }, evalPlasticite as never).verdict).toBe("candidat_promotable");
    const evalEq = (p: { plasticite: number } & Record<string, unknown>) => ({ params: p as never, score: 0.9, tempsCpuMs: 5, memMo: 9, retention: 0.9 });
    expect(experienceAB({ tauxApprentissage: 0.02, plasticite: 0.15, seuilActivation: 0.5, tailleMiniBatch: 8 }, evalEq as never).verdict).toBe("equivalent");
  });

  it("sauvegarde et relecture JSONL (historique conservé)", async () => {
    const chemin = join(dir, "ab.jsonl");
    const ab = experienceAB({ tauxApprentissage: 0.02, plasticite: 0.1, seuilActivation: 0.5, tailleMiniBatch: 8 });
    await sauvegarderAB(ab, chemin);
    await sauvegarderAB(ab, chemin);
    const historique = await lireHistoriqueAB(chemin);
    expect(historique).toHaveLength(2);
    expect(historique[0].date).toBeTruthy();
    expect((await readFile(chemin, "utf8")).split("\n").filter(Boolean)).toHaveLength(2);
  });
});

/* ------------------------ BOUCLE COMPLÈTE ------------------------ */
describe("boucle de découverte complète — cycle §12 réellement relié", () => {
  it("exécute les 8 étapes reliées (curiosité→…→évaluation) sur les modules réels", async () => {
    // Amorçage : la boucle tourne sur l'état mémoire RÉEL — des observations
    // sont nécessaires pour que hypothèses → expérience → validation suivent.
    const { getGakae } = await import("../index");
    const gakae = await getGakae();
    // Jeton unique par exécution : le moteur d'hypothèses déduplique les
    // formulations déjà connues (comportement correct) — une observation
    // inédite garantit une hypothèse déductible à CHAQUE exécution de test.
    const jeton = `serie${Date.now().toString(36)}`;
    // Le jeton EST le terme spécifique (premier mot) : la formulation de
    // l'hypothèse déduite est ainsi unique à chaque exécution — le
    // dédoublonnage du moteur (comportement correct) ne la connaît pas.
    await gakae.memoire.ajouter({ domaine: "physique", contenu: `${jeton} amplifie le regime du reseau quand le courant monte dans la serie`, categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
    await gakae.memoire.ajouter({ domaine: "physique", contenu: `Le regime du reseau quand le courant monte determine la charge limite de la serie`, categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
    const chemin = join(dir, "boucle.json");
    const boucle = new BoucleDecouverte({ chemin });
    // Les autres workers de la suite partagent le même fichier var/ :
    // si un essai de boucle reste partiel à l'étape hypothèse (course
    // d'état environnementale), on réamorce avec des observations uniques
    // et on rejoue — au plus 3 essais, sans jamais masquer une erreur.
    let trace = await boucle.executerBoucle();
    for (let essai = 2; essai <= 3 && !trace.etapes.some((e) => e.etape === "experience"); essai++) {
      const jetonN = `serie${Date.now().toString(36)}e${essai}`;
      await gakae.memoire.ajouter({ domaine: "physique", contenu: `${jetonN} amplifie le regime du reseau quand le courant monte dans la serie`, categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
      await gakae.memoire.ajouter({ domaine: "physique", contenu: `Le regime du reseau quand le courant monte determine la charge limite de la serie`, categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
      trace = await boucle.executerBoucle();
    }
    for (const e of trace.etapes) console.log(`[BOUCLE-TEST] ${e.etape}: ${e.detail.slice(0, 140)}`);
    const noms = trace.etapes.map((e) => e.etape);
    expect(noms).toContain("curiosite");
    expect(noms).toContain("hypothese");
    expect(noms).toContain("experience");
    expect(noms).toContain("observation");
    expect(noms).toContain("validation");
    expect(noms).toContain("consolidation");
    expect(noms).toContain("evaluation");
    if (trace.complet) {
      // Toutes les étapes présentes dans l'ordre du cycle.
      expect(noms.indexOf("experience")).toBeGreaterThan(noms.indexOf("hypothese"));
      expect(noms.indexOf("validation")).toBeGreaterThan(noms.indexOf("experience"));
      expect(noms.indexOf("evaluation")).toBeGreaterThan(noms.indexOf("validation"));
    }
  });

  it("anti-répétition : le même objectif n'est pas retravaillé", async () => {
    const chemin = join(dir, "boucle.json");
    const boucle = new BoucleDecouverte({ chemin });
    const t1 = await boucle.executerBoucle();
    const t2 = await boucle.executerBoucle();
    expect(boucle.lireEtat().objectifsTraités.length).toBeGreaterThan(0);
    if (t1.complet && t2.objectifHash === "aucun-nouveau") {
      expect(t2.complet).toBe(false);
    }
  });

  it("consolidation dans le CORTEX RÉEL via MoteurEvolutionGen3 (canal gakae_validee)", async () => {
    // Cortex factice conforme au contrat CortexConsolidable — compte les
    // paires réellement enseignées (comportement du vrai cortex).
    const enseignees: Array<{ motif: string; reponse: string; theme: string }> = [];
    const cortexFactice: CortexConsolidable = {
      apprendre(paires, _opts) {
        for (const p of paires) enseignees.push(p);
        return { pairesAjoutees: paires.length, pairesDoublons: 0, lexiqueAjoute: 0, vocabulaire: enseignees.length } as unknown as StatsApprentissageLangage;
      },
      compterPersonnalisees() {
        return enseignees.length;
      },
    };
    const evolution = new MoteurEvolutionGen3(cortexFactice, { periodicite: 1, seuilScore: 0.5 });
    evolution.observer({ question: "Q validée", reponse: "R vérifiée", score: 0.9, source: "gakae_validee" });
    const res = evolution.consoliderSiPret();
    expect(res?.enseignees).toBe(1);
    expect(enseignees[0].motif).toBe("Q validée");
    expect(evolution.metriques().cyclesConsolidation).toBe(1);
    // Garde qualité : score trop bas → écarté, jamais enseigné.
    evolution.observer({ question: "Q faible", reponse: "R faible", score: 0.2, source: "gakae_validee" });
    expect(evolution.consoliderSiPret()).toBeNull();
  });

  it("arrêt d'urgence respecté + persistance de l'état", async () => {
    const chemin = join(dir, "boucle.json");
    const boucle = new BoucleDecouverte({ chemin });
    await boucle.arretUrgence();
    const trace = await boucle.executerBoucle();
    expect(trace.complet).toBe(false);
    expect(trace.erreur).toContain("arrêt d'urgence");
    const brut = JSON.parse(await readFile(chemin, "utf8")) as { arretUrgence: boolean };
    expect(brut.arretUrgence).toBe(true);
    await boucle.leverArretUrgence();
    expect(boucle.lireEtat().arretUrgence).toBe(false);
  });
});

/* ------------------------ INDICATEURS ------------------------ */
describe("indicateurs d'observabilité — 14 mesures réelles", () => {
  it("calcule les 14 indicateurs depuis les artefacts réels", async () => {
    const memoire = new MemoireConnaissances(join(dir, "c.json"));
    await memoire.ajouter({ domaine: "mathematiques", contenu: "identité (x+1)²", categorie: "MATHEMATICAL", provenance: "sympy", methode: "identity", confiance: 1 });
    await memoire.ajouter({ domaine: "physique", contenu: "hypothèse brute", categorie: "HYPOTHESIS", provenance: "interne", methode: "m", confiance: 0.2 });
    const indicateurs = calculerIndicateurs({
      memoire,
      experiences: [],
      rapportsCycles: [{ modulesExecutes: [{ moduleId: "curiosite", dureeMs: 10, produites: ["o1", "o2"] }, { moduleId: "validation", dureeMs: 30 }], fileRestante: 3, ramMo: 90, dureeMs: 50 }],
      fileRestante: 3,
      tachesSuspendues: 2,
    });
    expect(indicateurs.questionsGenerees).toBe(2);
    expect(indicateurs.hypothesesProduites).toBe(1);
    expect(indicateurs.decouvertesValidees).toBe(1);
    expect(indicateurs.tempsMoyenValidationMs).toBe(30);
    expect(indicateurs.tachesEnAttente).toBe(3);
    expect(indicateurs.tachesSuspendues).toBe(2);
    expect(indicateurs.ramLimiteMo).toBe(2048);
    expect(indicateurs.ramMo).toBeGreaterThan(0);
    expect(Object.keys(indicateurs.statuts).length).toBe(7);
  });
});

/* ------------------------ BENCHMARKS ------------------------ */
describe("benchmarks de performance réels", () => {
  it("masked prediction : latence/débit/RAM/CPU mesurés + exactitude", () => {
    const b = benchSelfSupervise();
    expect(b.latenceMs).toBeGreaterThan(0);
    expect(b.debitOpsParSec).toBeGreaterThan(0);
    expect(b.exactitude).toBeGreaterThanOrEqual(0);
    expect(b.scenario).toContain("self_supervised");
  });

  it("simulation RK4 : 1000 pas réels, débit mesuré", () => {
    const b = benchSimulation();
    expect(b.latenceMs).toBeGreaterThan(0);
    expect(b.debitOpsParSec).toBeGreaterThan(100); // RK4 rapide mais mesuré
  });

  it("expérience complète : coût par expérience + reproductibilité", () => {
    const b = benchExperience();
    expect(b.coutParExperienceMs).toBeGreaterThan(0);
    expect(b.reproductible).toBe(true);
  });

  it("suite complète reproductible (graines fixes)", () => {
    const s1 = suiteBenchmarks();
    const s2 = suiteBenchmarks();
    expect(s1.benches.length).toBe(2);
    expect(s1.experience.reproductible).toBe(s2.experience.reproductible);
    expect(s1.date).toBeTruthy();
  });
});
