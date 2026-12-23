#!/usr/bin/env python3
"""Évaluation de gen3ia-nano (étapes 4-5 du plan) :
 - perplexité sur le jeu de TEST tenu à l'écart, avant (baseline aléatoire)
   et après les 10 tours d'entraînement ;
 - courbe d'amélioration tour par tour (assimilation des nouvelles données) ;
 - génération d'échantillons sur des invites variées.
Imprime un tableau clair et sauvegarde data/logs/eval_results.json."""
import json, math, os, sys

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from train_nano_gpt import (NanoGPT, CTX, BATCH, build_vocab, enc, get_batch,
                            generate, read)

CORPUS = os.path.join(HERE, "..", "data", "corpus")
LOGD = os.path.join(HERE, "..", "data", "logs")
CKPT = os.path.join(HERE, "..", "checkpoints", "gen3ia_nano.pt")

torch.manual_seed(1)

PROMPTS = ["The ", "Q: How do I make tea?\nA:", "Le ", "Once upon a time",
           "The capital of France is "]


@torch.no_grad()
def test_ppl(model, te, nb=24):
    model.eval()
    losses = []
    for _ in range(nb):
        x, y = get_batch(te, bs=64)
        _, loss = model(x, y)
        losses.append(loss.item())
    model.train()
    l = sum(losses) / len(losses)
    return l, math.exp(l)


def main():
    train_text = read(os.path.join(CORPUS, "train.txt"))
    test_text = read(os.path.join(CORPUS, "test.txt"))
    stoi, itos = build_vocab(train_text)
    V = len(itos)
    te = enc(test_text, stoi)
    print(f"jeu de test: {len(te)/1e6:.2f}M caractères, vocab={V}", flush=True)

    # baseline : même architecture, poids aléatoires (avant entraînement)
    base = NanoGPT(V)
    bl, bp = test_ppl(base, te)

    results = {"test_loss_baseline": bl, "test_ppl_baseline": bp,
               "samples": {}, "curve": None}

    if os.path.exists(CKPT):
        model = NanoGPT(V)
        model.load_state_dict(torch.load(CKPT, weights_only=True))
        tl, tp = test_ppl(model, te)
        results["test_loss_gen3ia"] = tl
        results["test_ppl_gen3ia"] = tp
        gain = 100 * (1 - tp / bp)
        print(f"\n=== PERPLEXITÉ SUR LE TEST (tenu à l'écart) ===")
        print(f"baseline (poids aléatoires) : loss={bl:.3f}  ppl={bp:.1f}")
        print(f"gen3ia-nano (10 tours)      : loss={tl:.3f}  ppl={tp:.2f}")
        print(f"réduction de perplexité     : {gain:.1f}%")
        for p in PROMPTS:
            out = generate(model, stoi, itos, p, n=200)
            results["samples"][p] = out
            print(f"\n--- « {p}... » ---\n{out}")
    else:
        print("checkpoint absent : baseline seule")

    curve_path = os.path.join(LOGD, "train_curve.json")
    if os.path.exists(curve_path):
        curve = json.load(open(curve_path))
        results["curve"] = curve
        print("\n=== COURBE D'AMÉLIORATION (validation) ===")
        print(f"{'tour':>5} {'val_loss':>9} {'ppl':>7}")
        for c in curve:
            print(f"{c['tour']:>5} {c['val_loss']:>9.3f} {c['ppl']:>7.2f}")
        ok = all(curve[i+1]["val_loss"] <= curve[i]["val_loss"] + 0.02
                 for i in range(len(curve) - 1))
        print(f"amélioration monotone (tolérance 0.02): {'OUI' if ok else 'NON'}")

    with open(os.path.join(LOGD, "eval_results.json"), "w") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print("\nRésultats enregistrés dans eval_results.json")


if __name__ == "__main__":
    main()
