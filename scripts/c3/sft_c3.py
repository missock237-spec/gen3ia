#!/usr/bin/env python3
"""Cycle 3 — SFT LoRA incrémental de gen3 sur le corpus c3 : charge la
base, FUSIONNE l'adaptateur c1 (dernier adaptateur survivant — le c2 a
été perdu au recyclage de la sandbox : data/ et checkpoints/ sont
gitignorés), puis applique un NOUVEL adaptateur sur c3. Borné en temps
(SFT_MINUTES, défaut 14). Probes multimodales + connaissances.
Sortie : checkpoints/gen3ia-c3-lora + data/logs/sft_c3_results.json
(copie docs/results/)."""
import json
import math
import os
import random
import shutil
import time

import torch
from peft import LoraConfig, PeftModel, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

BASE = "HuggingFaceTB/SmolLM2-135M-Instruct"
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..", "..")
CORPUS = os.path.join(REPO, "data", "c3")
CKPT_C1 = os.path.join(REPO, "checkpoints", "gen3ia-c1-lora")
CKPT = os.path.join(REPO, "checkpoints", "gen3ia-c3-lora")
LOGD = os.path.join(REPO, "data", "logs")
DOCS = os.path.join(REPO, "docs", "results")
TIME_BUDGET = float(os.environ.get("SFT_MINUTES", "14")) * 60
CTX, BATCH, MAX_STEPS, LR = 256, 2, 600, 5e-4
HELDOUT_MAX, GEN_MAX = 60, 60
PROBES = ["Décris cette image : une moto rouge devant un marché africain.",
          "Écris une fonction à partir de cette description : une fonction "
          "qui calcule la moyenne d'une liste.",
          "Transcris cet enregistrement audio.",
          "Décris cette musique : un piano lent avec un chant grave.",
          "Décris ce son de la vie réelle : la pluie sur un toit en tôle.",
          "Qu'est-ce que la photosynthèse ?",
          "De quel pays Paris est-elle la capitale ?"]
SEED = 42
random.seed(SEED)
torch.manual_seed(SEED)
torch.set_num_threads(2)


def load(p, cap=None):
    recs = [json.loads(l) for l in open(p, encoding="utf-8")]
    return recs[:cap] if cap else recs


def enc_text(tok, rec):
    if rec.get("messages"):
        text = tok.apply_chat_template(rec["messages"], tokenize=False)
        ids = tok(text, add_special_tokens=False)["input_ids"]
    else:
        ids = tok(rec.get("text", ""), add_special_tokens=True)["input_ids"]
    return ids[:CTX]


@torch.no_grad()
def heldout_loss(model, tok, recs, bsz=4):
    model.eval()
    enc = [enc_text(tok, r) for r in recs]
    tot, n = 0.0, 0
    for i in range(0, len(enc), bsz):
        chunk = enc[i:i + bsz]
        L = max(len(x) for x in chunk)
        ids = torch.full((len(chunk), L), tok.pad_token_id, dtype=torch.long)
        att = torch.zeros((len(chunk), L), dtype=torch.long)
        for j, x in enumerate(chunk):
            ids[j, :len(x)] = torch.tensor(x)
            att[j, :len(x)] = 1
        labels = ids.masked_fill(att == 0, -100)
        loss = model(input_ids=ids, attention_mask=att,
                     labels=labels).loss.item()
        tot += loss * sum(len(x) for x in chunk)
        n += sum(len(x) for x in chunk)
    model.train()
    return tot / max(n, 1)


@torch.no_grad()
def probe(model, tok, prompt, max_new=GEN_MAX):
    model.eval()
    text = tok.apply_chat_template([{"role": "user", "content": prompt}],
                                   tokenize=False, add_generation_prompt=True)
    ids = tok(text, return_tensors="pt").input_ids
    out = model.generate(ids, max_new_tokens=max_new, do_sample=False,
                         pad_token_id=tok.eos_token_id)
    model.train()
    return tok.decode(out[0][ids.shape[1]:], skip_special_tokens=True).strip()


def main():
    os.makedirs(LOGD, exist_ok=True)
    os.makedirs(CKPT, exist_ok=True)
    tok = AutoTokenizer.from_pretrained(BASE)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    model = AutoModelForCausalLM.from_pretrained(BASE,
                                                 dtype=torch.float32)
    model = PeftModel.from_pretrained(model, CKPT_C1)
    model = model.merge_and_unload()
    model.train()
    print("adaptateur c1 fusionné — gen3 repart de son état cycle 1",
          flush=True)

    train = load(os.path.join(CORPUS, "train.jsonl"))
    heldout = load(os.path.join(CORPUS, "heldout.jsonl"), HELDOUT_MAX)
    print(f"train={len(train)} heldout={len(heldout)} (ctx {CTX})", flush=True)

    print("=== BASELINE (avant SFT c3) ===", flush=True)
    base_loss = heldout_loss(model, tok, heldout)
    print(f"heldout c3 baseline: {base_loss:.4f} "
          f"(ppl {math.exp(base_loss):.2f})", flush=True)
    probes_before = {p: probe(model, tok, p) for p in PROBES}

    print("=== SFT LoRA cycle 3 ===", flush=True)
    lcfg = LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05,
                      target_modules=["q_proj", "v_proj"],
                      task_type="CAUSAL_LM")
    model = get_peft_model(model, lcfg)
    model.print_trainable_parameters()
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad],
                            lr=LR)

    enc = [enc_text(tok, r) for r in train]
    enc = [e for e in enc if len(e) > 8]
    random.shuffle(enc)

    def batch_step(examples):
        L = max(len(x) for x in examples)
        ids = torch.full((len(examples), L), tok.pad_token_id,
                         dtype=torch.long)
        att = torch.zeros((len(examples), L), dtype=torch.long)
        for j, x in enumerate(examples):
            ids[j, :len(x)] = torch.tensor(x)
            att[j, :len(x)] = 1
        labels = ids.masked_fill(att == 0, -100)
        loss = model(input_ids=ids, attention_mask=att,
                     labels=labels).loss
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(
            [p for p in model.parameters() if p.requires_grad], 1.0)
        opt.step()
        return loss.item()

    t0 = time.time()
    for _ in range(3):
        batch_step(enc[:BATCH])
    s_per_step = (time.time() - t0) / 3
    steps = min(MAX_STEPS, max(20, int(TIME_BUDGET / s_per_step)))
    print(f"mesure: {s_per_step:.1f}s/pas -> {steps} pas "
          f"(budget {TIME_BUDGET/60:.0f} min)", flush=True)

    curve, ptr = [], 0
    for s in range(1, steps + 1):
        if ptr + BATCH > len(enc):
            random.shuffle(enc)
            ptr = 0
        loss = batch_step(enc[ptr:ptr + BATCH])
        ptr += BATCH
        if s % 20 == 0 or s == steps:
            curve.append({"step": s, "loss": loss})
            print(f"  pas {s:4d}/{steps} loss={loss:.4f} "
                  f"ETA {(steps-s)*s_per_step/60:.1f} min", flush=True)

    model.save_pretrained(CKPT)
    print(f"adaptateur LoRA c3 sauvegardé: {CKPT}", flush=True)

    print("=== APRÈS SFT c3 ===", flush=True)
    post_loss = heldout_loss(model, tok, heldout)
    probes_after = {p: probe(model, tok, p) for p in PROBES}
    print(f"heldout c3 après SFT: {post_loss:.4f} "
          f"(ppl {math.exp(post_loss):.2f})", flush=True)

    results = {"base": BASE, "ckpt_c1_fusionne": CKPT_C1,
               "heldout_loss_avant": base_loss,
               "heldout_loss_apres": post_loss,
               "var_pct": round(100 * (post_loss - base_loss) / base_loss, 2),
               "ppl_avant": math.exp(base_loss),
               "ppl_apres": math.exp(post_loss),
               "pas_effectues": steps, "s_par_pas": round(s_per_step, 2),
               "probes_avant": probes_before, "probes_apres": probes_after,
               "courbe": curve}
    with open(os.path.join(LOGD, "sft_c3_results.json"), "w",
              encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    try:
        os.makedirs(DOCS, exist_ok=True)
        shutil.copy(os.path.join(LOGD, "sft_c3_results.json"),
                    os.path.join(DOCS, "sft_c3_results.json"))
    except Exception:
        pass
    for p in PROBES:
        print(f"\n--- SONDE « {p[:60]} » ---")
        print(f"AVANT : {probes_before[p][:200]}")
        print(f"APRÈS : {probes_after[p][:200]}")
    print("\nRésultats -> data/logs/sft_c3_results.json")


if __name__ == "__main__":
    main()
