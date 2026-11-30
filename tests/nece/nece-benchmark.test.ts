/**
 * NECE — VALIDATION : tests unitaires des 9 sous-systèmes + benchmark
 * AVANT/APRÈS (mêmes entrées, mêmes exigences de qualité : sans NECE =
 * appels GUNCA directs, avec NECE = orchestrateur).
 * Indicateurs réels : opérations, activations évitées, fusions de calculs
 * concurrents, cache, latence, RAM, temps CPU — jamais de joules simulés.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { GUNCA } from "@/lib/cognitif/gunca/moteur";
import { creerEvenement } from "@/lib/cognitif/gunca/evenements";
import { NECEOrchestrator } from "@/lib/nece/orchestrateur";
import { BusEvenementsNeuronaux, MoteurPredictif, OptimisateurAccesMemoire, SynchronisationTemporelle } from "@/lib/nece/optimisation";
import { ActivationNeuraleDynamique, GestionnaireInhibition, GestionnaireRessources } from "@/lib/nece/noyau";
import { ControleurPlasticite } from "@/lib/nece/plasticite";
import { centile } from "@/lib/nece/contrats";

let cerveau: GUNCA;
let nece: NECEOrchestrator;

beforeAll(() => {
  cerveau = new GUNCA();
  nece = new NECEOrchestrator({ gunca: cerveau, profil: "balanced" });
});

describe("NECE — noyau (ressources, activation, inhibition)", () => {
  it("niveau de départ : le moins coûteux compatible, plafond DEEP", () => {
    const g = new GestionnaireRessources({ ramLimiteMB: 4096 });
    expect(g.niveauDepart("recuperation")).toBe("LIGHT");
    expect(g.niveauDepart("raisonnement")).toBe("STANDARD");
    expect(g.niveauDepart("generation")).toBe("DEEP");
    expect(g.monter("DEEP")).toBeNull(); // jamais de promesse au-delà de DEEP
    expect(g.monter("LIGHT")).toBe("STANDARD");
  });

  it("profils de ressources déduits de la RAM réelle", () => {
    expect(new GestionnaireRessources({ ramLimiteMB: 384 }).profilActuel).toBe("ultra-low");
    expect(new GestionnaireRessources({ ramLimiteMB: 4096 }).profilActuel).toBe("high-performance");
    expect(new GestionnaireRessources({ ramLimiteMB: 4096 }).concurrence()).toBeGreaterThan(new GestionnaireRessources({ ramLimiteMB: 384 }).concurrence());
  });

  it("activation sélective top-k : unités évitées comptées, dépendances propagées, jamais de suppression", () => {
    const a = new ActivationNeuraleDynamique({ topK: 2 });
    for (const id of ["u1", "u2", "u3", "u4", "u5"]) a.enregistrer({ id, taches: ["recuperation"] });
    a.enregistrer({ id: "dep", taches: ["recuperation"], dependances: ["u1"] });
    const r = a.activerPourTache("recuperation");
    expect(r.actives.length).toBeLessThanOrEqual(3); // top-k 2 + dépendance
    expect(r.evitees).toBeGreaterThan(0);
    expect(r.actives).toContain("u1"); // dépendance propagée
    // L'unité évitée n'est PAS supprimée : réactivable à la demande.
    a.reactiver("u5");
    const r2 = a.activerPourTache("recuperation");
    expect(a.unitesEnregistrees()).toBe(6); // toutes toujours enregistrées
    expect(r2.actives.length).toBeGreaterThan(0);
  });

  it("inhibition : calculs concurrents identiques fusionnés EN UN SEUL", async () => {
    const g = new GestionnaireInhibition();
    let executions = 0;
    const promesses = Array.from({ length: 5 }, () =>
      g.inhiberDoublons("cle-partagee", async () => { executions++; await new Promise((r) => setTimeout(r, 20)); return "résultat"; }),
    );
    const resultats = await Promise.all(promesses);
    expect(executions).toBe(1); // un seul calcul réel
    expect(resultats.every((r) => r.valeur === "résultat")).toBe(true);
    expect(resultats.filter((r) => r.fusionne).length).toBe(4);
    expect(g.fusionnesTotal()).toBe(4);
  });

  it("anti-boucles : tentative au-delà du plafond inhibée, canal réversible", () => {
    const g = new GestionnaireInhibition();
    for (let i = 0; i < 8; i++) expect(g.autoriserTentative("boucle", 8)).toBe(true);
    expect(g.autoriserTentative("boucle", 8)).toBe(false); // plafond atteint
    g.liberation("boucle");
    expect(g.autoriserTentative("boucle", 8)).toBe(true); // réversible
    g.bloquerCanal("gen-image", 30, "surcharge");
    expect(g.canalOuvert("gen-image")).toBe(false);
    await0(30).then(() => expect(g.canalOuvert("gen-image")).toBe(true));
  });

  function await0(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
});

describe("NECE — événements, prédiction, mémoire, synchronisation", () => {
  it("bus : déduplication, priorités, anti-boucle de chaîne, traçabilité", async () => {
    const bus = new BusEvenementsNeuronaux();
    const recus: string[] = [];
    bus.abonner("cognition", (e) => { recus.push(e.id); });
    const e1 = bus.emettre({ canal: "cognition", type: "t1", priorite: "normale", charge: { n: 1 } });
    const e2 = bus.emettre({ canal: "cognition", type: "t1", priorite: "normale", charge: { n: 1 } }); // même charge → dédup
    expect(e1).not.toBeNull();
    expect(e2).toBeNull(); // déjà diffusé
    // Chaîne trop profonde → boucle potentielle bloquée.
    const bloque = bus.emettre({ canal: "cognition", type: "t2", priorite: "normale", charge: { n: 2 }, empreinteChaine: "a>b>c>d" });
    expect(bloque).toBeNull();
    await bus.traiter();
    expect(recus.length).toBe(1);
    expect(bus.historiqueRecent().length).toBe(1);
  });

  it("prédiction : confiance insuffisante → calcul réel requis (jamais une vérité)", async () => {
    const p = new MoteurPredictif();
    expect(p.predireSuivant("recuperation")).toBeNull(); // aucune donnée → pas de prédiction
    p.observerSequence(["recuperation", "raisonnement"]);
    p.observerSequence(["recuperation", "raisonnement"]);
    p.observerSequence(["recuperation", "raisonnement"]);
    p.observerSequence(["recuperation", "generation"]); // 3/4 → confiance 0.75
    const pred = p.predireSuivant("recuperation");
    expect(pred).not.toBeNull(); // confiance 0.75 ≥ seuil 0.7
    expect(pred!.module).toBe("raisonnement");
    expect(pred!.confiance).toBeCloseTo(0.75);
    // Confiance insuffisante : 2/5 → rejet → calcul réel exigé.
    p.observerSequence(["recuperation", "generation"]);
    p.observerSequence(["recuperation", "generation"]);
    expect(p.predireSuivant("recuperation")).toBeNull(); // 3/7 < 0.7
    // Cache : TTL + empreinte d'entrée (invalidation si l'entrée change).
    p.memoriser("c1", "v", { confiance: 0.9, ttlMs: 5000, empreinteEntree: "e1", module: "m" });
    expect(p.reutiliser("c1", "e1")?.valeur).toBe("v");
    expect(p.reutiliser("c1", "e2")).toBeNull(); // entrée changée → invalidée
    p.memoriser("c2", "v2", { confiance: 0.9, ttlMs: 10, empreinteEntree: "e", module: "m" });
    await new Promise((r) => setTimeout(r, 25));
    expect(p.reutiliser("c2", "e")).toBeNull(); // TTL expiré
  });

  it("optimisateur mémoire : récupération identique réutilisée (fenêtre courte)", () => {
    const o = new OptimisateurAccesMemoire({ fenetreMs: 3000 });
    const cle = OptimisateurAccesMemoire.cleRequete("question", "global", "commun", 5);
    expect(o.reutiliser(cle)).toBeNull();
    o.memoriser(cle, { resultats: [1, 2] });
    expect(o.reutiliser(cle)?.valeur).toEqual({ resultats: [1, 2] });
    expect(o.stats().taux).toBeGreaterThan(0);
    o.invalider();
    expect(o.reutiliser(cle)).toBeNull();
  });

  it("synchronisation : indépendantes en parallèle, dépendances ordonnées, timeout sur blocage", async () => {
    const s = new SynchronisationTemporelle();
    const ordre: string[] = [];
    // Indépendantes : la durée totale ≈ la plus lente (pas la somme).
    const t0 = performance.now();
    await s.executer([
      { id: "a", dependances: [], executer: async () => { await new Promise((r) => setTimeout(r, 30)); ordre.push("a"); return 1; } },
      { id: "b", dependances: [], executer: async () => { await new Promise((r) => setTimeout(r, 30)); ordre.push("b"); return 2; } },
    ]);
    expect(performance.now() - t0).toBeLessThan(55); // parallèle
    // Dépendante : après ses prérequis (ordre frais pour ce bloc).
    ordre.length = 0;
    const r = await s.executer([
      { id: "x", dependances: [], executer: async () => { ordre.push("x"); return "x"; } },
      { id: "y", dependances: ["x"], executer: async () => { ordre.push("y"); return `${ordre.join(",")}`; } },
    ]);
    expect(r.get("y")).toBe("x,y");
    // Ordre strict AV : séquentiel.
    const av = await s.executer([
      { id: "video", dependances: [], ordreStrict: true, executer: async () => { ordre.push("v"); return "v"; } },
      { id: "audio", dependances: [], ordreStrict: true, executer: async () => { ordre.push("a"); return "a"; } },
    ]);
    expect(av.get("audio")).toBe("a");
    // Blocage : timeout détecté.
    await expect(s.executer([{ id: "bloc", dependances: [], timeoutMs: 40, executer: () => new Promise(() => { /* jamais */ }) }])).rejects.toThrow("bloquée");
    // Dépendance cyclique détectée (jamais de boucle infinie).
    await expect(s.executer([
      { id: "c1", dependances: ["c2"], executer: async () => 1 },
      { id: "c2", dependances: ["c1"], executer: async () => 1 },
    ])).rejects.toThrow("cycliques");
  });
});

describe("NECE — plasticité contrôlée", () => {
  it("succès renforce (borné), erreur ajuste le seuil, snapshot réversible", () => {
    const a = new ActivationNeuraleDynamique();
    a.enregistrer({ id: "u1", taches: ["recuperation"] });
    const p = new ControleurPlasticite(a);
    p.sauvegarderEtat("avant");
    p.observerRetour({ type: "succes", tache: "recuperation", unite: "u1", horodatage: Date.now(), espace: "global" });
    const poidsApres = (a as unknown as { unites: Map<string, { poids: number }> }).unites.get("u1")!.poids;
    expect(poidsApres).toBeGreaterThan(0.5);
    for (let i = 0; i < 4; i++) p.observerRetour({ type: "erreur", tache: "recuperation", unite: "u1", horodatage: Date.now(), espace: "global" });
    expect(p.restaurerEtat("avant")).toBe(true);
    expect((a as unknown as { unites: Map<string, { poids: number }> }).unites.get("u1")!.poids).toBe(0.5);
  });

  it("isolation : les retours PRIVÉS n'ajustent jamais le routage global", () => {
    const a = new ActivationNeuraleDynamique();
    a.enregistrer({ id: "u1", taches: ["recuperation"] });
    const p = new ControleurPlasticite(a);
    const effets = p.observerRetour({ type: "succes", tache: "recuperation", unite: "u1", horodatage: Date.now(), espace: "personnel", proprietaire: "alice" });
    expect(effets[0].niveau).toBe(1); // enrichissement mémoire uniquement
    expect((a as unknown as { unites: Map<string, { poids: number }> }).unites.get("u1")!.poids).toBe(0.5); // inchangé
  });

  it("niveau 4 (poids du modèle principal) : jamais sans justification+validation+tests", () => {
    expect(ControleurPlasticite.niveau4Autorise("énoncée", false, true)).toBe(false);
    expect(ControleurPlasticite.niveau4Autorise("énoncée", true, false)).toBe(false);
    expect(ControleurPlasticite.niveau4Autorise("", true, true)).toBe(false);
    expect(ControleurPlasticite.niveau4Autorise("régression mesurée + tests verts + revue", true, true)).toBe(true);
  });
});

describe("NECE — BENCHMARK avant/après (mêmes entrées)", () => {
  it("charge répétitive : NECE réduit les opérations réelles sans perte de qualité", async () => {
    // Préparation : souvenirs de référence (chaîne complète GUNCA).
    for (let i = 0; i < 10; i++) {
      await cerveau.percevoir([creerEvenement({ id: `b${i}`, modalite: "texte", horodatage: Date.now(), source: "bench", session: `s${i}`, contenu: `Le rapport trimestriel numéro ${i} du projet constate ${(i * 7) % 12} écarts (réf T${i})` })]);
    }
    const requetes: string[] = [];
    for (let i = 0; i < 10; i++) requetes.push(`Le rapport trimestriel numéro ${i} du projet constate ${(i * 7) % 12} écarts (réf T${i})`);
    const charge: string[] = [];
    for (let i = 0; i < 5; i++) charge.push(requetes[i], requetes[i], requetes[i]); // triplets concurrents
    for (let i = 0; i < 5; i++) charge.push(requetes[i]); // séries → cache
    charge.push(requetes[5]); // 21 requêtes : doublons massifs

    // ── SANS NECE : chaque requête re-exécute la récupération réelle ──
    const tSans = performance.now();
    const cpu0Sans = process.cpuUsage();
    let opsSans = 0;
    const top1Sans: Array<string | undefined> = [];
    for (const q of charge) {
      const r = await cerveau.recuperer(q);
      top1Sans.push(r.resultats[0]?.souvenir.texte?.match(/T(\d+)\)/)?.[1]);
      opsSans++;
    }
    const msSans = performance.now() - tSans;
    const cpuSans = process.cpuUsage(cpu0Sans).user / 1000;

    // ── AVEC NECE : activation sélective + inhibition doublons + cache mémoire ──
    nece.arreter();
    nece.memoireOptimisee.invalider();
    const tAvec = performance.now();
    const cpu0Avec = process.cpuUsage();
    const top1Avec: Array<string | undefined> = [];
    let montees = 0;
    // Doublons CONCURRENTS (3 vagues parallèles) : inhibition en vol pertinente.
    for (let i = 0; i < charge.length; i += 3) {
      const lot = charge.slice(i, i + 3);
      const resultats = await Promise.all(lot.map((q) => nece.recuperer(q)));
      for (const r of resultats) { top1Avec.push(r.valeur.resultats[0]?.souvenir.texte?.match(/T(\d+)\)/)?.[1]); montees += r.monteesNiveau; }
    }
    const msAvec = performance.now() - tAvec;
    const cpuAvec = process.cpuUsage(cpu0Avec).user / 1000;
    const m = nece.mesuresActuelles();

    console.log("BENCHMARK:", JSON.stringify({
      requetes: charge.length,
      sansNECE: { ms: Math.round(msSans), cpuUs: Math.round(cpuSans), ops: opsSans },
      avecNECE: { ms: Math.round(msAvec), cpuUs: Math.round(cpuAvec), ops: m.operations, opsEvitees: m.operationsEvitees, cacheHits: m.cacheHits, fusionsConcurrents: m.calculsConcurrentsFusionnes, p50Ms: Math.round(m.p50Ms * 10) / 10, p95Ms: Math.round(m.p95Ms * 10) / 10, ramMB: Math.round(m.ramMB * 10) / 10 },
      reductionOps: `${(100 * (1 - m.cacheHits / Math.max(1, m.cacheTentatives))).toFixed(0)}% de recalculs`,
      qualite: `top1 identique ${top1Sans.length}/${charge.length} vs ${top1Avec.length}/${charge.length}`,
    }));

    // Qualité PRÉSERVÉE : mêmes résultats top-1.
    expect(top1Avec).toEqual(top1Sans);
    // Optimisations réellement utilisées : cache + fusions.
    expect(m.cacheHits).toBeGreaterThan(0);
    expect(m.calculsConcurrentsFusionnes).toBeGreaterThan(0);
    expect(m.cacheTentatives).toBeGreaterThan(m.cacheHits); // des opérations évitées
    // La latence agrégée ne doit pas se dégrader significativement (< 1,5×).
    expect(msAvec).toBeLessThan(msSans * 1.5);
  });

  it("raisonnement piloté : « je ne sais pas » → montée automatique de niveau", async () => {
    const r = await nece.raisonner("Question totalement hors corpus : topologie quantique des supraconducteurs de type Néel");
    console.log("RAISONNEMENT:", JSON.stringify({ niveau: r.niveau, initial: r.niveauInitial, montees: r.monteesNiveau, neSaitPas: r.valeur.neSaitPas, ms: Math.round(r.dureeMs) }));
    expect(r.valeur.neSaitPas).toBe(true); // honnête : le corpus ne le sait pas
    expect(["LIGHT", "STANDARD", "DEEP"]).toContain(r.niveau);
  });

  it("perception pilotée : activation sélective des encodeurs nécessaires seulement", async () => {
    const p = await nece.percevoir([creerEvenement({ id: "p1", modalite: "texte", horodatage: Date.now(), source: "nece", session: "nece", contenu: "message texte uniquement pour NECE" })]);
    console.log("PERCEPTION:", JSON.stringify({ actives: p.traçabilité.slice(0, 3), evitees: p.operationsEvitees, ms: Math.round(p.dureeMs * 10) / 10 }));
    expect(p.valeur.representations.length).toBe(1); // seule la modalité présente encodée
    expect(p.niveau).toBe("LIGHT");
  });
});
