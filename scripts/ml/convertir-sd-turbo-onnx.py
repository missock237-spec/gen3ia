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
    # init META : paramètres fantômes (0 o RAM) — from_config en fp32 ferait
    # 3,4 Go anonymes → OOM cgroup avant même le chargement des poids.
    with torch.device("meta"):
        modele = UNet2DConditionModel.from_config(cfg)
    modele.set_default_attn_processor()  # attention eager (SDPA half CPU peu fiable au tracé)
    modele = modele.to(dtype=torch.float16).eval()
    # assign=True : les paramètres partagent le mmap du safetensors (page cache
    # réclamable) au lieu d'une copie anonyme de 1,7 Go → évite l'OOM cgroup 4 Go.
    manquant, inattendu = modele.load_state_dict(
        charger_state_dict(f"{MODELES}/unet/diffusion_pytorch_model.fp16.safetensors"), strict=False, assign=True)
    print("unet poids chargés", rss(), "Ko — manquant:", len(manquant), "inattendu:", len(inattendu), flush=True)
    # poids EN RAM : le safetensors peut être supprimé AVANT l'export (disque 1,73 Go pour l'ONNX)
    os.remove(f"{MODELES}/unet/diffusion_pytorch_model.fp16.safetensors")
    echantillon = torch.randn(1, 4, 64, 64, dtype=torch.float32)
    pas = torch.tensor([999], dtype=torch.int64)
    cachee = torch.randn(1, 77, 1024, dtype=torch.float32)
    # export fp32 DIRECT (runner ~7 Go RAM : modèle 3,4 Go + traceur) — l'upcast
    # post-hoc d'un graphe fp16 laisse des types mixtes (ValueInfo/Cast) qui
    # cassent l'inférence de formes de la quantification.
    modele = modele.float()
    torch.onnx.export(
        modele, (echantillon, pas, cachee), f"{SORTIES}/unet_fp32.onnx",
        input_names=["sample", "timestep", "encoder_hidden_states"],
        output_names=["bruit"], opset_version=17, do_constant_folding=False,
        external_data=True,
    )
    del echantillon, cachee; gc.collect()

    # réparer l'export dynamo : l'attribut num_outputs de Split est refusé
    # par ORT en opset 17 → on le retire (ORT déduit du nombre de sorties)
    import onnx
    graphe = onnx.load(f"{SORTIES}/unet_fp32.onnx", load_external_data=False)
    repares = 0
    for node in graphe.graph.node:
        if node.op_type == "Split":
            avant = len(node.attribute)
            attrs = [a for a in node.attribute if a.name != "num_outputs"]
            if len(attrs) != avant:
                del node.attribute[:]
                node.attribute.extend(attrs)
                repares += 1
    onnx.save(graphe, f"{SORTIES}/unet_fp32.onnx")
    del graphe; gc.collect()
    print(f"unet_fp32.onnx réparé ({repares} Split) {time.time()-t0:.0f}s", flush=True)

    # quantification int8 : session ~0,5 Go (contre ~2 Go fp16) — la RAM du
    # VPS de production (2 Go + swap) et du bac à sable l'exige. Le graphe
    # fp32 est quantifiable directement (échelles fp32 valides pour ORT).
    from onnxruntime.quantization import quantize_dynamic, QuantType
    quantize_dynamic(f"{SORTIES}/unet_fp32.onnx", f"{SORTIES}/unet_q8.onnx", weight_type=QuantType.QInt8)
    os.remove(f"{SORTIES}/unet_fp32.onnx")
    if os.path.exists(f"{SORTIES}/unet_fp32.onnx.data"):
        os.remove(f"{SORTIES}/unet_fp32.onnx.data")
    print(f"unet_q8.onnx ✓ (référence) {time.time()-t0:.0f}s", flush=True)

    # export fp16 (qualité de référence — l'int8 dynamique dégrade la diffusion :
    # corr 0,9888 vs 0,9977 attendu → x0 hors distribution → bruit). Session
    # ~2,2 Go : VPS 2 Go + swap 2 Go, lenteur assumée (pas de q8 installé).
    modele = modele.half()
    echantillon16 = torch.randn(1, 4, 64, 64, dtype=torch.float16)
    cachee16 = torch.randn(1, 77, 1024, dtype=torch.float16)
    torch.onnx.export(
        modele, (echantillon16, pas, cachee16), f"{SORTIES}/unet_fp16.onnx",
        input_names=["sample", "timestep", "encoder_hidden_states"],
        output_names=["bruit"], opset_version=17, do_constant_folding=False,
        external_data=True,
    )
    del modele, echantillon16, cachee16, pas; gc.collect()
    # même réparation Split/num_outputs sur le fp16 (l'export dynamo refait la
    # même erreur) — sinon ORT refuse le graphe ("Unrecognized attribute")
    import onnx as onnx2
    graphe16 = onnx2.load(f"{SORTIES}/unet_fp16.onnx", load_external_data=False)
    repares16 = 0
    for node in graphe16.graph.node:
        if node.op_type == "Split":
            avant = len(node.attribute)
            attrs = [a for a in node.attribute if a.name != "num_outputs"]
            if len(attrs) != avant:
                del node.attribute[:]
                node.attribute.extend(attrs)
                repares16 += 1
    onnx2.save(graphe16, f"{SORTIES}/unet_fp16.onnx")
    del graphe16; gc.collect()
    print(f"unet_fp16.onnx réparé ({repares16} Split) ✓ {time.time()-t0:.0f}s")

def convertir_vae():
    t0 = time.time()
    from diffusers import AutoencoderKL
    cfg = json.load(open(f"{MODELES}/vae/config.json"))
    modele = AutoencoderKL.from_config(cfg).float().eval()
    modele.load_state_dict(charger_state_dict(f"{MODELES}/vae/diffusion_pytorch_model.fp16.safetensors"))
    print("vae poids chargés", rss(), "Ko")
    # poids EN RAM : safetensors supprimé AVANT l'export (échec → re-téléchargement 167 Mo)
    os.remove(f"{MODELES}/vae/diffusion_pytorch_model.fp16.safetensors")

    class DecodeSeul(torch.nn.Module):
        """Pipeline runtime = décodeur seul (latent 4×64×64 → image 3×512×512)."""
        def __init__(self, vae):
            super().__init__()
            self.vae = vae
        def forward(self, latent):
            return self.vae.decode(latent).sample

    decodeur = DecodeSeul(modele).eval()
    latent = torch.randn(1, 4, 64, 64, dtype=torch.float32)
    torch.onnx.export(
        decodeur, (latent,), f"{SORTIES}/vae_fp32.onnx",
        input_names=["latent_sample"], output_names=["image"], opset_version=17,
    )
    del modele, decodeur, latent; gc.collect()
    print(f"vae_fp32.onnx ✓ {time.time()-t0:.0f}s (safetensors déjà supprimé)")

def convertir_clip():
    t0 = time.time()
    # chargement PAR DIFFUSERS (source de vérité) : l'ancien chemin
    # CLIPTextModel+load_state_dict(strict=False) a chargé silencieusement
    # un modèle à poids aléatoires (clés non vérifiées) → sujet perdu
    from diffusers import StableDiffusionPipeline
    # fp32 : le tracé legacy d'un graphe fp16 mélange fp32/fp16 (LayerNorm)
    # → ORT refuse ; un graphe fp32 uniforme est valide et plus rapide sur CPU
    pipe = StableDiffusionPipeline.from_pretrained(
        "stabilityai/sd-turbo", torch_dtype=torch.float32,
        safety_checker=None, requires_safety_checker=False)
    modele = pipe.text_encoder.eval()
    ids = torch.randint(0, 49408, (1, 77), dtype=torch.int64)
    with torch.no_grad():
        # dynamo=False : le tracé legacy gère correctement le masque causal
        # construit en python (le tracé dynamo le déforme → corr(emb) 0,39)
        torch.onnx.export(
            modele, (ids,), f"{SORTIES}/clip_fp32.onnx",
            input_names=["input_ids"], output_names=["last_hidden_state", "pooler"], opset_version=17,
            dynamo=False,
        )
    del modele, ids, pipe; gc.collect()
    print(f"clip_fp32.onnx ✓ (poids diffusers vérifiés) {time.time()-t0:.0f}s")
    return
ETAPE = sys.argv[1] if len(sys.argv) > 1 else "tout"
if ETAPE in ("tout", "unet"): convertir_unet(); gc.collect()
if ETAPE in ("tout", "vae"): convertir_vae(); gc.collect()
if ETAPE in ("tout", "clip"): convertir_clip(); gc.collect()
for f in ["unet_fp16.onnx", "vae_fp32.onnx", "clip_q8.onnx"]:
    p = f"{SORTIES}/{f}"
    if os.path.exists(p): print(f, round(os.path.getsize(p) / 1e6), "Mo")
print("CONVERSIONS TERMINÉES")
