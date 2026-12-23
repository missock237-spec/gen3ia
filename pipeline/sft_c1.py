#!/usr/bin/env python3
"""Cycle 1 — SFT LoRA CPU de gen3 (SmolLM2-135M, Apache-2.0) sur corpus
commercial-compatible, borné en temps (SFT_MINUTES, défaut 15).
Protocole :
  1) baseline : loss sur heldout tenu à l'écart + 3 générations sondes ;
  2) SFT LoRA (r=16, q_proj/v_proj) avec courbe de loss ;
  3) éval finale : même protocole -> comparaison avant/après.
Sorties : checkpoints/gen3ia-c1-lora (adaptateur), data/logs/sft_c1_results.json."""
import json, math, os, random, time

import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

BASE = "HuggingFaceTB/SmolLM2-135M-Instruct"
HERE = os.path.dirname(os.path.abspath(__file__))
CORPUS = os.path.join(HERE, "..", "data", "c1")
LOGD = os.path.join(HERE, "..", "data", "logs")
CKPT = os.path.join(HERE, "..", "checkpoints", "gen3ia-c1-lora")
TIME_BUDGET = float(os.environ.get("SFT_MINUTES", "15")) * 60
CTX, BATCH, MAX_STEPS, LR = 256, 2, 400, 5e-4
HELDOUT_MAX, GEN_MAX = 24, 40
PROBES = ["Quelle est la capitale de la France ?",
          "Write one short sentence about the sea.",
          "Comment fait-on du thé ?"]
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
        w = sum(len(x) for x in chunk)
        tot += loss * w
        n += w
    model.train()
    return tot / max(n, 1)


@torch.no_grad()
def probe(model, tok, prompt, max_new=GEN_MAX):
    model.eval()
    text = tok.apply_chat_template(
        [{"role": "user", "content": prompt}],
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
    model = AutoModelForCausalLM.from_pretrained(BASE, torch_dtype=torch.float32)
    model.train()

    train = load(os.path.join(CORPUS, "train.jsonl"), 1400)
    heldout = load(os.path.join(CORPUS, "heldout.jsonl"), HELDOUT_MAX)
    print(f"train={len(train)} heldout={len(heldout)} (ctx {CTX})", flush=True)

    print("=== BASELINE (avant SFT) ===", flush=True)
    base_loss = heldout_loss(model, tok, heldout)
    print(f"heldout loss baseline: {base_loss:.4f} (ppl {math.exp(base_loss):.2f})",
          flush=True)
    probes_before = {p: probe(model, tok, p) for p in PROBES}

    print("=== SFT LoRA ===", flush=True)
    lcfg = LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05,
                      target_modules=["q_proj", "v_proj"], task_type="CAUSAL_LM")
    model = get_peft_model(model, lcfg)
    model.print_trainable_parameters()
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad],
                            lr=LR)

    enc = [enc_text(tok, r) for r in train]
    enc = [e for e in enc if len(e) > 8]
    random.shuffle(enc)

    def batch_step(examples):
        L = max(len(x) for x in examples)
        ids = torch.full((len(examples), L), tok.pad_token_id, dtype=torch.long)
        att = torch.zeros((len(examples), L), dtype=torch.long)
        for j, x in enumerate(examples):
            ids[j, :len(x)] = torch.tensor(x)
            att[j, :len(x)] = 1
        labels = ids.masked_fill(att == 0, -100)
        loss = model(input_ids=ids, attention_mask=att, labels=labels).loss
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(
            [p for p in model.parameters() if p.requires_grad], 1.0)
        opt.step()
        return loss.item()

    t0 = time.time()
    for _ in range(3):  # mesure de vitesse sur 3 pas
        bl = batch_step(enc[:BATCH])
    s_per_step = (time.time() - t0) / 3
    steps = min(MAX_STEPS, max(20, int(TIME_BUDGET / s_per_step)))
    print(f"mesure: {s_per_step:.1f}s/pas -> {steps} pas "
          f"(budget {TIME_BUDGET/60:.0f} min)", flush=True)

    curve = []
    ptr = 0
    for s in range(1, steps + 1):
        if ptr + BATCH > len(enc):
            random.shuffle(enc)
            ptr = 0
        loss = batch_step(enc[ptr:ptr + BATCH])
        ptr += BATCH
        if s % 10 == 0 or s == steps:
            eta = (steps - s) * s_per_step
            curve.append({"step": s, "loss": loss})
            print(f"  pas {s:4d}/{steps} loss={loss:.4f} ETA {eta/60:.1f} min",
                  flush=True)

    model.save_pretrained(CKPT)
    print(f"adaptateur LoRA sauvegardé: {CKPT}", flush=True)

    print("=== APRÈS SFT ===", flush=True)
    post_loss = heldout_loss(model, tok, heldout)
    probes_after = {p: probe(model, tok, p) for p in PROBES}
    print(f"heldout loss après SFT: {post_loss:.4f} "
          f"(ppl {math.exp(post_loss):.2f})", flush=True)

    results = {
        "base": BASE, "licence_base": "Apache-2.0",
        "heldout_loss_avant": base_loss, "heldout_loss_apres": post_loss,
        "var_pct": round(100 * (post_loss - base_loss) / base_loss, 2),
        "ppl_avant": math.exp(base_loss), "ppl_apres": math.exp(post_loss),
        "pas_effectues": steps, "s_par_pas": round(s_per_step, 2),
        "probes_avant": probes_before, "probes_apres": probes_after,
        "courbe": curve,
    }
    with open(os.path.join(LOGD, "sft_c1_results.json"), "w",
              encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    for p in PROBES:
        print(f"\n--- SONDE « {p} » ---")
        print(f"AVANT : {probes_before[p][:220]}")
        print(f"APRÈS : {probes_after[p][:220]}")
    print("\nRésultats -> data/logs/sft_c1_results.json")


if __name__ == "__main__":
    main()
