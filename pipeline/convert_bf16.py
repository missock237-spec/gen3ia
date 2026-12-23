#!/usr/bin/env python3
"""Convertit les bases SmolLM2 en bf16 et prépare les dossiers d'upload Kaggle
(kaggle/gen3ia-base-smollm2-135m et kaggle/gen3ia-base-smollm2-360m)."""
import os

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..")
TARGETS = [
    ("HuggingFaceTB/SmolLM2-135M-Instruct", os.path.join(REPO, "kaggle", "gen3ia-base-smollm2-135m")),
    ("HuggingFaceTB/SmolLM2-360M-Instruct", os.path.join(REPO, "kaggle", "gen3ia-base-smollm2-360m")),
]

for name, out in TARGETS:
    os.makedirs(out, exist_ok=True)
    model = AutoModelForCausalLM.from_pretrained(name, dtype=torch.bfloat16)
    tok = AutoTokenizer.from_pretrained(name)
    model.save_pretrained(out)
    tok.save_pretrained(out)
    n = sum(p.numel() for p in model.parameters())
    size = sum(os.path.getsize(os.path.join(r, f))
               for r, _, fs in os.walk(out) for f in fs)
    print(f"{name} -> {out} | {n/1e6:.0f}M params | {size/1e6:.0f} Mo sur disque",
          flush=True)
    del model

print("conversion bf16 terminée")
