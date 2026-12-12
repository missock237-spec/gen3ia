"""CONVERSION SD-Turbo → ONNX depuis les poids fp16 ModelScope (HF bloqué).

UNet : export fp16 (conv2d half CPU OK) — RAM 1,7 Go, pas d'upcast 3,4 Go impossible.
VAE  : upcast fp32 (évite les artefacts de décodage fp16) — 335 Mo.
CLIP : upcast fp32 puis quantification dynamique int8 (125 Mo) — accélère l'inférence.
Séquentiel + gc : RAM 3,1 Go disponible, disque 5,1 Go (safetensors supprimés après export).
"""
import gc, json, os, sys, time
import torch

MODELES = os.environ.get("GEN3_MODELES_DIR", "/home/z/my-project/work/modeles-sd/sd-turbo")
SORTIES = os.environ.get("GEN3_SORTIES_DIR", MODELES)  # onnx écrits à côté
RAM0 = lambda: torch.cuda is not None and 0 or 0
def rss(): return open("/proc/self/status").read().split("VmRSS:")[1].split()[0]

def charger_state_dict(chemin):
    from safetensors.torch import load_file
    return load_file(chemin)

def convertir_unet():
    t0 = time.time()
    from diffusers import UNet2DConditionModel
    cfg = json.load(open(f"{MODELES}/unet/config.json"))
    modele = UNet2DConditionModel.from_config(cfg)
    modele.set_default_attn_processor()  # attention eager (SDPA half CPU peu fiable au tracé)
    modele = modele.half().eval()
    manquant, inattendu = modele.load_state_dict(charger_state_dict(f"{MODELES}/unet/diffusion_pytorch_model.fp16.safetensors"), strict=False)
    print("unet poids chargés", rss(), "Ko — manquant:", len(manquant), "inattendu:", len(inattendu))
    echantillon = torch.randn(1, 4, 64, 64, dtype=torch.float16)
    pas = torch.tensor([999], dtype=torch.int64)
    cachee = torch.randn(1, 77, 1024, dtype=torch.float16)
    torch.onnx.export(
        modele, (echantillon, pas, cachee), f"{SORTIES}/unet_fp16.onnx",
        input_names=["sample", "timestep", "encoder_hidden_states"],
        output_names=["bruit"], opset_version=17, do_constant_folding=False,
    )
    del modele, echantillon, pas, cachee; gc.collect()
    os.remove(f"{MODELES}/unet/diffusion_pytorch_model.fp16.safetensors")  # disque
    print(f"unet_fp16.onnx ✓ {time.time()-t0:.0f}s (safetensors supprimé)")

def convertir_vae():
    t0 = time.time()
    from diffusers import AutoencoderKL
    cfg = json.load(open(f"{MODELES}/vae/config.json"))
    modele = AutoencoderKL.from_config(cfg).float().eval()
    modele.load_state_dict(charger_state_dict(f"{MODELES}/vae/diffusion_pytorch_model.fp16.safetensors"))
    print("vae poids chargés", rss(), "Ko")
    latent = torch.randn(1, 4, 64, 64, dtype=torch.float32)
    torch.onnx.export(
        modele, (latent,), f"{SORTIES}/vae_fp32.onnx",
        input_names=["latent_sample"], output_names=["image"], opset_version=17,
    )
    del modele, latent; gc.collect()
    os.remove(f"{MODELES}/vae/diffusion_pytorch_model.fp16.safetensors")  # disque
    print(f"vae_fp32.onnx ✓ {time.time()-t0:.0f}s (safetensors supprimé)")

def convertir_clip():
    t0 = time.time()
    from transformers import CLIPTextModel, CLIPTextConfig
    cfg = json.load(open(f"{MODELES}/text_encoder/config.json"))
    cfg_clip = {k: v for k, v in cfg.items() if not k.startswith("_")}
    modele = CLIPTextModel(CLIPTextConfig(**cfg_clip)).float().eval()
    modele.load_state_dict(charger_state_dict(f"{MODELES}/text_encoder/model.fp16.safetensors"), strict=False)
    print("clip poids chargés", rss(), "Ko")
    ids = torch.randint(0, 49408, (1, 77), dtype=torch.int64)
    torch.onnx.export(
        modele, (ids,), f"{SORTIES}/clip_fp32.onnx",
        input_names=["input_ids"], output_names=["last_hidden_state", "pooler"], opset_version=17,
    )
    del modele, ids; gc.collect()
    # quantification dynamique int8
    from onnxruntime.quantization import quantize_dynamic, QuantType
    quantize_dynamic(f"{SORTIES}/clip_fp32.onnx", f"{SORTIES}/clip_q8.onnx", weight_type=QuantType.QInt8)
    os.remove(f"{SORTIES}/clip_fp32.onnx")
    os.remove(f"{MODELES}/text_encoder/model.fp16.safetensors")  # disque
    print(f"clip_q8.onnx ✓ {time.time()-t0:.0f}s")

ETAPE = sys.argv[1] if len(sys.argv) > 1 else "tout"
if ETAPE in ("tout", "unet"): convertir_unet(); gc.collect()
if ETAPE in ("tout", "vae"): convertir_vae(); gc.collect()
if ETAPE in ("tout", "clip"): convertir_clip(); gc.collect()
for f in ["unet_fp16.onnx", "vae_fp32.onnx", "clip_q8.onnx"]:
    p = f"{SORTIES}/{f}"
    if os.path.exists(p): print(f, round(os.path.getsize(p) / 1e6), "Mo")
print("CONVERSIONS TERMINÉES")
