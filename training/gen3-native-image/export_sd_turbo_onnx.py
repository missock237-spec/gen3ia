#!/usr/bin/env python3
"""Merge a Gen3ia SD-Turbo LoRA and export the runtime-compatible CPU ONNX UNet.

The exported graph has exactly the three inputs consumed by
lib/neural/multimodal/fournisseur-photoreal.ts:
sample [1,4,64,64] fp32, timestep [1] int64,
encoder_hidden_states [1,77,1024] fp32 -> sample [1,4,64,64] fp32.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import torch


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="Export ONNX CPU du UNet SD-Turbo adapté par Gen3ia.")
    parser.add_argument("--base-model", default="stabilityai/sd-turbo")
    parser.add_argument("--adapter", required=True, help="Dossier PEFT produit par train_sd_turbo_lora.py.")
    parser.add_argument("--output", required=True, help="Dossier de livraison contenant unet_fp32.onnx.")
    parser.add_argument("--opset", type=int, default=17)
    parser.add_argument("--cpu-smoke", action="store_true", help="Exécute une inférence ONNX de contrôle sur CPU après export.")
    args = parser.parse_args()
    if not torch.cuda.is_available():
        raise SystemExit("GPU CUDA obligatoire pour fusionner et exporter le UNet ; l'inférence finale reste CPU.")

    try:
        import onnx
        from diffusers import UNet2DConditionModel
        from peft import PeftModel
    except ImportError as exc:
        raise SystemExit(f"Dépendance absente : {exc}. Installez requirements-gpu.txt.") from exc

    base = UNet2DConditionModel.from_pretrained(args.base_model, subfolder="unet", torch_dtype=torch.float16)
    adapter = PeftModel.from_pretrained(base, args.adapter)
    merged = adapter.merge_and_unload().eval().cuda().float()
    if int(merged.config.in_channels) != 4 or int(merged.config.cross_attention_dim) != 1024:
        raise SystemExit("Le modèle fusionné ne respecte pas le contrat ONNX Gen3ia (4 canaux, cross_attention_dim=1024).")

    time_dim = int(merged.config.time_cond_proj_dim or 0)
    class RuntimeUNet(torch.nn.Module):
        def __init__(self, unet, guidance_dim: int):
            super().__init__()
            self.unet = unet
            if guidance_dim:
                half = guidance_dim // 2
                frequencies = torch.exp(
                    torch.arange(half, dtype=torch.float32, device="cuda") *
                    (-torch.log(torch.tensor(10000.0, device="cuda")) / max(1, half - 1))
                )
                # SD-Turbo runtime uses guidance_scale=0, hence embedding(0 - 1).
                # Diffusers get_guidance_scale_embedding multiplie w par 1000.
                args = -1000.0 * frequencies
                embedding = torch.cat([torch.sin(args), torch.cos(args)], dim=0)
                if guidance_dim % 2:
                    embedding = torch.nn.functional.pad(embedding, (0, 1))
                self.register_buffer("timestep_cond_fixed", embedding[None].float())
            else:
                self.timestep_cond_fixed = None

        def forward(self, sample, timestep, encoder_hidden_states):
            kwargs = {"encoder_hidden_states": encoder_hidden_states, "return_dict": False}
            if self.timestep_cond_fixed is not None:
                kwargs["timestep_cond"] = self.timestep_cond_fixed.expand(sample.shape[0], -1)
            return self.unet(sample, timestep, **kwargs)[0]

    model = RuntimeUNet(merged, time_dim).eval().cuda().float()
    sample = torch.randn(1, 4, 64, 64, device="cuda", dtype=torch.float32)
    timestep = torch.tensor([999], device="cuda", dtype=torch.int64)
    hidden = torch.randn(1, 77, 1024, device="cuda", dtype=torch.float32)
    output_dir = Path(args.output).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    onnx_path = output_dir / "unet_fp32.onnx"
    torch.onnx.export(
        model,
        (sample, timestep, hidden),
        str(onnx_path),
        input_names=["sample", "timestep", "encoder_hidden_states"],
        output_names=["out_sample"],
        opset_version=args.opset,
        do_constant_folding=True,
        dynamo=False,
    )
    graph = onnx.load(str(onnx_path))
    onnx.checker.check_model(graph)
    cpu_smoke_passed = False
    if args.cpu_smoke:
        import numpy as np
        import onnxruntime as ort
        session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
        inputs = {item.name: item for item in session.get_inputs()}
        expected = {
            "sample": ("tensor(float)", [1, 4, 64, 64]),
            "timestep": ("tensor(int64)", [1]),
            "encoder_hidden_states": ("tensor(float)", [1, 77, 1024]),
        }
        for name, (dtype, shape) in expected.items():
            if name not in inputs or inputs[name].type != dtype or list(inputs[name].shape) != shape:
                raise SystemExit(f"Contrat ONNX incompatible pour {name}: {inputs.get(name)}")
        sample_cpu = np.zeros((1, 4, 64, 64), dtype=np.float32)
        timestep_cpu = np.array([999], dtype=np.int64)
        hidden_cpu = np.zeros((1, 77, 1024), dtype=np.float32)
        outputs = session.run(None, {
            "sample": sample_cpu,
            "timestep": timestep_cpu,
            "encoder_hidden_states": hidden_cpu,
        })
        if not outputs or list(outputs[0].shape) != [1, 4, 64, 64]:
            raise SystemExit("L'inférence CPU ONNX a renvoyé une forme de sortie invalide.")
        cpu_smoke_passed = True
    manifest = {
        "format": "gen3ia-photoreal-cpu-unet-v2", 
        "base_model": args.base_model,
        "adapter_dir": str(Path(args.adapter).resolve()),
        "file": "unet_fp32.onnx",
        "sha256": sha256(onnx_path),
        "size_bytes": onnx_path.stat().st_size,
        "cpu_smoke_passed": cpu_smoke_passed,
        "execution_provider": "CPUExecutionProvider",
        "runtime_contract": {
            "provider": "CPUExecutionProvider",
            "inputs": {
                "sample": {"dtype": "float32", "shape": [1, 4, 64, 64]}, 
                "timestep": {"dtype": "int64", "shape": [1]},
                "encoder_hidden_states": {"dtype": "float32", "shape": [1, 77, 1024]}, 
            },
            "output": {"name": "out_sample", "dtype": "float32", "shape": [1, 4, 64, 64]}, 
            "guidance_scale": 0.0,
        },
        "note": "UNet FP32 pour CPUExecutionProvider. Adaptateur fusionné dans le UNet SD-Turbo préentraîné ; non entraîné de zéro.",
    }
    (output_dir / "model_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"onnx": str(onnx_path), "sha256": manifest["sha256"], "size_bytes": manifest["size_bytes"]}, indent=2))


if __name__ == "__main__":
    main()
