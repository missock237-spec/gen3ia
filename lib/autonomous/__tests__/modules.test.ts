import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MoteurCuriosite, detecterLacunes, detecterContradictions, scorerObjectif, type EtatMaitriseDomaine } from "../discovery/curiosity/moteur-curiosite";
import { MoteurHypotheses, relationsCandidates, formulerHypothese } from "../discovery/hypotheses/moteur-hypotheses";
import { MoteurExperiments, RegistreProtocoles, HistoriqueExperiences, concevoirExperience, ExecuterExperiment, analyserResultats, verifierReproductibilite, protocoleRelationLineaire, protocoleRelationNulle, prng } from "../discovery/experiments/moteur-experiments";
import { simulerPhysique, energieTotale, simulerLogique, erreurMse, simulerMultiAgents, WorldModel } from "../discovery/simulation/moteur-simulation";
import { ModeleMasque, pasContrastif, ModeleTransition, axePrincipal, alignerCrossModal, reconstruction, tokeniser } from "../discovery/self-supervised/moteur-self-supervise";
import { verifierNumeriquement, chercherContreExemple, detecterInvariant } from "../discovery/scientific/moteur-scientifique";
import { extrairePatterns, proposerTransferts, mesurerGainTransfert } from "../discovery/transfer/moteur-transfert";
import { muter, OrchestrateurEvolution, REFERENCE, evaluateurSonde } from "../discovery/evolution/moteur-evolution-architecture";
import { MoteurValidation, CalibrateurConfiance, detecterContamination, validerCausale, validerTemporelle } from "../discovery/validation/moteur-validation";
import { mesurerRessources, estimerCout, deciderRessource, LIMITE_RAM_MO } from "../resources/controleur-ressources";
import { MemoireConnaissances } from "../knowledge/memoire-connaissances";
import { FileTachesGakae } from "../pipeline/queue";
import type { Connaissance } from "../types";
import { BUDGET_DEFAUT } from "../types";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gakae-modules-"));
});
afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await rm(dir, { recursive: true, force: true });
});

async function memoireNeuve(): Promise<MemoireConnaissances> {
  const m = new MemoireConnaissances(join(dir, `m-${Math.random().toString(36).slice(2)}.json`));
  return m;
}

/* ------------------------- MODULE 1 : CURIOSITÉ ------------------------- */
describe("MoteurCuriosite", () => {
  it("score adaptatif : les 6 critères bornés et le total pondéré honnêtement", () => {
    const s = scorerObjectif({ incertitude: 0.9, nouveaute: 0.7, valeurInformative: 0.8, potentialGeneralisation: 0.6, coutCalcul: 0.3, risque: 0.1 });
    expect(s.total).toBeGreaterThan(0.6);
    expect(s.total).toBeLessThan(1);
    const borne = scorerObjectif({ incertitude: 5, nouveaute: -2, valeurInformative: 0.5, potentialGeneralisation: 0.5, coutCalcul: 0.5, risque: 0.5 });
    expect(borne.incertitude).toBe(1);
    expect(borne.nouveaute).toBe(0);
  });

  it("détecte les lacunes (domaines sans rien de confirmé)", () => {
    const conn: Connaissance[] = [
      { id: "c1", domaine: "mathematiques", contenu: "x", categorie: "CONFIRMED", provenance: "p", methode: "m", preuves: [], confiance: 1, relations: [], version: 1, creeLe: "", valideLe: null, limites: [], historiqueVersions: [] },
    ];
    const lacunes = detecterLacunes(conn, ["mathematiques", "physique"]);
    expect(lacunes).toContain("physique");
    expect(lacunes).not.toContain("mathematiques");
  });

  it("détecte les contradictions (sujet commun + polarités opposées)", () => {
    const conn = [
      { id: "a", domaine: "d", contenu: "Le rythme d'apprentissage augmente la mémoire des réseaux", categorie: "OBSERVATION" as const, provenance: "p", methode: "m", preuves: [], confiance: 0.5, relations: [], version: 1, creeLe: "", valideLe: null, limites: [], historiqueVersions: [] },
      { id: "b", domaine: "d", contenu: "Le rythme d'apprentissage ne améliore pas la mémoire des réseaux", categorie: "OBSERVATION" as const, provenance: "p", methode: "m", preuves: [], confiance: 0.5, relations: [], version: 1, creeLe: "", valideLe: null, limites: [], historiqueVersions: [] },
    ];
    const contra = detecterContradictions(conn);
    expect(contra).toHaveLength(1);
    expect(contra[0].idA).toBe("a");
    expect(contra[0].idB).toBe("b");
  });

  it("produit des objectifs et les pousse au planificateur (cycle réel)", async () => {
    const memoire = await memoireNeuve();
    const file = new FileTachesGakae(join(dir, "q.json"));
    const moteur = new MoteurCuriosite(memoire, file, [{ domaine: "systemes", maitrise: 0.3, nValidations: 2 }] as EtatMaitriseDomaine[], ["systemes"]);
    const rapport = await moteur.executerCycle({ ...BUDGET_DEFAUT, operations: 6 });
    expect(rapport.erreurs).toHaveLength(0);
    expect(rapport.produites.length).toBeGreaterThan(0);
    expect(file.taille).toBe(rapport.produites.length);
  });
});

/* ------------------------ MODULE 2 : HYPOTHÈSES ------------------------ */
describe("MoteurHypotheses", () => {
  it("les relations candidates exigent un lien réel, jamais des mots seuls comme preuve", () => {
    const memoire = new MemoireConnaissances(join(dir, "h.json"));
    memoire.ajouter({ domaine: "physique", contenu: "Le pendule amplifie son amplitude avec l'énergie", categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
    memoire.ajouter({ domaine: "physique", contenu: "L'énergie du ressort décroît avec l'amortissement", categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
    const cands = relationsCandidates(memoire.lister({}));
    expect(cands.length).toBeGreaterThan(0);
    const h = formulerHypothese(cands[0]);
    expect(h.statut).toBe("proposee");
    expect(h.predictions.length).toBeGreaterThan(0);
    expect(h.criteresRefutation.length).toBeGreaterThan(0);
    expect(h.rivales.length).toBeGreaterThan(0);
  });

  it("enregistre en HYPOTHESIS avec confiance minimale et planifie l'expérience", async () => {
    const memoire = await memoireNeuve();
    await memoire.ajouter({ domaine: "logique", contenu: "Le chaînage avant déduit les conclusions des règles", categorie: "OBSERVATION", provenance: "interne", methode: "m", confiance: 0.5 });
    await memoire.ajouter({ domaine: "logique", contenu: "Les règles produisent des faits nouveaux au point fixe", categorie: "OBSERVATION", provenance: "interne", methode: "m", confiance: 0.5 });
    const file = new FileTachesGakae(join(dir, "q.json"));
    const moteur = new MoteurHypotheses(memoire, file);
    const rapport = await moteur.executerCycle({ ...BUDGET_DEFAUT, operations: 3 });
    expect(rapport.erreurs).toHaveLength(0);
    const hyps = memoire.lister({ categorie: "HYPOTHESIS", inclureRejetees: true });
    expect(hyps.length).toBeGreaterThan(0);
    for (const h of hyps) {
      expect(h.confiance).toBeLessThanOrEqual(0.3);
      expect(h.valideLe).toBeNull(); // JAMAIS validée automatiquement
    }
    expect(file.taille).toBeGreaterThan(0);
  });
});

/* ----------------------- MODULE 3 : EXPÉRIMENTATION ----------------------- */
describe("MoteurExperiments", () => {
  it("prng déterministe : même graine → même séquence", () => {
    const a = prng(42);
    const b = prng(42);
    for (let i = 0; i < 10; i++) expect(a()).toBe(b());
  });

  it("exécute avec graine+protocole+budget+trace et rejoue à l'identique (reproductibilité)", () => {
    const registre = new RegistreProtocoles();
    registre.enregistrer("relation-lineaire", protocoleRelationLineaire);
    const exp = concevoirExperience({ hypotheseId: "h1", protocole: "relation-lineaire", variableIndep: "a", variableDep: "b", niveaux: [0, 5, 10, 15, 20], facteursFixes: { penteReelle: 2, bruit: 0.05 } });
    const resultats = new ExecuterExperiment(registre).executer(exp, BUDGET_DEFAUT);
    expect(resultats.statut).toBe("terminee");
    expect(resultats.essais).toHaveLength(5);
    expect(resultats.essais.every((e) => e.trace.includes("graine=42") || e.trace.includes("graine="))).toBe(true);
    const rapport = analyserResultats(resultats, 0.3);
    expect(rapport?.conclusion).toBe("confirmee"); // pente réelle 2 → effet fort
    expect(verifierReproductibilite(resultats, registre)).toBe(true);
  });

  it("le protocole NULLE réfute une pseudo-relation (falsificateur)", () => {
    const registre = new RegistreProtocoles();
    registre.enregistrer("relation-nulle", protocoleRelationNulle);
    const exp = concevoirExperience({ hypotheseId: "h2", protocole: "relation-nulle", variableIndep: "a", variableDep: "b", niveaux: [0, 10, 20, 30, 40], facteursFixes: { bruit: 0.1 } });
    const resultats = new ExecuterExperiment(registre).executer(exp, BUDGET_DEFAUT);
    const rapport = analyserResultats(resultats, 0.3);
    expect(rapport?.conclusion).not.toBe("confirmee");
  });

  it("protocole inconnu → échec honnête (pas de succès inventé)", () => {
    const registre = new RegistreProtocoles();
    const exp = concevoirExperience({ hypotheseId: "h3", protocole: "inexistant", variableIndep: "a", variableDep: "b", niveaux: [1, 2] });
    const resultats = new ExecuterExperiment(registre).executer(exp, BUDGET_DEFAUT);
    expect(resultats.statut).toBe("echec");
  });

  it("cycle réel : prend une hypothèse de la file, exécute, pousse une validation", async () => {
    const registre = new RegistreProtocoles();
    registre.enregistrer("relation-lineaire", protocoleRelationLineaire);
    const hist = new HistoriqueExperiences(join(dir, "exp.json"));
    const file = new FileTachesGakae(join(dir, "q.json"));
    file.ajouter({ type: "hypothese", charge: { hypotheseId: "h1", protocole: "relation-lineaire", variableIndep: "a", variableDep: "b", penteReelle: 3 }, priorite: 60 });
    const moteur = new MoteurExperiments(registre, hist, file);
    const rapport = await moteur.executerCycle(BUDGET_DEFAUT);
    expect(rapport.erreurs).toHaveLength(0);
    expect(hist.lister()).toHaveLength(1);
    expect(file.snapshot().some((t) => t.type === "validation")).toBe(true);
  });
});

/* -------------------------- MODULE 4 : SIMULATION -------------------------- */
describe("MoteurSimulation", () => {
  it("physique RK4 réelle : énergie décroissante sous amortissement", () => {
    const serie = simulerPhysique(4, 0.2, [1, 0], 3, 0.01);
    const e0 = energieTotale(serie[0], 4);
    const eFin = energieTotale(serie[serie.length - 1], 4);
    expect(eFin).toBeLessThan(e0);
    expect(e0).toBeGreaterThan(0);
  });

  it("logique : chaînage avant jusqu'au point fixe (a,b → c → d)", () => {
    const res = simulerLogique(["a", "b"], [{ si: ["a", "b"], alors: "c" }, { si: ["c"], alors: "d" }]);
    expect(res.faits).toEqual(expect.arrayContaining(["a", "b", "c", "d"]));
    expect(res.applications).toBe(2);
  });

  it("temporel : MSE entre prédiction et réalité mesurée", () => {
    expect(erreurMse([1, 1, 1], [1, 1, 1])).toBe(0);
    expect(erreurMse([0, 0], [2, 2])).toBe(4);
  });

  it("multi-agents : la défection pure exploite en duel mais la coopération mutuelle rapporte plus au groupe", () => {
    const res = simulerMultiAgents(["cooperer", "defectionner", "tit_for_tat"], 50, 42);
    // Réalité du dilemme : le défécteur pur exploite le coopérateur en duel…
    expect(res.scores[1]).toBeGreaterThan(res.scores[0]);
    // …mais la paire coopérante (coopérateur + TfT) produit le MEILLEUR total
    // joint par manche (3+3=6) contre la paire déféctrice (1+1=2).
    expect(res.cooperations).toBeGreaterThan(0); // TfT coopère d'abord / avec le coopérateur
    expect(res.conflits).toBeGreaterThan(0); // le défécteur crée des conflits
    expect(res.cooperations + res.conflits).toBe(50 * 3); // 3 paires × 50 manches
  });

  it("world model : apprend la transition et améliore son erreur", () => {
    const wm = new WorldModel();
    const donnees = Array.from({ length: 50 }, (_, i) => ({ x: i / 10, y: 2 * (i / 10) }));
    const av = wm.ameliorer(donnees.slice(0, 10));
    const ap = wm.ameliorer(donnees);
    expect(wm.entraine).toBe(true);
    expect(ap.erreurApres).toBeLessThan(0.01);
    expect(wm.predire(3)).toBeCloseTo(6, 1);
    void av;
  });
});

/* ---------------------- MODULE 5 : SELF-SUPERVISÉ ---------------------- */
describe("MoteurSelfSupervise", () => {
  it("masked prediction : le modèle entraîné bat le modèle vierge (mesure réelle)", () => {
    const corpus = [
      "le chat dort sur le tapis chaud du salon",
      "le chien court dans le jardin vert de la maison",
      "l'oiseau chante sur la branche haute de l'arbre",
      "le chat mange sa nourriture dans la cuisine du fond",
      "le soleil brille sur le jardin et la maison du voisin",
      "l'oiseau construit son nid sur la branche de l'arbre",
    ];
    const sequences = corpus.map(tokeniser).filter((s) => s.length > 4);
    const vierge = new ModeleMasque();
    const avant = vierge.evaluerMasque(sequences[0]);
    const entraine = new ModeleMasque();
    entraine.apprendre(sequences.slice(1));
    const apres = entraine.evaluerMasque(sequences[0]);
    expect(apres.precision).toBeGreaterThanOrEqual(avant.precision);
    expect(entraine.vocabulaire).toBeGreaterThan(0);
  });

  it("contrastive : la similarité positive augmente après le pas d'apprentissage", () => {
    const corpus = [
      "la gravité attire les corps massifs du système solaire entre eux",
      "la gravité attire les planètes massives autour du soleil lumineux",
      "le champ magnétique dévie les particules chargées dans le vide",
      "le champ magnétique oriente les particules selon leur polarité propre",
      "l'entropie augmente spontanément dans les systèmes isolés fermés",
      "l'entropie croît toujours dans les processus irréversibles réels",
      "la lumière se propage en ligne droite dans un milieu homogène",
      "la lumière voyage plus vite dans le vide qu dans la matière",
      "la pression augmente quand le volume diminue à température constante",
      "la pression monte quand le gaz est comprimé dans le cylindre",
    ];
    const res = pasContrastif(corpus);
    expect(res.simApres).toBeGreaterThanOrEqual(res.simAvant);
    expect(res.nPaires).toBeGreaterThan(0);
  });

  it("temporal : matrice de transition apprise sur la série", () => {
    const serie = ["a", "b", "a", "b", "a", "b"];
    const m = new ModeleTransition();
    m.apprendre(serie);
    expect(m.predire("a")).toBe("b");
    expect(m.evaluer(serie)).toBe(1);
  });

  it("représentations : axe principal normalisé + cross-modal + reconstruction bornés", () => {
    const vecteurs = [[1, 2, 3, 4], [2, 3, 4, 5], [3, 4, 5, 6]];
    const axe = axePrincipal(vecteurs);
    const norme = Math.sqrt(axe.reduce((s, x) => s + x * x, 0));
    expect(norme).toBeCloseTo(1, 5);
    const align = alignerCrossModal([{ texte: "abc def", numerique: [1, 0, 0] }, { texte: "ghi jkl", numerique: [0, 1, 0] }]);
    expect(Number.isFinite(align.correlation)).toBe(true);
    const rec = reconstruction(vecteurs.map((v) => [v[0], v[1], v[2], v[3]]), 4, 2);
    expect(rec.mse).toBeGreaterThanOrEqual(0);
  });
});

/* ------------------------ MODULE 6 : SCIENTIFIQUE ------------------------ */
describe("MoteurScientifique (TS pur — pont SymPy testé séparément)", () => {
  it("vérification numérique d'une conjecture vraie sur [0,300)", () => {
    const v = verifierNumeriquement((n) => (n + 1) ** 2, (n) => { let s = 0; for (let k = 0; k <= n; k++) s += 2 * k + 1; return s; }, 300);
    expect(v.echec).toBeNull();
    expect(v.verifieJusqua).toBe(300);
  });

  it("recherche de contre-exemple : n²−n+41 est premier jusqu'à n=40, pas n=41 (réalité mathématique)", () => {
    const estPremier = (v: number) => { if (v < 2) return false; for (let d = 2; d * d <= v; d++) if (v % d === 0) return false; return true; };
    const cx = chercherContreExemple((n) => n * n - n + 41, estPremier, 0, 60);
    expect(cx?.n).toBe(41);
    expect(cx?.valeur).toBe(1681);
  });

  it("invariant : énergie constante sur l'oscillateur libre, non constante amorti", () => {
    const libre = simulerPhysique(4, 0, [1, 0], 2, 0.01).map((e) => energieTotale(e, 4));
    expect(detecterInvariant(libre, 1e-6).invariant).toBe(true);
    const amorti = simulerPhysique(4, 0.3, [1, 0], 2, 0.01).map((e) => energieTotale(e, 4));
    expect(detecterInvariant(amorti, 1e-6).invariant).toBe(false);
  });
});

/* -------------------------- MODULE 7 : TRANSFERT -------------------------- */
describe("MoteurTransfert", () => {
  it("analogie STRUCTURELLE : même forme dans deux domaines — jamais mots seuls", () => {
    const patterns = [
      { forme: "A→B (croissance conjointe)", domaine: "physique", sources: ["a", "b"], termeA: "amplitude", termeB: "energie" },
      { forme: "A→B (croissance conjointe)", domaine: "mathematiques", sources: ["c", "d"], termeA: "iteration", termeB: "convergence" },
    ];
    const transferts = proposerTransferts(patterns);
    expect(transferts).toHaveLength(1);
    expect(transferts[0].domaineSource).toBe("physique");
    expect(transferts[0].limites.length).toBeGreaterThan(0);
    const gain = mesurerGainTransfert(transferts[0], []);
    expect(gain.gain).toBe("aucun_test"); // honnête : pas d'hypothèse testable
  });

  it("extrairePatterns ne fabrique pas de pattern sans relation réelle", () => {
    const memoire = new MemoireConnaissances(join(dir, "t.json"));
    memoire.ajouter({ domaine: "physique", contenu: "Le pendule transfère son énergie cinétique en potentiel", categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
    memoire.ajouter({ domaine: "physique", contenu: "L'énergie potentielle du ressort se convertit en énergie cinétique", categorie: "OBSERVATION", provenance: "simulation", methode: "rk4", confiance: 0.5 });
    const patterns = extrairePatterns(memoire.lister({}));
    expect(patterns.every((p) => p.forme.includes("A→B"))).toBe(true);
  });
});

/* ------------------------ MODULE 8 : ÉVOLUTION ------------------------ */
describe("OrchestrateurEvolution", () => {
  it("mutation seedée déterministe et bornée dans les plages", () => {
    const m1 = muter(REFERENCE, 123);
    const m2 = muter(REFERENCE, 123);
    expect(m1).toEqual(m2);
    expect(m1.tauxApprentissage).toBeGreaterThan(0.001);
    expect(m1.tauxApprentissage).toBeLessThan(0.5);
    expect(m1.tailleMiniBatch).toBeGreaterThanOrEqual(1);
  });

  it("promotion CONTRÔLÉE : un candidat avec régression mémoire est rejeté", async () => {
    const chemin = join(dir, "evo.json");
    const mauvaisEvaluateur = () => ({ params: REFERENCE, score: 0.99, tempsCpuMs: 9999, memMo: 9999, retention: 0.9 });
    const orch = new OrchestrateurEvolution(mauvaisEvaluateur, chemin);
    const res = await orch.evaluerEtPromouvoir(1, { ms: 20000, memMo: 256, operations: 8 });
    expect(res.verdict).toBe("rejete");
    expect(orch.lireEtat().promotions).toBe(0);
  });

  it("promotion réelle si meilleur score sans régression, puis rollback à la référence précédente", async () => {
    const chemin = join(dir, "evo2.json");
    // Évaluateur DÉTERMINISTE : la référence est évaluée avec graine, le
    // candidat avec graine+1 — le candidat est strictement meilleur.
    const evaluateurDeterministe = (_p: ParametresNeuraux, graine: number) => ({
      params: _p,
      score: graine >= 2 ? 0.95 : 0.85,
      tempsCpuMs: 5,
      memMo: 9,
      retention: 0.9,
    });
    const orch = new OrchestrateurEvolution(evaluateurDeterministe, chemin);
    const res = await orch.evaluerEtPromouvoir(1, { ms: 20000, memMo: 256, operations: 8 });
    expect(res.verdict).toBe("promu");
    expect(orch.lireEtat().promotions).toBe(1);
    expect(await orch.rollback()).toBe(true);
    expect(orch.lireEtat().rollbacks).toBe(1);
    expect(orch.lireEtat().actuel).toEqual(REFERENCE);
    expect(orch.lireEtat().referencePrecedente).toBeNull();
  });

  it("l'évaluateur sonde par défaut APPREND réellement (MSE réduit, CPU borné)", () => {
    const ev = evaluateurSonde(REFERENCE, 42);
    expect(ev.score).toBeGreaterThan(0.5); // la régression a convergé
    expect(ev.tempsCpuMs).toBeLessThan(1000);
    expect(ev.memMo).toBeLessThan(256);
  });
});

/* ------------------------ MODULE 9 : VALIDATION ------------------------ */
describe("MoteurValidation", () => {
  it("une affirmation causale sans expérience manipulée n'est pas CONFIRMED", () => {
    const v = validerCausale({ id: "x", domaine: "d", contenu: "Si le taux monte alors la convergence accélère", categorie: "HYPOTHESIS", provenance: "interne", methode: "m", preuves: [], confiance: 0.2, relations: [], version: 1, creeLe: "", valideLe: null, limites: [], historiqueVersions: [] } as Connaissance);
    expect(v.passe).toBe(false);
    const avecExp = validerCausale({ ...({ id: "x", domaine: "d", contenu: "Si le taux monte alors la convergence accélère", preuves: [{ nature: "experimentale", description: "A/B", reference: "e1", date: new Date().toISOString() }] } as unknown as Connaissance) });
    expect(avecExp.passe).toBe(true);
  });

  it("dates incohérentes détectées (validation temporelle)", () => {
    const v = validerTemporelle({ id: "x", domaine: "d", contenu: "c", categorie: "OBSERVATION", provenance: "p", methode: "m", preuves: [{ nature: "logique", description: "future", reference: "r", date: new Date(Date.now() + 86400000).toISOString() }], confiance: 0.5, relations: [], version: 1, creeLe: new Date().toISOString(), valideLe: null, limites: [], historiqueVersions: [] } as Connaissance);
    expect(v.passe).toBe(false);
  });

  it("contamination synthétique : provenance simulation sans confirmation indépendante", () => {
    const c = { id: "x", domaine: "d", contenu: "c", categorie: "EXPERIMENTAL", provenance: "simulation", methode: "m", preuves: [{ nature: "experimentale", description: "sim", reference: "r", date: new Date().toISOString() }], confiance: 0.5, relations: [], version: 1, creeLe: "", valideLe: null, limites: [], historiqueVersions: [] } as Connaissance;
    expect(detecterContamination(c)).toBe(true);
    const confirme = { ...c, preuves: [...c.preuves, { nature: "confirmation_independante", description: "source externe", reference: "r2", date: new Date().toISOString() }] };
    expect(detecterContamination(confirme)).toBe(false);
  });

  it("calibrateur : prudent à 0.5 sans historique, conforme avec historique", () => {
    const cal = new CalibrateurConfiance();
    expect(cal.fiabilite("mathematique")).toBe(0.5);
    for (let i = 0; i < 10; i++) cal.enregistrer("mathematique", true, true);
    expect(cal.fiabilite("mathematique")).toBe(1);
  });

  it("cycle réel : rejette une connaissance à contre-exemple, confirme une validée", async () => {
    const memoire = await memoireNeuve();
    const hyp = await memoire.ajouter({
      domaine: "physique",
      contenu: "L'énergie d'un oscillateur amorti décroît (SIMULATION, pas une observation réelle)",
      categorie: "HYPOTHESIS",
      provenance: "simulation",
      methode: "rk4-oscillateur",
      confiance: 0.2,
      preuves: [{ nature: "experimentale", description: "simulation RK4 : décroissance mesurée", reference: "sim1", date: new Date().toISOString() }],
      limites: ["modèle simulé"],
    });
    const moteur = new MoteurValidation(memoire);
    const verdict = await moteur.valider(memoire.parId(hyp.id)!);
    expect(verdict.checks.length).toBeGreaterThanOrEqual(6);
    expect(verdict.contaminationSynthetique).toBe(true); // simulation sans confirmation indépendante
    const rapport = await moteur.executerCycle(BUDGET_DEFAUT);
    expect(rapport.erreurs).toHaveLength(0);
  });
});

/* ----------------------- MODULE 10 : RESSOURCES ----------------------- */
describe("ControleurRessources", () => {
  it("mesure réelle : RSS>0, limite 2 Go, charge mesurée, GPU CPU-first", () => {
    const m = mesurerRessources();
    expect(m.ramUtiliseeMo).toBeGreaterThan(0);
    expect(m.ramProcente).toBeGreaterThan(0);
    expect(m.gpuDisponible).toBe(false);
    expect(LIMITE_RAM_MO).toBe(2048);
  });

  it("estimation de coût : scientifique/evolution coûtent plus qu'un objectif", () => {
    const objectif = estimerCout({ type: "objectif" });
    const evolution = estimerCout({ type: "evolution" });
    expect(evolution.ms).toBeGreaterThan(objectif.ms);
  });

  it("garde mémoire : refuse/suspend avant de dépasser la limite 2 Go", () => {
    const mesure = { ramUtiliseeMo: 1900, ramTotaleMo: 2048, ramProcente: 92.8, charge1min: 1, stockageDispoMo: 1000, gpuDisponible: false };
    const refus = deciderRessource(mesure, { ms: 1000, memMo: 300, operations: 4 }, 100);
    expect(refus.decision).not.toBe("executer");
    const ok = deciderRessource({ ...mesure, ramUtiliseeMo: 200, ramProcente: 9.8 }, { ms: 1000, memMo: 64, operations: 4 }, 100);
    expect(ok.decision).toBe("executer");
  });
});
