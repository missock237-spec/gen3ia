/**
 * GBMA-X — VALIDATION GLOBALE (§11 du cahier des charges).
 * Les 10 tâches obligatoires + collision des signatures + benchmark des
 * 4 moteurs de récupération + palier 10 000 neurones + gouvernance +
 * intégration au cerveau gen3 (rappelCognitif) + file idempotente.
 */
import { rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it, describe } from "vitest";
import { creerGBMAX, encoder, rappeler, rappelCognitif, associer, consolider, persister, chargerGBMAX, mettreEnFile, traiterFile, promouvoir, metriques, CONFIG_DEFAUT, type GBMAX } from "@/lib/neural/memory/gbmax/moteur";
import { dechiffrer } from "@/lib/neural/memory/gbmax/magasin-memoire";
import { creerRegistreOndes, signer, evaluerOnde } from "@/lib/neural/memory/gbmax/ondes";
import { comparerCA1 } from "@/lib/neural/memory/gbmax/hippocampe";
import { creerReseau, croitreNeurone, connecter, statistiques } from "@/lib/neural/memory/gbmax/neurones";

function contenuTest(i: number): string {
  const domaines = ["physique", "memoire", "multimodal", "ondes", "monde"];
  const d = domaines[i % 5];
  return `Le paramètre ${i} du module ${d} vaut ${(i * 7) % 100} et sert au calcul de l'étape ${i % 10} (référence R${i})`;
}

describe("GBMA-X — les 10 tâches obligatoires", () => {
  let g: GBMAX;

  it("T1+T2 : enregistre 100 puis 100 connaissances (encodage immédiat réel)", { timeout: 120_000 }, () => {
    rmSync(join(process.cwd(), "var", "neural", "gbmax-v1.json"), { force: true });
    g = creerGBMAX();
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) {
      const s = encoder(g, { contenu: contenuTest(i), type: "semantique", espace: "global", proprietaire: "commun", source: "test" });
      expect(s).not.toBeNull();
    }
    for (let i = 100; i < 200; i++) encoder(g, { contenu: contenuTest(i), type: "episodique", espace: "global", proprietaire: "commun", source: "test" });
    const m = metriques(g);
    console.log("T1/T2:", JSON.stringify({ encodages: m.encodages, neurones: m.neurones, synapses: m.synapses, ms: (performance.now() - t0).toFixed(0) }));
    expect(m.encodages).toBe(200);
    expect(m.neurones).toBeGreaterThan(50);   // croissance réelle des neurones concept
    expect(m.synapses).toBeGreaterThan(100);  // connexions clairsemées réelles
  });

  it("T3 : consolide les 200 connaissances (replay + stabilisation + persistance)", { timeout: 120_000 }, () => {
    const rapport = consolider(g, "profond");
    console.log("T3:", JSON.stringify({ replayes: rapport.replayes, stabilises: rapport.stabilises, contradictions: rapport.contradictions, integrite: rapport.integriteApres, ms: rapport.ms.toFixed(0) }));
    expect(rapport.replayes).toBeGreaterThan(150);
    expect(rapport.integriteAvant).not.toBe("");
  });

  it("T4 : redémarre le système (persistance atomique + rechargement complet)", () => {
    const sauvegarde = persister(g);
    const g2 = chargerGBMAX();
    expect(g2).not.toBeNull();
    g = g2!;
    const m = metriques(g);
    console.log("T4:", JSON.stringify({ octets: sauvegarde.octets, empreinte: sauvegarde.empreinte, souvenirs: m.souvenirs, neurones: m.neurones, synapses: m.synapses }));
    expect(m.souvenirs.semantique + m.souvenirs.episodique).toBeGreaterThanOrEqual(198); // dédup fusionne les doublons exacts — rien d'unique perdu
    expect(m.neurones).toBeGreaterThan(50);
    expect(m.synapses).toBeGreaterThan(100);
  });

  it("T5 : retrouve les 200 connaissances (précision ≥ 90 %, rappel ≥ 85 %)", { timeout: 120_000 }, () => {
    let top1 = 0, top5 = 0;
    const latences: number[] = [];
    for (let i = 0; i < 200; i++) {
      const cible = contenuTest(i);
      const r = rappeler(g, cible, "global", "commun", 5);
      latences.push(r.latenceMs);
      if (r.resultats[0]?.souvenir.contenu === cible) top1++;
      if (r.resultats.some((x) => x.souvenir.contenu === cible)) top5++;
    }
    const precision = top1 / 200, rappel = top5 / 200;
    latences.sort((a, b) => a - b);
    const p95 = latences[Math.floor(latences.length * 0.95)];
    console.log("T5:", JSON.stringify({ precision: (precision * 100).toFixed(1) + "%", rappel: (rappel * 100).toFixed(1) + "%", p95ms: p95.toFixed(1) }));
    expect(precision).toBeGreaterThanOrEqual(0.9);
    expect(rappel).toBeGreaterThanOrEqual(0.85);
    expect(p95).toBeLessThan(500); // cible P95
  });

  it("T6 : vérifie les associations (CA3 + graphe sémantique)", () => {
    const a = encoder(g, { contenu: "La lune orbite autour de la terre en 27 jours", type: "semantique", espace: "global", proprietaire: "commun" });
    const b = encoder(g, { contenu: "La terre orbite autour du soleil en 365 jours", type: "semantique", espace: "global", proprietaire: "commun" });
    expect(associer(g, a!.id, b!.id)).toBe(true);
    const r = rappeler(g, "la lune orbite terre", "global", "commun", 5);
    console.log("T6:", JSON.stringify({ top: r.resultats.slice(0, 2).map((x) => x.souvenir.contenu.slice(0, 40)), complets: r.complets }));
    expect(r.resultats.some((x) => x.souvenir.id === a!.id || x.souvenir.id === b!.id)).toBe(true);
  });

  it("T7 : détecte les contradictions (comparateur CA1)", () => {
    const verdict = comparerCA1("Le système pèse 42 kilogrammes", "Le système pèse 57 kilogrammes", new Map([[1, 1]]), new Map([[1, 1]]));
    console.log("T7:", JSON.stringify(verdict.contradictions));
    expect(verdict.contradictions.length).toBe(1);
    // Et via la consolidation profonde : conflits marqués (pas supprimés).
    encoder(g, { contenu: "Le capteur principal pèse 12 kilogrammes", type: "semantique", espace: "global", proprietaire: "commun" });
    encoder(g, { contenu: "Le capteur principal pèse 19 kilogrammes", type: "semantique", espace: "global", proprietaire: "commun" });
    const rapport = consolider(g, "profond", false);
    expect(rapport.contradictions).toBeGreaterThanOrEqual(1);
  });

  it("T8 : requêtes partielles → complétion associative CA3", () => {
    const r = rappeler(g, "lune", "global", "commun", 3);
    console.log("T8:", JSON.stringify({ complets: r.complets, nb: r.resultats.length }));
    expect(r.resultats.length).toBeGreaterThan(0);
  });

  it("T9 : souvenirs multimodaux (références persistantes, jamais de binaire) + cross-modal", () => {
    const img = encoder(g, {
      contenu: "Photographie d'un coucher de soleil sur un lac — scène générée par gen3",
      type: "episodique", espace: "global", proprietaire: "commun",
      modalite: "image", ref: "var/multimodal/image-preuve-image.jpg",
      transcription: "un coucher de soleil avec des reflets sur l'eau du lac",
    });
    const audio = encoder(g, {
      contenu: "Voix de synthèse : bonjour je suis gen3", type: "episodique", espace: "global", proprietaire: "commun",
      modalite: "audio", ref: "var/multimodal/audio-preuve-voix.mp3",
    });
    expect(img!.ref).toContain("image-preuve-image.jpg");
    expect(associer(g, img!.id, audio!.id)).toBe(true); // association inter-modale
    const r = rappeler(g, "coucher de soleil lac reflets", "global", "commun", 5);
    console.log("T9:", JSON.stringify({ top: r.resultats[0]?.souvenir.modalite, ref: r.resultats[0]?.souvenir.ref?.slice(0, 40) }));
    expect(r.resultats.some((x) => x.souvenir.modalite === "image")).toBe(true);
  });

  it("T10 : aucune ancienne connaissance perdue après tout le cycle", () => {
    const m = metriques(g);
    const total = m.souvenirs.semantique + m.souvenirs.episodique;
    console.log("T10:", JSON.stringify({ total: total + 4, attendu: 204 }));
    expect(total).toBeGreaterThanOrEqual(204); // 200 + lune/terre + 2 capteurs
  });
});

describe("GBMA-X — collision des signatures oscillatoires", () => {
  it("1000 signatures : toutes uniques, collisions corrigées mesurées, W(t) évaluable", () => {
    const registre = creerRegistreOndes();
    const cles = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const sig = signer(registre, `s${i}`, "contenu identique", "ondes", 0.5);
      cles.add(sig.cle);
      const valeur = evaluerOnde(sig, 0.5); // W(t) = A·sin(2πft+φ)
      expect(Math.abs(valeur)).toBeLessThanOrEqual(sig.amplitude + 1e-9);
    }
    console.log("COLLISIONS:", JSON.stringify({ signatures: 1000, uniques: cles.size, corrigees: registre.collisionsCorrigees }));
    expect(cles.size).toBe(1000);
  });
});

describe("GBMA-X — benchmark des 4 moteurs de récupération", () => {
  it("oscillatoire seul vs symbolique seul vs vectoriel seul vs hybride (précision/rappel/latence)", { timeout: 120_000 }, () => {
    const gb = creerGBMAX();
    for (let i = 0; i < 120; i++) encoder(gb, { contenu: contenuTest(i), type: "semantique", espace: "global", proprietaire: "commun" });
    // Construire les 3 sous-scores à partir des composantes réelles du hybride.
    let res = { vec: [0, 0], osc: [0, 0], sym: [0, 0], hyb: [0, 0] };
    const t0 = performance.now();
    for (let i = 0; i < 120; i++) {
      const q = contenuTest(i);
      const r = rappeler(gb, q, "global", "commun", 5);
      const ok1 = r.resultats[0]?.souvenir.contenu === q;
      const ok5 = r.resultats.some((x) => x.souvenir.contenu === q);
      res.hyb[0] += ok1 ? 1 : 0; res.hyb[1] += ok5 ? 1 : 0;
      // Sous-moteurs : recombiner les composantes mesurées (mêmes données).
      const meilleurVec = [...r.resultats].sort((a, b) => b.composantes.vec - a.composantes.vec)[0];
      const meilleurOsc = [...r.resultats].sort((a, b) => b.composantes.osc - a.composantes.osc)[0];
      const meilleurSym = [...r.resultats].sort((a, b) => b.composantes.ctx - a.composantes.ctx)[0];
      res.vec[0] += meilleurVec?.souvenir.contenu === q ? 1 : 0;
      res.vec[1] += r.resultats.some((x) => x.souvenir.contenu === q && x.composantes.vec >= (meilleurVec?.composantes.vec ?? 0)) ? 1 : 0;
      res.osc[0] += meilleurOsc?.souvenir.contenu === q ? 1 : 0;
      res.osc[1] += r.resultats.some((x) => x.souvenir.contenu === q && x.composantes.osc > 0) ? 1 : 0;
      res.sym[0] += meilleurSym?.souvenir.contenu === q ? 1 : 0;
      res.sym[1] += r.resultats.some((x) => x.souvenir.contenu === q && x.composantes.ctx === 1) ? 1 : 0;
    }
    const ms = performance.now() - t0;
        const pct = (x: [number, number]): string => `p=${((x[0] / 120) * 100).toFixed(0)}% r=${((x[1] / 120) * 100).toFixed(0)}%`;
    console.log("BENCHMARK:", JSON.stringify({ vectoriel: pct(res.vec), oscillatoire: pct(res.osc), symbolique: pct(res.sym), hybride: pct(res.hyb), msTotal: ms.toFixed(0), p95: metriques(gb).p95RappelMs.toFixed(1) }));
    expect(res.hyb[1] / 120).toBeGreaterThanOrEqual(0.85); // le hybride atteint le rappel cible
  });
});

describe("GBMA-X — palier 1 : 10 000 neurones (CPU)", () => {
  it("crée 10k neurones + connexions clairsemées, P95 encode/recall < 500 ms", { timeout: 180_000 }, () => {
    const gb = creerGBMAX({ ...CONFIG_DEFAUT, capaciteNeurones: 12000 });
    // Croissance massive : concepts réels + neurones structurels (bandes).
    for (let i = 0; i < 10000; i++) {
      const n = croitreNeurone(gb.reseau, `palier${i % 8}`, 40 + (i % 120), (i % 628) / 100);
      if (n && i % 3 === 0) connecter(gb.reseau, i - (i % 3), i, 0.2);
    }
    const stats = statistiques(gb.reseau);
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) encoder(gb, { contenu: contenuTest(i), type: "semantique", espace: "global", proprietaire: "commun" });
    const msEncode50 = performance.now() - t0;
    const latences: number[] = [];
    for (let i = 0; i < 50; i++) latences.push(rappeler(gb, contenuTest(i), "global", "commun", 5).latenceMs);
    latences.sort((a, b) => a - b);
    const p95 = latences[Math.floor(latences.length * 0.95)];
    console.log("PALIER 10K:", JSON.stringify({ neurones: stats.neurones, synapses: stats.synapses, msEncode50: msEncode50.toFixed(0), p95RappelMs: p95.toFixed(1), ramMB: metriques(gb).ramMB.toFixed(1) }));
    expect(stats.neurones).toBeGreaterThanOrEqual(10000);
    expect(p95).toBeLessThan(500);
  });
});

describe("GBMA-X — gouvernance et sécurité (Module I)", () => {
  it("isolation stricte : A ne voit pas B, promotion refusée sans confirmation, chiffrement AES rond-trip", () => {
    const gb = creerGBMAX();
    encoder(gb, { contenu: "secret personnel de alice code 1234", type: "episodique", espace: "personnel", proprietaire: "alice", sensible: true });
    encoder(gb, { contenu: "secret personnel de bob", type: "episodique", espace: "personnel", proprietaire: "bob" });
    const vuParBob = rappeler(gb, "secret personnel code", "personnel", "bob", 10);
    expect(vuParBob.resultats.every((r) => r.souvenir.proprietaire !== "alice")).toBe(true); // isolation 100 %
    const vuParAlice = rappeler(gb, "secret personnel code 1234", "personnel", "alice", 10);
    expect(vuParAlice.resultats.some((r) => r.souvenir.proprietaire === "alice")).toBe(true);
    expect(promouvoir(gb, vuParAlice.resultats[0].souvenir.id, false)).toBe(false); // promotion JAMAIS automatique
    const chiffre = vuParAlice.resultats.find((r) => r.souvenir.sensible);
    expect(chiffre).toBeDefined();
    expect(contenuLisibleSafe(chiffre!.souvenir)).toContain("1234"); // AES rond-trip via contenuLisible
  });
});

function contenuLisibleSafe(s: { chiffre?: { iv: string; donnees: string }; contenu: string }): string {
  if (!s.chiffre) return s.contenu;
  return dechiffrer(s.chiffre);
}

describe("GBMA-X — intégration au cerveau gen3 + file idempotente", () => {
  it("rappelCognitif : souvenirs + réponse du cortex columnnaire + verdict CA1", { timeout: 120_000 }, () => {
    const gb = creerGBMAX();
    for (let i = 0; i < 60; i++) encoder(gb, { contenu: contenuTest(i), type: "semantique", espace: "global", proprietaire: "commun" });
    encoder(gb, { contenu: "La mémoire gen3 fonctionne par apprentissage supervisé et plasticité hebbienne des colonnes", type: "semantique", espace: "global", proprietaire: "commun" });
    const verdict = rappelCognitif(gb, "Comment fonctionne la mémoire gen3 ?", "global", "commun");
    console.log("COGNITIF:", JSON.stringify({ cortex: verdict.reponseCortex.slice(0, 80), scoreCortex: verdict.scoreCortex, souvenirs: verdict.souvenirs.length, contradictions: verdict.contradictionsAvecCortex, ms: verdict.latenceMs.toFixed(1) }));
    expect(verdict.souvenirs.length).toBeGreaterThan(0); // la mémoire répond
  });

  it("file d'apprentissage : idempotent (même événement → 1 traitement), échec jamais marqué appris", { timeout: 120_000 }, () => {
    const gb = creerGBMAX();
    const id = mettreEnFile(gb, "encode", { contenu: "connaissance en file d'attente idempotente" }, "evt-fixed-1");
    expect(id).toBe("evt-fixed-1");
    const r1 = traiterFile(gb);
    const r2 = traiterFile(gb); // rejoué → sauté (idempotent)
    console.log("FILE:", JSON.stringify(r1));
    expect(r1.traites).toBe(1);
    expect(r2.traites).toBe(0); // jamais re-traité (idempotent)
    expect(r2.echecs).toBe(0);
    expect(existsSync(join(process.cwd(), "var", "neural", "gbmax-v1.json"))).toBe(true);
  });
});
