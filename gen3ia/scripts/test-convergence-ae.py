#!/usr/bin/env python3
"""Test de convergence de l'autoencodeur : la perte doit décroître sans NaN."""
import math
import sys
import numpy as np

# extrait les classes du trainer sans exécuter main()
src = open("/home/z/my-project/gen3ia/scripts/entrainement-continue-gen3.py").read()
bloc = "def im2col" + src.split("def im2col")[1].split("# ── DONNÉES")[0]
ns = {"math": math, "np": np, "Image": __import__("PIL.Image", fromlist=["Image"])}
exec("import math\nimport numpy as np\n" + bloc, ns)

rng = np.random.default_rng(0)
ae = ns["AutoEncodeur"](rng)
# 8 images natifs du cycle 4 comme batch de test
from PIL import Image
ims = []
for base in ["/home/z/my-project/download/cycle4-natif/gen3-native-phare-doree.png",
             "/home/z/my-project/download/cycle4-natif/gen3-native-ours-neige.png",
             "/home/z/my-project/download/cycle4-natif/gen3-native-observatoire-etoiles.png"]:
    im = np.asarray(Image.open(base).convert("RGB").resize((96, 96)), dtype=np.float32) / 255.0
    ims.append(im)
x = np.stack(ims * 2)
pertes = []
for step in range(14):
    l, _ = ae.step(x, lr=2e-3)
    pertes.append(round(l, 5))
print("pertes:", pertes)
assert not any(math.isnan(p) or math.isinf(p) for p in pertes), "NaN/Inf détecté"
assert pertes[-1] < pertes[0], f"pas de convergence: {pertes[0]} → {pertes[-1]}"
print(f"CONVERGENCE ✓ ({pertes[0]} → {pertes[-1]}, ×{pertes[0]/max(pertes[-1],1e-9):.1f})")
