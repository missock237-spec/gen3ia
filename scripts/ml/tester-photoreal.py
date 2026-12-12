"""TEST PHOTORÉALISTE v3 — pipeline complet diffusers (vérité terrain) d'abord,
UNet instrumenté par hook (entrées/sorties réelles capturées), puis chemin ONNX
du moteur gen3 sur ses propres latents. Compare latents/ε/x0/img étage par
étage pour localiser le divergent. Publie tous les PNG.
"""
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
    rgb = np.clip(img.transpose(1, 2, 0) / 2 + 0.5, 0, 1)
    Image.fromarray((rgb * 255).astype(np.uint8)).save(chemin)
    print(f"PNG {os.path.getsize(chemin)} octets → {chemin}", flush=True)


def main() -> int:
    import torch
    from diffusers import StableDiffusionPipeline

    os.makedirs("work", exist_ok=True)
    pipe = StableDiffusionPipeline.from_pretrained(
        "stabilityai/sd-turbo", torch_dtype=torch.float32,
        safety_checker=None, requires_safety_checker=False)

    # ── 1) PIPELINE COMPLET (vérité terrain) avec capture UNet par hook ──
    captures: list = []
    hook = pipe.unet.register_forward_hook(
        lambda m, inp, out: captures.append((inp[0].detach().numpy().copy(), out[0].detach().numpy().copy())))
    cap_vae: list = []
    hook_vae = pipe.vae.decoder.register_forward_hook(
        lambda m, inp, out: cap_vae.append(inp[0].detach().numpy().copy()))
    img_full = pipe(PROMPT_EN, num_inference_steps=1, guidance_scale=0.0).images[0]
    img_full.save("work/rendu-diffusers-complet.png")
    print(f"PNG {os.path.getsize('work/rendu-diffusers-complet.png')} octets → work/rendu-diffusers-complet.png (vérité terrain)", flush=True)
    hook.remove()
    hook_vae.remove()
    sample_pipe, eps_pipe = captures[0]
    latentes_finales = cap_vae[0]  # ce que le pipeline décode réellement
    print("scheduler timesteps:", pipe.scheduler.timesteps, "sigmas[:3]:", pipe.scheduler.sigmas[:3], "init_noise_sigma:", pipe.scheduler.init_noise_sigma, flush=True)
    stats("latents_pipe (entrée UNet réelle)", sample_pipe.flatten())
    stats("eps_pipe (sortie UNet réelle)", eps_pipe.flatten())
    sigma_init = float(pipe.scheduler.sigmas[0])
    x0_pipe = sample_pipe.reshape(1, CH, D, D) - sigma_init * eps_pipe.reshape(1, CH, D, D)
    stats("x0_pipe", x0_pipe.flatten())
    stats("latentes_finales_pipeline (×0.18215, entrée decoder)", latentes_finales.flatten())
    print("corr(x0_pipe/0.18215, latentes_finales) =", float(np.corrcoef(x0_pipe.flatten() / 0.18215, latentes_finales.flatten())[0, 1]), flush=True)
    print("|x0_pipe/0.18215 − latentes_finales| moyen =", float(np.abs(x0_pipe.flatten() / 0.18215 - latentes_finales.flatten()).mean()), flush=True)
    with torch.no_grad():
        img_pipe = pipe.vae.decode(torch.from_numpy(x0_pipe / 0.18215).float()).sample.numpy()[0]
    stats("img_pipe (x0_pipe → VAE)", img_pipe.flatten())
    sauver(img_pipe, "work/rendu-pipe-x0.png")
    ti = pipe.tokenizer(PROMPT_EN, padding="max_length", max_length=77, return_tensors="pt")
    with torch.no_grad():
        emb_ref = pipe.text_encoder(ti.input_ids)[0].numpy()
    stats("emb_ref (diffusers)", emb_ref)
    del pipe.unet, pipe.text_encoder, pipe.vae

    # ── 2) chemin ONNX du moteur gen3 (latents propres du moteur) ───────
    so = ort.SessionOptions()
    so.intra_op_num_threads = 4
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(f"{BASE}/tokenizer", local_files_only=True)
    enc = tok(PROMPT_EN, padding="max_length", max_length=77)
    ids = list(enc["input_ids"])
    if isinstance(ids[0], list):
        ids = ids[0]
    i_eos = ids.index(49407) if 49407 in ids else len(ids) - 1
    ids = [49407 if (i > i_eos or v == 0) else v for i, v in enumerate(ids)]
    clip = ort.InferenceSession(f"{BASE}/clip_fp32.onnx", sess_options=so)
    emb_onnx = clip.run(None, {"input_ids": np.array([ids], dtype=np.int64)})[0].astype(np.float32)
    del clip
    print("corr(emb_onnx, emb_ref) =", float(np.corrcoef(emb_onnx.flatten(), emb_ref.flatten())[0, 1]), "(≥0,99 = export CLIP sain)", flush=True)
    # FIX scale_model_input : entrée UNet = latents/√(σ²+1) (bruit ~unitaire)
    # — sur les MÊMES latentes que la vérité terrain (reconstruites du hook)
    facteur = (SIGMA_MAX**2 + 1) ** 0.5
    latents_full = (sample_pipe.flatten() * facteur).astype(np.float32)
    stats("latents_full (reconstruites du hook)", latents_full)
    entre_unet = (latents_full.reshape(1, CH, D, D) / facteur).astype(np.float16)
    unet = ort.InferenceSession(f"{BASE}/unet_fp16.onnx", sess_options=so)
    eps_onnx = unet.run(None, {
        "sample": entre_unet,
        "timestep": np.array([int(pipe.scheduler.timesteps[0])], dtype=np.int64),
        "encoder_hidden_states": emb_onnx.astype(np.float16),
    })[0].astype(np.float32)
    del unet
    stats("eps_onnx", eps_onnx)
    corr = float(np.corrcoef(eps_onnx.flatten(), eps_pipe.flatten())[0, 1])
    print(f"corr(ε_onnx, ε_pipe) mêmes latentes + entrée normalisée = {corr:.4f} (≥0,99 attendu)", flush=True)
    vae = ort.InferenceSession(f"{BASE}/vae_fp32.onnx", sess_options=so)
    x0_onnx = latents_full.reshape(1, CH, D, D) - SIGMA_MAX * eps_onnx.reshape(1, CH, D, D)
    img_onnx = vae.run(None, {"latent_sample": x0_onnx / 0.18215})[0][0]
    img_vae_check = vae.run(None, {"latent_sample": (x0_pipe / 0.18215).astype(np.float32)})[0][0]
    print("corr(img_vae_onnx, img_pipe) =", float(np.corrcoef(img_vae_check.flatten(), img_pipe.flatten())[0, 1]), "(≥0,99 = export VAE sain)", flush=True)
    del vae
    stats("img_onnx", img_onnx.flatten())
    sauver(img_onnx, "work/rendu-onnx.png")
    print("corr(img_onnx, img_pipe) =", float(np.corrcoef(img_onnx.flatten(), img_pipe.flatten())[0, 1]), flush=True)
    print("PHOTOREAL_OK", flush=True)
    return 0


sys.exit(main())
