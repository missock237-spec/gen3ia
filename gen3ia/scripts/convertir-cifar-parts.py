#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Convertit cifar10-all.npz en parts de 3000 images (chargement mémoire léger)."""
import glob
import os
import numpy as np
from PIL import Image

POOL = "/home/z/my-project/download/cycle5-parite/pool/image"
NPZ = f"{POOL}/cifar10-all.npz"

if os.path.exists(NPZ):
    z = np.load(NPZ)["x"]
    for i in range(0, len(z), 3000):
        part = z[i:i + 3000]
        if part.shape[1] != 96:
            part = np.stack([np.asarray(Image.fromarray(p).resize((96, 96)), dtype=np.uint8) for p in part])
        np.savez_compressed(f"{POOL}/part-{i // 3000:02d}.npz", x=part)
        print(f"part-{i // 3000:02d}: {part.shape[0]} images 96×96", flush=True)
    os.remove(NPZ)
    print("npz monolithe supprimé — parts prêtes", flush=True)
else:
    print("déjà converti :", len(glob.glob(f"{POOL}/part-*.npz")), "parts", flush=True)
