#!/usr/bin/env python3
"""Vérifie la reprise réelle : charge les checkpoints et recalcule une passe AE."""
import math
import numpy as np

src = open("/home/z/my-project/gen3ia/scripts/entrainement-continue-gen3.py").read()
bloc = "def im2col" + src.split("def im2col")[1].split("# ── DONNÉES")[0]
ns = {"math": math, "np": np}
exec("import math\nimport numpy as np\n" + bloc, ns)

D = "/home/z/my-project/download/cycle5-parite"
rng = np.random.default_rng(1)
ae = ns["AutoEncodeur"](rng)
ae.charger(f"{D}/checkpoint-c5.npz")
x = np.clip(rng.random((2, 96, 96, 3)).astype(np.float32), 0, 1)
perte, _ = ae.step(x, lr=2e-3)
assert not math.isnan(perte) and not math.isinf(perte), "poids corrompus au checkpoint"
print(f"REPRISE OK — perte sur batch neutre {perte:.5f} (poids rechargés, réseau fonctionnel)")
