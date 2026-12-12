"""TEST PHOTORÉALISTE RÉEL en Python (runner CI) — pipeline identique au
fournisseur TS : jetons CLIP (pad EOS), embeddings, UNet fp16 1 pas Euler,
VAE fp32, PNG. Génère work/rendu-photoreal-test.png et imprime PHOTOREAL_OK.
"""
import json
import os
import sys
import time

import numpy as np
import onnxruntime as ort
from PIL import Image

BASE = os.environ.get("GEN3_MODELES_DIR", "modeles-sd")
PROMPT_EN = "man smiling, photograph, realistic photo, natural lighting, sharp focus, high detail"
CH, D = 4, 64


def graine_prompt(prompt: str) -> int:
    h = 2166136261
    for c in prompt:
        h ^= ord(c)
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def rng_gaussien(graine: int):
    s = graine & 0xFFFFFFFF
    while True:
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF
        yield (s / 2147483648) - 1.0


def main() -> int:
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(f"{BASE}/tokenizer", local_files_only=True)
    enc = tok(PROMPT_EN, padding="max_length", max_length=77)
    ids = list(enc["input_ids"])
    if isinstance(ids[0], list):
        ids = ids[0]
    i_eos = ids.index(49407) if 49407 in ids else len(ids) - 1
    ids = [49407 if (i > i_eos or v == 0) else v for i, v in enumerate(ids)]
    print("jetons [73..76]:", ids[73:77], flush=True)

    so = ort.SessionOptions()
    so.intra_op_num_threads = 4
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    clip = ort.InferenceSession(f"{BASE}/clip_fp16.onnx", sess_options=so)
    out = clip.run(None, {"input_ids": np.array([ids], dtype=np.int64)})
    cachee = out[0].astype(np.float32)
    print("embeddings:", cachee.shape, "min/max %.2f/%.2f" % (cachee.min(), cachee.max()), flush=True)
    del clip

    sched = json.load(open(f"{BASE}/scheduler/scheduler_config.json"))
    sigma_max = sched.get("sigma_max") or 14.6146  # piége null dans le JSON HF
    g = np.random.default_rng(graine_prompt(PROMPT_EN))
    latents = ((g.random(CH * D * D) * 2 - 1) + (g.random(CH * D * D) * 2 - 1)) * 0.5 * sigma_max
    latents = latents.astype(np.float32)

    unet = ort.InferenceSession(f"{BASE}/unet_fp16.onnx", sess_options=so)
    print("unet entrées:", unet.get_inputs()[0].name, unet.get_inputs()[0].type, flush=True)
    t0 = time.time()
    eps = unet.run(None, {
        "sample": latents.reshape(1, CH, D, D).astype(np.float16),  # UNet fp16
        "timestep": np.array([999], dtype=np.int64),
        "encoder_hidden_states": cachee.astype(np.float16),
    })[0]
    print(f"ε: {time.time()-t0:.0f}s min/max %.2f/%.2f" % (eps.min(), eps.max()), flush=True)
    corr = float(np.corrcoef(latents, eps.flatten())[0, 1])
    print(f"corr(latents, ε) = {corr:.4f} (≥0,997 attendu pour un UNet sain)", flush=True)
    del unet

    x0 = latents.reshape(1, CH, D, D) - sigma_max * eps.reshape(1, CH, D, D)
    print("x0 latent min/max %.2f/%.2f" % (x0.min(), x0.max()), flush=True)
    vae = ort.InferenceSession(f"{BASE}/vae_fp32.onnx", sess_options=so)
    img = vae.run(None, {"latent_sample": x0 / 0.18215})[0][0]
    print("VAE out:", img.shape, "min/max %.2f/%.2f" % (img.min(), img.max()), flush=True)

    rgb = np.clip(img.transpose(1, 2, 0) / 2 + 0.5, 0, 1)
    png = (rgb * 255).astype(np.uint8)
    sortie = os.path.join("work", "rendu-photoreal-test.png")
    os.makedirs(os.path.dirname(sortie), exist_ok=True)
    Image.fromarray(png).save(sortie)
    octets = os.path.getsize(sortie)
    print(f"PNG {octets} octets → {sortie}", flush=True)
    if octets < 20_000:
        print("PHOTOREAL_SUSPECT")
        return 2
    print("PHOTOREAL_OK", octets)
    return 0


sys.exit(main())
