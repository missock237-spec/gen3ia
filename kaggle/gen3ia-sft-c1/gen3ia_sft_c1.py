"""gen3ia Cycle 1 — SFT LoRA GPU T4, 100% hors-ligne (base + corpus attachés
en datasets Kaggle, aucun téléchargement requis). Base 360M si attachée,
sinon 135M. Sorties: /kaggle/working/gen3ia_c1/ (adaptateur + résultats)."""
import glob
import json
import math
import os
import random
import time

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

try:
    from peft import LoraConfig, get_peft_model
    HAS_PEFT = True
except ImportError:  # image Kaggle sans peft -> LoRA manuel minimal
    HAS_PEFT = False
    import torch.nn as nn

    class LoRALinear(nn.Module):
        def __init__(self, base, r=32, alpha=64):
            super().__init__()
            self.base = base
            self.a = nn.Parameter(torch.zeros(r, base.in_features))
            self.b = nn.Parameter(torch.zeros(base.out_features, r))
            nn.init.normal_(self.a, std=1.0 / math.sqrt(r))
            self.scale = alpha / r

        def forward(self, x):
            return self.base(x) + self.scale * (x @ self.a.T @ self.b.T)

CTX, BATCH, MAX_STEPS, LR = 512, 16, 800, 2e-4
SEED = 42
random.seed(SEED)
torch.manual_seed(SEED)

dev = "cuda" if torch.cuda.is_available() else "cpu"
print("device:", dev, torch.cuda.get_device_name(0) if dev == "cuda" else "-",
      flush=True)

def find_base():
    for d in ("/kaggle/input/gen3ia-base-smollm2-360m",
              "/kaggle/input/gen3ia-base-smollm2-135m"):
        if os.path.exists(os.path.join(d, "config.json")):
            return d
    raise SystemExit("ERREUR: dataset base non attaché (config.json introuvable) "
                     "— vérifier dataset_sources du kernel")

base = find_base()
print("base:", base, flush=True)
tok = AutoTokenizer.from_pretrained(base)
if tok.pad_token is None:
    tok.pad_token = tok.eos_token
model = AutoModelForCausalLM.from_pretrained(base, torch_dtype=torch.bfloat16).to(dev)

CORP = "/kaggle/input/gen3ia-corpus-c1"
def load(p, cap=None):
    path = glob.glob(os.path.join(CORP, os.path.basename(p))) or glob.glob(p)
    recs = [json.loads(l) for l in open(path[0], encoding="utf-8")]
    return recs[:cap] if cap else recs

train = load("train.jsonl", 4000)
heldout = load("heldout.jsonl", 60)
print(f"train={len(train)} heldout={len(heldout)}", flush=True)

def enc_text(rec):
    if rec.get("messages"):
        text = tok.apply_chat_template(rec["messages"], tokenize=False)
        return tok(text, add_special_tokens=False)["input_ids"][:CTX]
    return tok(rec.get("text", ""), truncation=True, max_length=CTX)["input_ids"][:CTX]

@torch.no_grad()
def heldout_loss(recs, bsz=8):
    model.eval()
    enc = [enc_text(r) for r in recs]
    tot, n = 0.0, 0
    for i in range(0, len(enc), bsz):
        chunk = enc[i:i + bsz]
        L = max(len(x) for x in chunk)
        ids = torch.full((len(chunk), L), tok.pad_token_id, dtype=torch.long)
        att = torch.zeros((len(chunk), L), dtype=torch.long)
        for j, x in enumerate(chunk):
            ids[j, :len(x)] = torch.tensor(x)
            att[j, :len(x)] = 1
        ids, att = ids.to(dev), att.to(dev)
        labels = ids.masked_fill(att == 0, -100)
        loss = model(input_ids=ids, attention_mask=att, labels=labels).loss.item()
        w = sum(len(x) for x in chunk)
        tot += loss * w
        n += w
    model.train()
    return tot / max(n, 1)

@torch.no_grad()
def probe(prompt, max_new=100):
    model.eval()
    text = tok.apply_chat_template([{"role": "user", "content": prompt}],
                                   tokenize=False, add_generation_prompt=True)
    ids = tok(text, return_tensors="pt").input_ids.to(dev)
    out = model.generate(ids, max_new_tokens=max_new, do_sample=False,
                         pad_token_id=tok.eos_token_id)
    model.train()
    return tok.decode(out[0][ids.shape[1]:], skip_special_tokens=True).strip()

PROBES = ["Quelle est la capitale de la France ?",
          "Write one short sentence about the sea.",
          "Comment fait-on du thé ?",
          "Résume en une phrase ce qu'est un verbe."]
base_loss = heldout_loss(heldout)
print(f"heldout loss AVANT SFT: {base_loss:.4f} (ppl {math.exp(base_loss):.2f})",
      flush=True)
probes_before = {p: probe(p) for p in PROBES}

if HAS_PEFT:
    lcfg = LoraConfig(r=32, lora_alpha=64, lora_dropout=0.05,
                      target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
                      task_type="CAUSAL_LM")
    model = get_peft_model(model, lcfg)
else:
    for layer in model.model.layers:
        for name in ("q_proj", "k_proj", "v_proj", "o_proj"):
            lin = getattr(layer.self_attn, name)
            setattr(layer.self_attn, name,
                    LoRALinear(lin).to(dev, dtype=torch.bfloat16))
    for p in model.parameters():
        p.requires_grad = False
    for m in model.modules():
        if isinstance(m, LoRALinear):
            for p in m.parameters():
                p.requires_grad = True
model.print_trainable_parameters = getattr(model, "print_trainable_parameters",
                                           lambda: print(
                                               "entraînables:",
                                               sum(p.numel() for p in
                                                   model.parameters()
                                                   if p.requires_grad)))
opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad],
                        lr=LR)

enc = [enc_text(r) for r in train]
enc = [e for e in enc if len(e) > 8]
random.shuffle(enc)
steps = min(MAX_STEPS, math.ceil(len(enc) / BATCH))
print(f"{steps} pas (batch {BATCH} x ctx {CTX})", flush=True)

def batch_step(examples):
    L = max(len(x) for x in examples)
    ids = torch.full((len(examples), L), tok.pad_token_id, dtype=torch.long)
    att = torch.zeros((len(examples), L), dtype=torch.long)
    for j, x in enumerate(examples):
        ids[j, :len(x)] = torch.tensor(x)
        att[j, :len(x)] = 1
    ids, att = ids.to(dev), att.to(dev)
    labels = ids.masked_fill(att == 0, -100)
    loss = model(input_ids=ids, attention_mask=att, labels=labels).loss
    opt.zero_grad(set_to_none=True)
    loss.backward()
    torch.nn.utils.clip_grad_norm_(
        [p for p in model.parameters() if p.requires_grad], 1.0)
    opt.step()
    return loss.item()

t0 = time.time()
ptr, curve = 0, []
for s in range(1, steps + 1):
    if ptr + BATCH > len(enc):
        random.shuffle(enc)
        ptr = 0
    loss = batch_step(enc[ptr:ptr + BATCH])
    ptr += BATCH
    if s % 25 == 0 or s == 1:
        eta = (time.time() - t0) / s * (steps - s)
        curve.append({"step": s, "loss": loss})
        print(f"  pas {s:4d}/{steps} loss={loss:.4f} ETA {eta/60:.1f} min",
              flush=True)

post_loss = heldout_loss(heldout)
probes_after = {p: probe(p) for p in PROBES}
print(f"heldout loss APRÈS SFT: {post_loss:.4f} (ppl {math.exp(post_loss):.2f})",
      flush=True)

out_dir = "/kaggle/working/gen3ia_c1"
os.makedirs(out_dir, exist_ok=True)
model.save_pretrained(os.path.join(out_dir, "adapter"))
json.dump({"base": base, "heldout_loss_avant": base_loss,
           "heldout_loss_apres": post_loss,
           "var_pct": round(100 * (post_loss - base_loss) / base_loss, 2),
           "pas": steps, "probes_avant": probes_before,
           "probes_apres": probes_after, "courbe": curve},
          open(os.path.join(out_dir, "resultats.json"), "w",
               encoding="utf-8"), ensure_ascii=False, indent=2)
print("sorties:", out_dir, flush=True)
print("=== gen3ia Cycle 1 GPU terminé ===", flush=True)
