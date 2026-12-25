#!/bin/bash
# Bascule le kernel gen3ia-tts-lj entre les deux modes et le pousse.
# Usage : bash scripts/bascule_tts.sh sonde | session
#   sonde  : env MEMPROBE=1 — diagnostique l'OOM (15 min de slot)
#   session: entraînement réel — PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
#            (réduit la fragmentation cuDNN suspectée au cycle 8) + reprise
#            du checkpoint si présent dans les inputs
set -e
cd "$(dirname "$0")/.."
MODE="${1:-sonde}"
python3 - "$MODE" <<'EOF'
import json, sys
mode = sys.argv[1]
p = "kaggle/gen3ia-tts-lj/kernel-metadata.json"
d = json.load(open(p))
env = d.get("env", {})
if mode == "sonde":
    env["MEMPROBE"] = "1"
    env.pop("PYTORCH_CUDA_ALLOC_CONF", None)
elif mode == "session":
    env.pop("MEMPROBE", None)
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
else:
    raise SystemExit(f"mode inconnu : {mode} (sonde|session)")
d["env"] = env
json.dump(d, open(p, "w"), indent=2, ensure_ascii=False)
print(f"metadata basculée : mode={mode} env={env}")
EOF
timeout 90 kaggle kernels push -p kaggle/gen3ia-tts-lj 2>&1 | tail -1
timeout 60 kaggle kernels status loverose237/gen3ia-tts-lj 2>&1 | tail -1
