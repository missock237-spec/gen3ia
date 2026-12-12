"""TEST PHOTORÉALISTE + COMPARAISON RÉFÉRENCE diffusers (diagnostic décisif).
Chaque étage du moteur gen3 (exports ONNX) est confronté au pipeline HF
original (diffusers, vérité terrain) sur des ENTRÉES IDENTIQUES :
  1) embeddings CLIP  : onnx(clip_fp16)  vs diffusers.text_encoder
  2) ε UNet           : onnx(unet_fp16)  vs diffusers.unet  (corr décisive)
  3) image VAE        : onnx(vae_fp32)   vs diffusers.vae.decode
  4) image pipeline complet diffusers 1 pas (vérité terrain visuelle)
Lecture : corr(ε_onnx, ε_ref) ≥ 0,95 → exports sains (bug = math du moteur) ;
corr faible → bug d'export. Les PNG (onnx, référence, pipeline) sont publiés.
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
SIGMA_MAX = 14.6146


def stats(nom: str, a) -> None:
    print(f"{nom}: min={np.min(a):.2f} max={np.max(a):.2f} moy={np.mean(a):.3f} std={np.std(a):.3f}", flush=True)


def sauver(img: np.ndarray, chemin: str) -> None:
    """img [3,512,512] en [-1,1] → PNG."""
    rgb = np.clip(img.transpose(1, 2, 0) / 2 + 0.5, 0, 1)
    Image.fromarray((rgb * 255).astype(np.uint8)).save(chemin)
    print(f"PNG {os.path.getsize(chemin)} octets → {chemin}", flush=True)


def main() -> int:
    so = ort.SessionOptions()
    so.intra_op_num_threads = 4
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    os.makedirs("work", exist_ok=True)

    # latents IDENTIQUES pour les deux chemins — gaussienne N(0,1)×σ_max
    # (le moteur TS utilise Box-Muller : même distribution)
    g = np.random.default_rng(2166136261 % (2**32))
    latents = (g.standard_normal(CH * D * D) * SIGMA_MAX).astype(np.float32)
    stats("latents", latents)

    # ── 1) embeddings CLIP : ONNX vs diffusers ──────────────────────────
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(f"{BASE}/tokenizer", local_files_only=True)
    enc = tok(PROMPT_EN, padding="max_length", max_length=77)
    ids = list(enc["input_ids"])
    if isinstance(ids[0], list):
        ids = ids[0]
    i_eos = ids.index(49407) if 49407 in ids else len(ids) - 1
    ids = [49407 if (i > i_eos or v == 0) else v for i, v in enumerate(ids)]
    clip = ort.InferenceSession(f"{BASE}/clip_fp16.onnx", sess_options=so)
    emb_onnx = clip.run(None, {"input_ids": np.array([ids], dtype=np.int64)})[0].astype(np.float32)
    del clip
    stats("emb_onnx", emb_onnx)

    # ── 2) ε UNet : ONNX (fp16) ─────────────────────────────────────────
    unet = ort.InferenceSession(f"{BASE}/unet_fp16.onnx", sess_options=so)
    t0 = time.time()
    eps_onnx = unet.run(None, {
        "sample": latents.reshape(1, CH, D, D).astype(np.float16),
        "timestep": np.array([999], dtype=np.int64),
        "encoder_hidden_states": emb_onnx.astype(np.float16),
    })[0].astype(np.float32)
    print(f"ε onnx: {time.time()-t0:.0f}s", flush=True)
    stats("eps_onnx", eps_onnx)
    x0_onnx = latents.reshape(1, CH, D, D) - SIGMA_MAX * eps_onnx.reshape(1, CH, D, D)
    vae = ort.InferenceSession(f"{BASE}/vae_fp32.onnx", sess_options=so)
    img_onnx = vae.run(None, {"latent_sample": x0_onnx / 0.18215})[0][0]
    del unet, vae
    stats("img_onnx", img_onnx)
    sauver(img_onnx, "work/rendu-onnx.png")

    # ── référence diffusers (composants HF originaux, fp32 CPU) ─────────
    import torch
    from diffusers import StableDiffusionPipeline
    pipe = StableDiffusionPipeline.from_pretrained(
        "stabilityai/sd-turbo", torch_dtype=torch.float32,
        safety_checker=None, requires_safety_checker=False)
    pipe.scheduler.set_timesteps(1)
    ti = pipe.tokenizer(PROMPT_EN, padding="max_length", max_length=77, return_tensors="pt")
    with torch.no_grad():
        emb_ref = pipe.text_encoder(ti.input_ids)[0].numpy()
        stats("emb_ref", emb_ref)
        d_emb = float(np.abs(emb_onnx - emb_ref).mean())
        print(f"|emb_onnx−emb_ref| moyen = {d_emb:.4f}", flush=True)
        eps_ref = pipe.unet(
            torch.from_numpy(latents.reshape(1, CH, D, D)),
            pipe.scheduler.timesteps[0],
            encoder_hidden_states=torch.from_numpy(emb_ref),
        ).sample.numpy()
        stats("eps_ref", eps_ref)
        corr = float(np.corrcoef(eps_onnx.flatten(), eps_ref.flatten())[0, 1])
        print(f"corr(ε_onnx, ε_ref) = {corr:.4f}  (≥0,95 = exports sains)", flush=True)
        x0_ref = latents.reshape(1, CH, D, D) - SIGMA_MAX * eps_ref
        img_ref = pipe.vae.decode(torch.from_numpy(x0_ref / 0.18215)).sample.numpy()[0]
        stats("img_ref", img_ref)
        print(f"corr(img_onnx, img_ref) = {float(np.corrcoef(img_onnx.flatten(), img_ref.flatten())[0, 1]):.4f}", flush=True)
    del pipe.unet, pipe.text_encoder
    sauver(img_ref, "work/rendu-reference.png")

    # ── pipeline complet diffusers (vérité terrain visuelle, 1 pas) ─────
    img_full = pipe(PROMPT_EN, num_inference_steps=1, guidance_scale=0.0).images[0]
    img_full.save("work/rendu-diffusers-complet.png")
    print(f"PNG {os.path.getsize('work/rendu-diffusers-complet.png')} octets → work/rendu-diffusers-complet.png", flush=True)
    print("PHOTOREAL_OK", flush=True)
    return 0


sys.exit(main())
