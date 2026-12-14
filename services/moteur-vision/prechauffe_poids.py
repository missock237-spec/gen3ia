#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PRÉCHAUFFE DES POIDS — télécharge SAM ViT-B et Depth-Anything V2-Small
dans le cache HF local du VPS (installés UNE FOIS, jamais re-téléchargés
à chaud). Vérifie aussi la présence des poids Real-ESRGAN."""

import os
import sys

HF_HOME = "/opt/gen3ia/modeles-vision/hf-cache"
os.environ.setdefault("HF_HOME", HF_HOME)

poids_reesrgan = "/opt/gen3ia/modeles-vision/RealESRGAN_x4plus.pth"
if not os.path.exists(poids_reesrgan) or os.path.getsize(poids_reesrgan) < 10_000_000:
    print(f"ECHEC: poids Real-ESRGAN absents ou trop petits : {poids_reesrgan}")
    sys.exit(1)
print(f"Real-ESRGAN x4plus OK ({os.path.getsize(poids_reesrgan)//1_000_000} Mo)")

from transformers import SamModel, SamProcessor, pipeline  # noqa: E402

m = SamModel.from_pretrained("facebook/sam-vit-base")
p = SamProcessor.from_pretrained("facebook/sam-vit-base")
del m, p
print("SAM ViT-B en cache")

d = pipeline("depth-estimation", model="depth-anything/Depth-Anything-V2-Small-hf")
del d
print("Depth-Anything V2-Small en cache")

from transformers import CLIPModel, CLIPProcessor  # noqa: E402

c = CLIPModel.from_pretrained("openai/clip-vit-base-patch32")
pc = CLIPProcessor.from_pretrained("openai/clip-vit-base-patch32")
del c, pc
print("CLIP vit-base-patch32 en cache (veto anatomique)")

cache = HF_HOME
taille = 0
for racine, _, fichiers in os.walk(cache):
    for f in fichiers:
        try:
            taille += os.path.getsize(os.path.join(racine, f))
        except OSError:
            pass
print(f"cache HF : {taille // 1_000_000} Mo dans {cache}")
