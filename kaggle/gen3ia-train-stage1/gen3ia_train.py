"""gen3ia — entraînement stage-1 sur GPU Kaggle (T4).
Fine-tuning GPT-2 (124M) sur le corpus gen3ia (dataset Kaggle attaché),
avec repli automatique sur l'architecture gen3ia-nano si Internet est coupé.
Sorties : /kaggle/working/gen3ia_stage1/ (poids + historique)."""
import glob
import json
import math
import os
import time

import torch
import torch.nn.functional as F

CTX = 512
BATCH = 12
MAX_TOKENS = 60_000_000
EPOCHS = 1
LR = 3e-5

device = "cuda" if torch.cuda.is_available() else "cpu"
print("device:", device, flush=True)

# ---- corpus attaché ------------------------------------------------------
files = sorted(glob.glob("/kaggle/input/gen3ia-corpus/**/*.txt", recursive=True))
print("fichiers corpus:", files, flush=True)
text = "\n\n".join(open(f, encoding="utf-8").read() for f in files)
print(f"corpus: {len(text)/1e6:.1f}M caractères", flush=True)

model, tok = None, None
use_gpt2 = False
try:  # Internet activé -> GPT-2 ; sinon repli local
    from transformers import AutoModelForCausalLM, AutoTokenizer
    tok = AutoTokenizer.from_pretrained("gpt2")
    tok.pad_token = tok.eos_token
    model = AutoModelForCausalLM.from_pretrained("gpt2").to(device)
    use_gpt2 = True
    print("modèle: gpt2 (124M), fine-tuning", flush=True)
except Exception as e:
    print("HF hub indisponible -> repli gen3ia-nano étendu:", repr(e), flush=True)

if use_gpt2:
    ids = tok(text, return_tensors=None)["input_ids"][:MAX_TOKENS]
    blocks = [ids[i:i + CTX + 1] for i in range(0, len(ids) - CTX, CTX)]
    tens = torch.tensor(blocks, dtype=torch.long)
    split = max(1, len(tens) // 50)
    tr_ds, va_ds = tens[split:], tens[:split]
    print(f"blocs train/valid: {len(tr_ds)}/{len(va_ds)} "
          f"({len(tr_ds)*CTX/1e6:.1f}M tokens train)", flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=0.01)
    steps = EPOCHS * math.ceil(len(tr_ds) / BATCH)
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=LR, total_steps=steps, pct_start=0.03)
    model.train()
    t0 = time.time()
    rng = torch.Generator().manual_seed(0)
    for step in range(steps):
        ix = torch.randint(0, len(tr_ds), (BATCH,), generator=rng)
        batch = tr_ds[ix]
        x, y = batch[:, :-1].to(device), batch[:, 1:].to(device)
        _, loss = model(x, labels=y).loss, None
        loss = model(x, labels=y).loss
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        sched.step()
        if (step + 1) % 50 == 0 or step == 0:
            eta = (time.time() - t0) / (step + 1) * (steps - step - 1)
            print(f"step {step+1}/{steps} loss={loss.item():.3f} "
                  f"ETA {eta/60:.0f} min", flush=True)
    model.eval()
    tot = 0.0
    with torch.no_grad():
        for i in range(0, len(va_ds), BATCH):
            b = va_ds[i:i + BATCH]
            x, y = b[:, :-1].to(device), b[:, 1:].to(device)
            tot += model(x, labels=y).loss.item()
    vl = tot / math.ceil(len(va_ds) / BATCH)
    print(f"VALIDATION finale: loss={vl:.3f} ppl={math.exp(vl):.2f}", flush=True)
    out = "/kaggle/working/gen3ia_stage1"
    os.makedirs(out, exist_ok=True)
    model.save_pretrained(out)
    tok.save_pretrained(out)
    json.dump({"val_loss": vl, "val_ppl": math.exp(vl),
               "tokens_train": len(tr_ds) * CTX},
              open(os.path.join(out, "resultats.json"), "w"), indent=2)
    print("modèle sauvegardé dans", out, flush=True)
else:
    # ---- repli : nano-GPT char-level étendu (aucun téléchargement requis) ---
    import numpy as np
    D, L, H = 384, 6, 6
    from collections import Counter
    cnt = Counter(text)
    chars = [c for c, _ in cnt.most_common(299)]
    stoi = {c: i + 1 for i, c in enumerate(chars)}
    V = len(chars) + 1
    data = np.fromiter((stoi.get(c, 0) for c in text), dtype=np.uint16,
                       count=len(text))
    n_va = max(100_000, len(data) // 50)
    va, tr = data[:n_va], data[n_va:]

    class Block(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.ln1 = torch.nn.LayerNorm(D)
            self.ln2 = torch.nn.LayerNorm(D)
            self.qkv = torch.nn.Linear(D, 3 * D)
            self.proj = torch.nn.Linear(D, D)
            self.fc1 = torch.nn.Linear(D, 4 * D)
            self.fc2 = torch.nn.Linear(4 * D, D)

        def forward(self, x):
            B, T, C = x.shape
            q, k, v = self.qkv(self.ln1(x)).split(C, dim=2)
            q = q.view(B, T, H, C // H).transpose(1, 2)
            k = k.view(B, T, H, C // H).transpose(1, 2)
            v = v.view(B, T, H, C // H).transpose(1, 2)
            y = F.scaled_dot_product_attention(q, k, v, is_causal=True)
            y = y.transpose(1, 2).reshape(B, T, C)
            x = x + self.proj(y)
            return x + self.fc2(F.gelu(self.fc1(self.ln2(x))))

    class Nano(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.wte = torch.nn.Embedding(V, D)
            self.wpe = torch.nn.Embedding(CTX, D)
            self.blocks = torch.nn.Sequential(*[Block() for _ in range(L)])
            self.lnf = torch.nn.LayerNorm(D)
            self.head = torch.nn.Linear(D, V)

        def forward(self, idx, targets=None):
            T = idx.size(1)
            x = self.wte(idx) + self.wpe(torch.arange(T, device=idx.device))
            x = self.head(self.lnf(self.blocks(x)))
            loss = None
            if targets is not None:
                loss = F.cross_entropy(x.reshape(-1, V), targets.reshape(-1))
            return x, loss

    model = Nano().to(device)
    print(f"nano étendu: {sum(p.numel() for p in model.parameters())/1e6:.1f}M params, vocab={V}", flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=6e-4, betas=(0.9, 0.95),
                            weight_decay=0.01)
    STEPS = 6000
    BATCH_N = 48
    rng = np.random.default_rng(0)

    def batch(data, bs):
        ix = rng.integers(0, len(data) - CTX - 1, size=bs)
        x = np.stack([data[i:i + CTX] for i in ix])
        y = np.stack([data[i + 1:i + CTX + 1] for i in ix])
        return (torch.from_numpy(x.astype(np.int64)).to(device),
                torch.from_numpy(y.astype(np.int64)).to(device))

    t0 = time.time()
    for step in range(STEPS):
        x, y = batch(tr, BATCH_N)
        _, loss = model(x, y)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        if (step + 1) % 200 == 0 or step == 0:
            model.eval()
            with torch.no_grad():
                vx, vy = batch(va, 32)
                vl = model(vx, vy)[1].item()
            model.train()
            eta = (time.time() - t0) / (step + 1) * (STEPS - step - 1)
            print(f"step {step+1}/{STEPS} train={loss.item():.3f} "
                  f"val={vl:.3f} ppl={math.exp(vl):.2f} ETA {eta/60:.0f} min",
                  flush=True)
    out = "/kaggle/working/gen3ia_stage1"
    os.makedirs(out, exist_ok=True)
    torch.save(model.state_dict(), os.path.join(out, "nano_etendu.pt"))
    print("modèle sauvegardé dans", out, flush=True)
print("=== gen3ia stage-1 terminé ===", flush=True)
