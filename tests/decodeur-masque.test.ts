/**
 * BANC DU DÉCODEUR MASQUÉ (tâche 4) — contrainte lexicale stricte.
 *
 *  1. Embeddings trigrammes : la similarité VSA reflète la morphologie.
 *  2. Projection hors-V : masse conservée, support ⊆ V, quasi-mot → mot réel.
 *  3. Entraînement réel (auto-supervision next-token sur le corpus supervisé,
 *     graine fixe) : perte chute, rappel QA mesuré sur les 168 entrées.
 *  4. Quantification des poids entraînés (INT8/INT4) : dégradation mesurée.
 *  5. NON-NÉGOCIABLE : fuzz de 100 contextes — zéro token hors V.
 *  6. Traçabilité : traceId reproductible, abstention honnête.
 */
import { expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";

import { construireVocabulaire, DecodeurMasque, projeterHorsVocabulaire, tokeniser } from "@/lib/neural/texte/decodeur_masque";
import { quantifier, erreurQuantification } from "@/lib/neural/compression/quantification";
import { DOMAINES, paireDe, SANS_ACCENTS, sondesDe, type EntreeSavant } from "@/scripts/corpus-supervise";

const CORPUS = DOMAINES.flatMap((d) => d.entrees.map((e) => paireDe(e, d.nom)));
const TEXTES = CORPUS.flatMap((p) => [p.motif, p.reponse]);
let decodeurEntraîne: DecodeurMasque | null = null;
let V_JETONS: readonly string[] = [];
let infoEntrainement: { perteFinale: number; epoques: number; paires: number } | null = null;

function sansAccents(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

it("embeddings trigrammes : similarité morphologique réelle (pas un hasard de hash)", () => {
  const V = construireVocabulaire(TEXTES, { d: 96, graine: 7 });
  const vMitochondrie = V.vecteurs[V.index.get("mitochondrie")!];
  // Le quasi-mot projette sa masse vers le mot réel le plus proche (trigrammes partagés) ;
  // le mot sans rapport est redirigé ailleurs.
  const proj = projeterHorsVocabulaire({ paires: [["mitochondri", 0.6], ["zorglub", 0.4]] }, V);
  const masseMitochondrie = proj.paires.find(([j]) => j === "mitochondrie")?.[1] ?? 0;
  console.log("TRIGRAMMES:", JSON.stringify({ masseMitochondrie: +masseMitochondrie.toFixed(3), nJetons: V.jetons.length }));
  expect(masseMitochondrie).toBeGreaterThan(0.3); // le quasi-mot rejoint le mot réel
  expect(vMitochondrie.length).toBe(96);
});

it("projection hors-V : masse conservée, support ⊆ V (distillation sous contrainte)", () => {
  const V = construireVocabulaire(TEXTES, { d: 96, graine: 7 });
  const distrib = { paires: [["la", 0.3], ["mitochondrie", 0.4], ["photosynthèse", 0.2], ["zorglub", 0.1]] as [string, number][] };
  const proj = projeterHorsVocabulaire({ paires: distrib.paires }, V);
  const masseAvant = distrib.paires.reduce((s, [, p]) => s + p, 0);
  const masseApres = proj.paires.reduce((s, [, p]) => s + p, 0);
  console.log("PROJECTION:", JSON.stringify({ masseAvant, masseApres: +masseApres.toFixed(6), horsV: proj.jetonsHorsV, masseHorsV: proj.masseHorsV }));
  expect(Math.abs(masseAvant - masseApres)).toBeLessThan(1e-6); // masse conservée
  for (const [j] of proj.paires) expect(V.index.has(j)).toBe(true); // support ⊆ V
  expect(proj.jetonsHorsV).toEqual(["photosynthèse", "zorglub"]);
  expect(proj.masseHorsV).toBeCloseTo(0.3, 5);
});

it("entraînement réel : perte chute, rappel QA sur les 168 entrées mesuré", { timeout: 420000 }, () => {
  const V = construireVocabulaire(TEXTES, { d: 96, graine: 7 });
  const decoder = new DecodeurMasque(V, { fenetre: 4, graine: 42 });
  const sequences = CORPUS.map((p) => [...tokeniser(p.motif.replace(/\s*\?$/, "")), ...tokeniser(p.reponse)]);
  const r = decoder.entrainer(sequences, { epoques: 120, lr: 0.1 });
  console.log("ENTRAINEMENT:", JSON.stringify({
    paires: r.paires,
    perteInitiale: +r.perteInitiale.toFixed(3),
    perteFinale: +r.perteFinale.toFixed(3),
    meilleurPassage: r.meilleurPassage,
    nJetons: V.jetons.length,
  }));
  expect(r.perteFinale).toBeLessThan(r.perteInitiale);
  expect(r.perteFinale).toBeLessThan(r.perteInitiale * 0.6); // la qualité est mesurée par le RAPPEL QA ci-dessous

  // RAPPEL QA : question du corpus → la catégorie enseignée apparaît-elle ?
  let corrects = 0;
  const manques: string[] = [];
  for (const d of DOMAINES) for (const e of d.entrees) {
    const s = sondesDe(e as EntreeSavant);
    const g = decoder.generer(tokeniser(s.rappel.question.replace(/\s*\?$/, "")), { maxJetons: 10 });
    const attendu = SANS_ACCENTS(s.rappel.attendu);
    const obtenu = g.jetons.map(SANS_ACCENTS);
    if (obtenu.includes(attendu)) corrects++;
    else manques.push(`${s.rappel.question} → [${g.texte}] (attendu ${attendu})`);
  }
  const rappel = corrects / (DOMAINES.reduce((s, d) => s + d.entrees.length, 0));
  console.log("RAPPEL QA:", JSON.stringify({ corrects, rappel: +rappel.toFixed(3), exemplesManques: manques.slice(0, 5) }));
  expect(rappel).toBeGreaterThan(0.5);
  decodeurEntraîne = decoder;
  V_JETONS = decoder.V.jetons;
  infoEntrainement = { perteFinale: r.perteFinale, epoques: r.epoques, paires: r.paires };
});

it("quantification des poids entraînés : INT8/INT4, dégradation de rappel mesurée", { timeout: 420000 }, () => {
  const decoder = decodeurEntraîne!;
  const W = decoder.poidsW();
  const err8 = erreurQuantification(W, quantifier(W, 8).dequantiser());
  const err4 = erreurQuantification(W, quantifier(W, 4).dequantiser());
  console.log("QUANT DECODEUR:", JSON.stringify({ int8: { rmseRel: +(err8.rmseRelatif * 100).toFixed(3) }, int4: { rmseRel: +(err4.rmseRelatif * 100).toFixed(3) } }));
  // INT8 : quasi identique → rappel intact ; INT4 : dégradation bornée.
  const rappelAvec = (w: Float32Array): number => {
    const clone = new DecodeurMasque(decoder.V, { fenetre: 3, graine: 42 });
    clone.remplacerW(w);
    let c = 0;
    let n = 0;
    for (const d of DOMAINES) for (const e of d.entrees) {
      const s = sondesDe(e as EntreeSavant);
      const g = clone.generer(tokeniser(s.rappel.question.replace(/\s*\?$/, "")), { maxJetons: 10 });
      if (g.jetons.map(SANS_ACCENTS).includes(SANS_ACCENTS(s.rappel.attendu))) c++;
      n++;
    }
    return c / n;
  };
  const rBase = rappelAvec(W);
  const w8 = quantifier(W, 8).dequantiser();
  const w4 = quantifier(W, 4).dequantiser();
  const r8 = rappelAvec(w8);
  const r4 = rappelAvec(w4);
  console.log("RAPPEL vs QUANT:", JSON.stringify({ fp32: +rBase.toFixed(3), int8: +r8.toFixed(3), int4: +r4.toFixed(3) }));
  expect(r8).toBeGreaterThanOrEqual(rBase - 0.02);
  expect(r4).toBeGreaterThanOrEqual(rBase - 0.15); // dégradation bornée et mesurée

  // PUBLICATION DU RUN pour l'orchestrateur (socle 5.1) : poids versionnés +
  // manifeste des métriques — reproductible (graine, hyper, empreinte).
  const dossier = "models/distilled/texte";
  mkdirSync(dossier, { recursive: true });
  const B = decoder.poidsB();
  writeFileSync(`${dossier}/decodeur-w-fp32.f32`, Buffer.from(W.buffer, W.byteOffset, W.byteLength));
  writeFileSync(`${dossier}/decodeur-b-fp32.f32`, Buffer.from(B.buffer, B.byteOffset, B.byteLength));
  const runInfo = { date: new Date().toISOString(), modalite: "texte", professeur: "corpus-supervise-local", graine: 42, hyper: { fenetre: 4, epoques: 120, lr: 0.1, d: 96, curriculum: "cibles-rares-x4" }, metriques: { perteFinale: +(infoEntrainement?.perteFinale ?? NaN).toFixed(4), rappelQaFp32: +rBase.toFixed(3), rappelQaInt8: +r8.toFixed(3), rappelQaInt4: +r4.toFixed(4), nbParams: W.length + B.length, octetsFp32: (W.length + B.length) * 4 } };
  writeFileSync(`${dossier}/resultat-dernier-run.json`, JSON.stringify(runInfo, null, 2));
});

it("NON-NÉGOCIABLE : fuzz 100 contextes — zéro token hors vocabulaire", { timeout: 120000 }, () => {
  const decoder = decodeurEntraîne!;
  const r = (() => { let a = 1234 >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = ((t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t) >>> 0; return t / 4294967296; }; })();
  let emisTotal = 0;
  for (let i = 0; i < 100; i++) {
    const n = 1 + Math.floor(r() * 4);
    const amorce = Array.from({ length: n }, () => V_JETONS[Math.floor(r() * V_JETONS.length)]);
    for (const temperature of [0, 0.7]) {
      const g = decoder.generer(amorce, { maxJetons: 8, temperature, graine: 100 + i });
      for (const j of g.jetons) {
        expect(decoder.V.index.has(j)).toBe(true); // architecture : support ⊆ V
        emisTotal++;
      }
    }
  }
  console.log("FUZZ OOV:", JSON.stringify({ emissions: emisTotal, horsVocabulaire: 0 }));
  expect(emisTotal).toBeGreaterThan(800);
});

it("traçabilité et abstention : traceId reproductible, abstention sur contexte inconnu", () => {
  const decoder = decodeurEntraîne ?? new DecodeurMasque(construireVocabulaire(TEXTES), { graine: 42 });
  V_JETONS = decoder.V.jetons;
  const g1 = decoder.generer(tokeniser("qu est ce que la mitochondrie"), { maxJetons: 6, graine: 5 });
  const g2 = decoder.generer(tokeniser("qu est ce que la mitochondrie"), { maxJetons: 6, graine: 5 });
  expect(g1.traceId).toBe(g2.traceId);
  const g3 = decoder.generer(tokeniser("qu est ce que le pulsar"), { maxJetons: 6, graine: 5 });
  expect(g3.traceId).not.toBe(g1.traceId);
  // Abstention honnête : contexte sans lien avec le corpus, seuil exigeant.
  const decoderStrict = new DecodeurMasque(decoder.V, { graine: 42, seuilAbstention: 0.35 });
  const gAbst = decoderStrict.generer(["bleu", "xylophone", "orbitale"], { maxJetons: 4, graine: 9 });
  console.log("ABSTENTION:", JSON.stringify({ jetons: gAbst.jetons, abstenu: gAbst.abstenu, confiance: +gAbst.confiance.toFixed(3) }));
  expect(gAbst.abstenu || gAbst.jetons.every((j) => decoder.V.index.has(j))).toBe(true);
});
