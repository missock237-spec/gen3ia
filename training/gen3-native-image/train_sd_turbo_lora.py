#!/usr/bin/env python3
"""GPU-only LoRA fine-tuning for the SD-Turbo UNet used by Gen3ia's CPU runtime.

Dataset contract:
  DATASET/train.jsonl and optional DATASET/validation.jsonl
  each row: {"image_path": "images/0001.jpg", "caption": "..."}

This is a compatibility fine-tuning stage on SD-Turbo, NOT a from-scratch
Gen3ia foundation model. It exports a PEFT adapter; export_sd_turbo_onnx.py
merges that adapter into the exact base UNet and creates the ONNX artifact.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import random
from pathlib import Path
from typing import Any

BASE_MODEL = "stabilityai/sd-turbo"


def require_cuda(min_vram_gb: float, torch_module: Any | None = None) -> tuple[Any, str, float]:
    if torch_module is None:
        try:
            import torch as torch_module
        except ImportError as exc:
            raise SystemExit("PyTorch absent : installez requirements-gpu.txt sur le worker GPU.") from exc
    torch = torch_module
    if not torch.cuda.is_available():
        raise SystemExit("GPU CUDA obligatoire : l'entraînement image sur CPU est volontairement interdit.")
    props = torch.cuda.get_device_properties(0)
    vram = props.total_memory / (1024**3)
    if vram < min_vram_gb:
        raise SystemExit(f"VRAM insuffisante : {vram:.1f} Go détectés, {min_vram_gb:.1f} Go requis.")
    return torch, str(props.name), vram


def read_manifest(dataset_dir: Path, split: str) -> list[dict[str, str]]:
    path = dataset_dir / f"{split}.jsonl"
    if not path.is_file():
        if split == "validation":
            return []
        raise SystemExit(f"Manifest introuvable : {path}")
    rows: list[dict[str, str]] = []
    for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            raise SystemExit(f"{path}:{line_no}: JSON invalide : {exc}") from exc
        image_path = row.get("image_path")
        caption = row.get("caption")
        if not isinstance(image_path, str) or not image_path.strip():
            raise SystemExit(f"{path}:{line_no}: image_path absent.")
        if not isinstance(caption, str) or len(caption.strip()) < 3:
            raise SystemExit(f"{path}:{line_no}: caption absente ou trop courte.")
        resolved = (dataset_dir / image_path).resolve()
        if dataset_dir.resolve() not in resolved.parents or not resolved.is_file():
            raise SystemExit(f"{path}:{line_no}: chemin image absent ou hors dataset : {image_path}")
        rows.append({"image_path": str(resolved), "caption": caption.strip()[:1000]})
    if split == "train" and not rows:
        raise SystemExit("Le split train ne contient aucun exemple valide.")
    return rows


def guidance_embedding(torch: Any, guidance_scale: float, dimension: int, device: Any):
    import math
    half = dimension // 2
    # Même convention que Diffusers get_guidance_scale_embedding :
    # w = (guidance_scale - 1) * 1000 avant l'encodage sinusoïdal.
    values = torch.tensor([(guidance_scale - 1.0) * 1000.0], device=device, dtype=torch.float32)
    frequencies = torch.exp(
        torch.arange(half, device=device, dtype=torch.float32) * (-math.log(10000.0) / max(1, half - 1))
    )
    args = values[:, None] * frequencies[None, :]
    embedding = torch.cat([torch.sin(args), torch.cos(args)], dim=-1)
    if dimension % 2:
        embedding = torch.nn.functional.pad(embedding, (0, 1))
    return embedding


def main() -> None:
    parser = argparse.ArgumentParser(description="Entraînement LoRA SD-Turbo Gen3ia — GPU CUDA uniquement.")
    parser.add_argument("--dataset", required=True, help="Dossier contenant train.jsonl, images et validation.jsonl optionnel.")
    parser.add_argument("--output", default="outputs/gen3ia-sd-turbo")
    parser.add_argument("--base-model", default=BASE_MODEL)
    parser.add_argument("--steps", type=int, default=1500)
    parser.add_argument("--learning-rate", type=float, default=1e-5)
    parser.add_argument("--rank", type=int, default=8)
    parser.add_argument("--resolution", type=int, default=512)
    parser.add_argument("--min-vram-gb", type=float, default=8.0)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--save-every", type=int, default=250)
    args = parser.parse_args()

    if (
        args.steps < 1
        or args.rank < 1
        or args.resolution != 512
        or args.save_every < 1
        or args.learning_rate <= 0
        or args.min_vram_gb <= 0
    ):
        raise SystemExit("Paramètres invalides : steps/rank/save-every/learning-rate/min-vram doivent être positifs et la résolution runtime est fixée à 512.")
    torch, gpu_name, vram_gb = require_cuda(args.min_vram_gb)

    try:
        from PIL import Image
        from diffusers import AutoencoderKL, DDPMScheduler, UNet2DConditionModel
        from peft import LoraConfig, get_peft_model
        from transformers import AutoTokenizer, CLIPTextModel
    except ImportError as exc:
        raise SystemExit(f"Dépendance absente : {exc}. Installez requirements-gpu.txt.") from exc

    dataset_dir = Path(args.dataset).resolve()
    train_rows = read_manifest(dataset_dir, "train")
    val_rows = read_manifest(dataset_dir, "validation")
    output_dir = Path(args.output).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    torch.manual_seed(args.seed)
    torch.cuda.manual_seed_all(args.seed)
    dtype = torch.float16
    device = torch.device("cuda:0")

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, subfolder="tokenizer")
    text_encoder = CLIPTextModel.from_pretrained(args.base_model, subfolder="text_encoder", torch_dtype=dtype).to(device).eval()
    vae = AutoencoderKL.from_pretrained(args.base_model, subfolder="vae", torch_dtype=dtype).to(device).eval()
    scheduler = DDPMScheduler.from_pretrained(args.base_model, subfolder="scheduler")
    unet = UNet2DConditionModel.from_pretrained(args.base_model, subfolder="unet", torch_dtype=dtype).to(device)
    if int(unet.config.in_channels) != 4 or int(unet.config.cross_attention_dim) != 1024:
        raise SystemExit(
            f"Architecture incompatible avec le runtime Gen3ia : in_channels={unet.config.in_channels}, "
            f"cross_attention_dim={unet.config.cross_attention_dim} (attendus 4 et 1024)."
        )
    text_encoder.requires_grad_(False)
    vae.requires_grad_(False)
    unet.requires_grad_(False)
    unet.enable_gradient_checkpointing()
    if hasattr(unet, "enable_xformers_memory_efficient_attention"):
        try:
            unet.enable_xformers_memory_efficient_attention()
        except Exception:
            pass

    lora_cfg = LoraConfig(
        r=args.rank,
        lora_alpha=args.rank * 2,
        lora_dropout=0.05,
        target_modules=["to_q", "to_k", "to_v", "to_out.0"],
    )
    unet = get_peft_model(unet, lora_cfg)
    unet.train()
    optimizer = torch.optim.AdamW(
        [p for p in unet.parameters() if p.requires_grad],
        lr=args.learning_rate,
        betas=(0.9, 0.999),
        weight_decay=0.01,
    )
    time_cond_dim = int(unet.config.time_cond_proj_dim or 0)
    timestep_cond = guidance_embedding(torch, 0.0, time_cond_dim, device).to(dtype) if time_cond_dim else None

    def load_batch(row: dict[str, str]):
        with Image.open(row["image_path"]) as source:
            image = source.convert("RGB")
            w, h = image.size
            side = min(w, h)
            image = image.crop(((w-side)//2, (h-side)//2, (w+side)//2, (h+side)//2))
            image = image.resize((args.resolution, args.resolution), Image.Resampling.LANCZOS)
            import numpy as np
            pixels = np.asarray(image, dtype="float32") / 127.5 - 1.0
        pixel_values = torch.from_numpy(pixels).permute(2, 0, 1).unsqueeze(0).to(device=device, dtype=dtype)
        tokens = tokenizer(row["caption"], padding="max_length", truncation=True, max_length=77, return_tensors="pt")
        input_ids = tokens.input_ids.to(device)
        with torch.no_grad():
            latents = vae.encode(pixel_values).latent_dist.sample() * vae.config.scaling_factor
            hidden = text_encoder(input_ids)[0]
        return latents, hidden

    rng = random.Random(args.seed)
    running_loss = 0.0
    for step in range(1, args.steps + 1):
        row = train_rows[rng.randrange(len(train_rows))]
        latents, hidden = load_batch(row)
        noise = torch.randn_like(latents)
        timesteps = torch.randint(0, scheduler.config.num_train_timesteps, (1,), device=device, dtype=torch.long)
        noisy = scheduler.add_noise(latents, noise, timesteps)
        target = noise if scheduler.config.prediction_type == "epsilon" else scheduler.get_velocity(latents, noise, timesteps)
        kwargs = {"encoder_hidden_states": hidden, "return_dict": False}
        if timestep_cond is not None:
            kwargs["timestep_cond"] = timestep_cond
        prediction = unet(noisy, timesteps, **kwargs)[0]
        loss = torch.nn.functional.mse_loss(prediction.float(), target.float())
        loss.backward()
        torch.nn.utils.clip_grad_norm_([p for p in unet.parameters() if p.requires_grad], 1.0)
        optimizer.step()
        optimizer.zero_grad(set_to_none=True)
        running_loss += float(loss.detach().item())

        if step % 25 == 0:
            average = running_loss / 25
            print(json.dumps({"step": step, "total_steps": args.steps, "train_loss": average, "gpu": gpu_name}), flush=True)
            running_loss = 0.0
        if step % args.save_every == 0 or step == args.steps:
            checkpoint = output_dir / f"checkpoint-{step}"
            checkpoint.mkdir(parents=True, exist_ok=True)
            unet.save_pretrained(checkpoint / "adapter", safe_serialization=True)
            torch.save(optimizer.state_dict(), checkpoint / "optimizer.pt")
            print(f"[gen3ia-image] checkpoint sauvegardé : {checkpoint}", flush=True)

    validation_loss = None
    if val_rows:
        unet.eval()
        validation_losses = []
        with torch.no_grad():
            for row in val_rows[:32]:
                val_latents, val_hidden = load_batch(row)
                val_noise = torch.randn_like(val_latents)
                val_timesteps = torch.randint(0, scheduler.config.num_train_timesteps, (1,), device=device, dtype=torch.long)
                val_noisy = scheduler.add_noise(val_latents, val_noise, val_timesteps)
                val_target = val_noise if scheduler.config.prediction_type == "epsilon" else scheduler.get_velocity(val_latents, val_noise, val_timesteps)
                val_kwargs = {"encoder_hidden_states": val_hidden, "return_dict": False}
                if timestep_cond is not None:
                    val_kwargs["timestep_cond"] = timestep_cond
                val_prediction = unet(val_noisy, val_timesteps, **val_kwargs)[0]
                validation_losses.append(float(torch.nn.functional.mse_loss(val_prediction.float(), val_target.float()).item()))
        if validation_losses:
            validation_loss = sum(validation_losses) / len(validation_losses)
            print(json.dumps({"validation_loss": validation_loss, "validation_samples": len(validation_losses)}), flush=True)

    adapter_dir = output_dir / "adapter"
    unet.save_pretrained(adapter_dir, safe_serialization=True)
    manifest = {
        "format": "gen3ia-sd-turbo-lora-v1",
        "base_model": args.base_model,
        "base_revision": None,
        "architecture": "StableDiffusion UNet2DConditionModel",
        "in_channels": int(unet.config.in_channels),
        "cross_attention_dim": int(unet.config.cross_attention_dim),
        "time_cond_proj_dim": time_cond_dim or None,
        "resolution": args.resolution,
        "steps": args.steps,
        "rank": args.rank,
        "learning_rate": args.learning_rate,
        "dataset_train_examples": len(train_rows),
        "dataset_validation_examples": len(val_rows),
        "validation_loss_first_32": validation_loss,
        "gpu": gpu_name,
        "gpu_vram_gb": round(vram_gb, 2),
        "seed": args.seed,
        "adapter_sha256": None,
        "note": "Fine-tuning LoRA d'un backbone SD-Turbo préentraîné ; ce n'est pas un modèle Gen3ia entraîné de zéro.",
    }
    adapter_file = adapter_dir / "adapter_model.safetensors"
    if adapter_file.exists():
        manifest["adapter_sha256"] = hashlib.sha256(adapter_file.read_bytes()).hexdigest()
    (output_dir / "training_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"[gen3ia-image] entraînement terminé : {output_dir}", flush=True)


if __name__ == "__main__":
    main()
