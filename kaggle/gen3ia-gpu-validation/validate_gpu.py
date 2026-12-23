"""gen3ia — validation de l'infrastructure GPU Kaggle.
Vérifie : GPU visible, CUDA fonctionnel, torch, débit matmul, ressources."""
import os
import subprocess
import time

print("=== nvidia-smi ===")
r = subprocess.run(["nvidia-smi"], capture_output=True, text=True)
print(r.stdout or r.stderr)

print("=== ressources ===")
print("CPU:", os.cpu_count(), "coeurs")

try:
    import torch
    print("=== torch ===")
    print("version:", torch.__version__)
    print("cuda dispo:", torch.cuda.is_available())
    if torch.cuda.is_available():
        print("GPU:", torch.cuda.get_device_name(0))
        print("mémoire GPU:", round(torch.cuda.get_device_properties(0).total_memory / 1e9, 1), "Go")
        a = torch.randn(4096, 4096, device="cuda")
        b = torch.randn(4096, 4096, device="cuda")
        torch.cuda.synchronize()
        t0 = time.time()
        for _ in range(10):
            c = a @ b
        torch.cuda.synchronize()
        dt = (time.time() - t0) / 10
        tflops = 2 * 4096**3 / dt / 1e12
        print(f"matmul 4096^3 x10: {dt*1000:.1f} ms/passe ~ {tflops:.1f} TFLOPS")
        x = torch.randn(8, 512, 512, device="cuda")
        y = (x @ x).mean().item()
        print("test tensor CUDA OK:", round(y, 4))
    else:
        print("PAS DE GPU — le kernel doit être configuré avec enable_gpu")
except Exception as e:
    print("ERREUR torch:", e)

print("=== validation terminée ===")
