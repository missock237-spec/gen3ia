#!/usr/bin/env python3
"""gen3ia-nano : petit GPT char-level entraîné en 10 tours (phases).
Chaque tour = STEPS pas d'entraînement puis évaluation sur le jeu de validation
tenu à l'écart. La courbe (tour, loss, perplexité) est enregistrée dans
data/logs/train_curve.json, le checkpoint dans checkpoints/gen3ia_nano.pt.
C'est la validation CPU du pipeline ; l'entraînement à grande échelle se fait
sur GPU Kaggle (kaggle/gen3ia-train-stage1)."""
import json, math, os, time
from collections import Counter

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
CORPUS = os.path.join(HERE, "..", "data", "corpus")
LOGD = os.path.join(HERE, "..", "data", "logs")
CKPTD = os.path.join(HERE, "..", "checkpoints")

CTX = 128
BATCH = 32
STEPS = 250          # pas d'entraînement par tour
ROUNDS = 10
D_MODEL = 128
N_LAYER = 3
N_HEAD = 4
LR = 3e-4
VOCAB_MAX = 300

torch.manual_seed(0)


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def build_vocab(train_text):
    cnt = Counter(train_text)
    chars = [c for c, _ in cnt.most_common(VOCAB_MAX - 1)]
    stoi = {c: i + 1 for i, c in enumerate(chars)}   # 0 = <unk>
    itos = [""] + chars
    return stoi, itos


def enc(s, stoi):
    return np.fromiter((stoi.get(c, 0) for c in s),
                       dtype=np.uint16, count=len(s))


def get_batch(data, bs=BATCH):
    ix = np.random.randint(0, len(data) - CTX - 1, size=bs)
    x = np.stack([data[i:i + CTX] for i in ix])
    y = np.stack([data[i + 1:i + CTX + 1] for i in ix])
    return (torch.from_numpy(x.astype(np.int64)),
            torch.from_numpy(y.astype(np.int64)))


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.ln1 = nn.LayerNorm(D_MODEL)
        self.ln2 = nn.LayerNorm(D_MODEL)
        self.qkv = nn.Linear(D_MODEL, 3 * D_MODEL)
        self.proj = nn.Linear(D_MODEL, D_MODEL)
        self.fc1 = nn.Linear(D_MODEL, 4 * D_MODEL)
        self.fc2 = nn.Linear(4 * D_MODEL, D_MODEL)

    def forward(self, x):
        B, T, C = x.shape
        q, k, v = self.qkv(self.ln1(x)).split(C, dim=2)
        q = q.view(B, T, N_HEAD, C // N_HEAD).transpose(1, 2)
        k = k.view(B, T, N_HEAD, C // N_HEAD).transpose(1, 2)
        v = v.view(B, T, N_HEAD, C // N_HEAD).transpose(1, 2)
        y = F.scaled_dot_product_attention(q, k, v, is_causal=True)
        y = y.transpose(1, 2).reshape(B, T, C)
        x = x + self.proj(y)
        x = x + self.fc2(F.gelu(self.fc1(self.ln2(x))))
        return x


class NanoGPT(nn.Module):
    def __init__(self, vocab):
        super().__init__()
        self.wte = nn.Embedding(vocab, D_MODEL)
        self.wpe = nn.Embedding(CTX, D_MODEL)
        self.blocks = nn.Sequential(*[Block() for _ in range(N_LAYER)])
        self.lnf = nn.LayerNorm(D_MODEL)
        self.head = nn.Linear(D_MODEL, vocab)

    def forward(self, idx, targets=None):
        B, T = idx.shape
        pos = torch.arange(T, device=idx.device)
        x = self.wte(idx) + self.wpe(pos)
        x = self.blocks(x)
        x = self.lnf(x)
        logits = self.head(x)
        loss = None
        if targets is not None:
            loss = F.cross_entropy(logits.reshape(-1, logits.size(-1)),
                                   targets.reshape(-1))
        return logits, loss


@torch.no_grad()
def evaluate(model, va, nb=16):
    model.eval()
    losses = []
    for _ in range(nb):
        x, y = get_batch(va, bs=64)
        _, loss = model(x, y)
        losses.append(loss.item())
    model.train()
    return sum(losses) / len(losses)


@torch.no_grad()
def generate(model, stoi, itos, prompt, n=180, temp=0.8):
    model.eval()
    idx = torch.tensor([[stoi.get(c, 0) for c in prompt]], dtype=torch.int64)
    for _ in range(n):
        logits, _ = model(idx[:, -CTX:])
        probs = F.softmax(logits[:, -1] / temp, dim=-1)
        idx = torch.cat([idx, torch.multinomial(probs, 1)], dim=1)
    model.train()
    return prompt + "".join(itos[i] for i in idx[0].tolist()[len(prompt):])


def main():
    os.makedirs(LOGD, exist_ok=True)
    os.makedirs(CKPTD, exist_ok=True)
    train_text = read(os.path.join(CORPUS, "train.txt"))
    valid_text = read(os.path.join(CORPUS, "valid.txt"))
    stoi, itos = build_vocab(train_text)
    V = len(itos)
    tr = enc(train_text, stoi)
    va = enc(valid_text, stoi)
    del train_text
    print(f"vocab={V} | train={len(tr)/1e6:.1f}M car | valid={len(va)/1e6:.2f}M car",
          flush=True)

    model = NanoGPT(V)
    n_params = sum(p.numel() for p in model.parameters())
    opt = torch.optim.AdamW(model.parameters(), lr=LR, betas=(0.9, 0.95),
                            weight_decay=0.01)
    print(f"paramètres: {n_params/1e6:.2f}M | {ROUNDS} tours x {STEPS} pas "
          f"(batch {BATCH} x ctx {CTX})", flush=True)

    curve = []
    t0 = evaluate(model, va)
    curve.append({"tour": 0, "val_loss": t0, "ppl": math.exp(t0)})
    print(f"[tour  0] baseline (non entraîné): loss={t0:.3f} ppl={math.exp(t0):.1f}",
          flush=True)

    model.train()
    t_start = time.time()
    for rnd in range(1, ROUNDS + 1):
        tr_loss_acc, tr_steps = 0.0, 0
        for step in range(STEPS):
            x, y = get_batch(tr)
            _, loss = model(x, y)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            tr_loss_acc += loss.item()
            tr_steps += 1
            if (step + 1) % 50 == 0:
                spd = (time.time() - t_start) / max(1, (rnd - 1) * STEPS + step + 1)
                eta = spd * ((ROUNDS - rnd) * STEPS + (STEPS - step - 1))
                print(f"  [tour {rnd:2d} pas {step+1:3d}/{STEPS}] "
                      f"loss={loss.item():.3f} | {spd:.2f}s/pas | ETA {eta/60:.1f} min",
                      flush=True)
        vl = evaluate(model, va)
        curve.append({"tour": rnd, "val_loss": vl, "ppl": math.exp(vl),
                      "train_loss": tr_loss_acc / tr_steps})
        print(f"[tour {rnd:2d}] val_loss={vl:.3f} ppl={math.exp(vl):.2f}", flush=True)

    torch.save(model.state_dict(), os.path.join(CKPTD, "gen3ia_nano.pt"))
    with open(os.path.join(LOGD, "train_curve.json"), "w") as f:
        json.dump(curve, f, indent=2)
    with open(os.path.join(LOGD, "samples_tour_final.txt"), "w",
              encoding="utf-8") as f:
        for p in ["The ", "Q: How do I make tea?\nA:", "Le ", "Once upon a time"]:
            f.write(generate(model, stoi, itos, p) + "\n" + "=" * 40 + "\n")
    print(f"terminé en {(time.time()-t_start)/60:.1f} min — checkpoint sauvegardé",
          flush=True)


if __name__ == "__main__":
    main()
