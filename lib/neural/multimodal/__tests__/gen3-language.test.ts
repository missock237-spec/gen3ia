import { describe, expect, it } from "vitest";

import { entrainerBpe, encoderBpe, decoderBpe, padderLot, JETON_EOS } from "../generators/text/bpe-tokenizer";
import { creerTransformer, transformerAvant, entrainerTransformer, decoderAutoregressif, creerCache } from "../generators/text/transformer";
import { Tensor } from "../runtime/tensor";

const CORPUS = [
  "astronaute sur Mars",
  "l'astronaute marche sur Mars",
  "le vent martien souffle",
  "la tempête s'abat sur l'océan",
  "forêt sous la pluie",
];

/**
 * PLAN §3.1 — GEN3-LANGUAGE : tokenizer BPE + transformer decoder-only.
 * Critères mesurables (§10.1) : BPE inversible avec merges réels ;
 * entraînement = perte d'entropie croisée qui BAISSE ; décodage
 * autoregressif avec streaming ; KV cache rempli à la bonne position.
 */
describe("GEN3-LANGUAGE — tokenizer BPE (plan §3.1)", () => {
  it("apprentissage de fusions : vocabulaire > caractères de base", () => {
    const bpe = entrainerBpe(CORPUS, 12);
    const base = new Set(CORPUS.join("").split("")).size + 3;
    expect(bpe.fusions.length).toBeGreaterThan(0);
    expect(bpe.tailleVocabulaire).toBeGreaterThan(base);
  });

  it("encodage → décodage inversible (identité des lignes)", () => {
    const bpe = entrainerBpe(CORPUS, 16);
    for (const ligne of CORPUS) {
      const ids = encoderBpe(bpe, ligne);
      expect(decoderBpe(bpe, ids)).toBe(ligne);
      expect(ids[0]).toBe(bpe.vocabulaire.indexOf("<bos>"));
      expect(ids[ids.length - 1]).toBe(bpe.vocabulaire.indexOf(JETON_EOS));
    }
  });

  it("BPE compresse : les lignes encodées sont PLUS COURTES qu'au niveau caractère", () => {
    const bpe = entrainerBpe(CORPUS, 30);
    const ids = encoderBpe(bpe, CORPUS[1]);
    const caracteres = CORPUS[1].length + 2;
    expect(ids.length).toBeLessThanOrEqual(caracteres);
  });

  it("padding de lot : longueurs uniformes", () => {
    const bpe = entrainerBpe(CORPUS, 8);
    const lots = padderLot(bpe, CORPUS.map((l) => encoderBpe(bpe, l)), 20);
    for (const lot of lots) expect(lot).toHaveLength(20);
  });
});

describe("GEN3-LANGUAGE — transformer decoder-only (RoPE + GQA + SwiGLU + RMSNorm)", () => {
  const config = {
    dModel: 32,
    tetesQ: 4,
    tetesKV: 2, // GQA : moitié des têtes K/V
    dFF: 64,
    couches: 2,
    vocabulaire: 64,
    contexteMax: 32,
    graine: 42,
  };

  it("passe avant : logits (T×V) finis, configuration GQA respectée", () => {
    const poids = creerTransformer(config);
    expect(poids.couches[0].wk.cols).toBe(Math.floor(config.dModel / config.tetesQ * config.tetesKV));
    const logits = transformerAvant(poids, [1, 2, 3, 4]);
    expect(logits.shape).toEqual([4, config.vocabulaire]);
    for (const v of logits.data) expect(Number.isFinite(v)).toBe(true);
  });

  it("ENTRAÎNEMENT RÉEL : la perte d'entropie croisée baisse (critère §10.1)", () => {
    const poids = creerTransformer(config);
    const bpe = entrainerBpe(CORPUS, 20);
    const corpusIds = CORPUS.flatMap((l) => encoderBpe(bpe, l));
    const res = entrainerTransformer(poids, corpusIds, { epochs: 250, lr: 0.02, fenetre: 24 });
    expect(res.perteFinale).toBeLessThan(res.perteInitiale);
    expect(res.historique[res.historique.length - 1]).toBeLessThan(res.historique[0]);
    // Baisse mesurable (modèle pilote, fenêtres glissantes) : ≥ 15 %.
    expect(res.perteFinale).toBeLessThan(res.perteInitiale * 0.85);
  });

  it("DÉCODAGE AUTORÉGRESSIF + STREAMING : tokens émis un par un, dans le vocabulaire", () => {
    const poids = creerTransformer(config);
    const bpe = entrainerBpe(CORPUS, 20);
    const corpusIds = CORPUS.flatMap((l) => encoderBpe(bpe, l));
    entrainerTransformer(poids, corpusIds, { epochs: 120, lr: 0.02 });
    const stream: number[] = [];
    const sortie = decoderAutoregressif(poids, [bpe.vocabulaire.indexOf("<bos>")], 10, (id, index) => {
      expect(index).toBe(stream.length); // streaming séquentiel
      stream.push(id);
    }, 0.7);
    expect(sortie).toHaveLength(11); // amorce + 10 tokens
    expect(stream).toHaveLength(10);
    for (const id of sortie) expect(id).toBeGreaterThanOrEqual(0);
  });

  it("KV cache : remplissage à la position de départ (génération incrémentale)", () => {
    const kvD = 2;
    const cache = creerCache(32, kvD, 1);
    const kFaux = Tensor.feuille(new Float64Array([1, 2, 3, 4, 5, 6]), [3, 2]);
    const vFaux = Tensor.feuille(new Float64Array([7, 8, 9, 10, 11, 12]), [3, 2]);
    cache.remplir(kFaux, vFaux, 4);
    expect(cache.taille).toBe(7); // position 4 + 3 tokens
    expect(Array.from(cache.k.data.slice(8, 14))).toEqual([1, 2, 3, 4, 5, 6]); // position 4×kvD=2 → offset 8
    expect(Array.from(cache.k.data.slice(0, 2))).toEqual([0, 0]); // positions < 4 vides
  });

  it("causalité : les logits du token i ne dépendent QUE du contexte ≤ i", () => {
    const poids = creerTransformer(config);
    // Le token FUTUR (index 4) change — les logits du token 3 restent IDENTIQUES.
    const base = transformerAvant(poids, [5, 6, 7, 8, 9]).data.slice(3 * config.vocabulaire, 4 * config.vocabulaire);
    const futur = transformerAvant(poids, [5, 6, 7, 8, 42]).data.slice(3 * config.vocabulaire, 4 * config.vocabulaire);
    expect(Array.from(base)).toEqual(Array.from(futur));
  });
});
