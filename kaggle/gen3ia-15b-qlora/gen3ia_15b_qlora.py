#!/usr/bin/env python3
"""gen3ia — kernel GPU Kaggle : porte gen3 à ~15 milliards de paramètres.
Base : Qwen/Qwen2.5-14B-Instruct (14,77 Md, Apache-2.0), QLoRA 4 bits NF4.
Corpus : dataset Kaggle gen3ia-corpus-c3 (58 643 records du cycle 3) +
échantillon massif streame côté serveur depuis Hugging Face (smoltalk,
~1,1 M records dispo) si Internet est actif.
Sorties : /kaggle/working/gen3ia-15b-lora (adaptateur LoRA),
train_log.json, maitrise_15b_results.json (Étapes 2 et 3).
Condition d'arrêt du projet : gen3 = 15 Md de paramètres (voir docs/plan.md).
"""
import json
import math
import os
import random
import re
import subprocess
import sys
import time


def _ensure_bnb():
    """bitsandbytes n'est pas préinstallé sur toutes les images Kaggle."""
    try:
        import bitsandbytes  # noqa: F401
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q",
                        "bitsandbytes>=0.46.1"], check=False)


_ensure_bnb()

import torch  # noqa: E402
from datasets import load_dataset  # noqa: E402
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

BASE_CANDIDATES = ["Qwen/Qwen2.5-14B-Instruct", "Qwen/Qwen2.5-7B-Instruct"]
CTX = 512
BATCH = 1
GRAD_ACCUM = 16
LR = 2e-4
LORA_R, LORA_ALPHA = 16, 32
TARGET_RECORDS = 6000
TIME_MINUTES = float(os.environ.get("TIME_MINUTES", "300"))
SEED = 42
random.seed(SEED)
torch.manual_seed(SEED)

OUT = "/kaggle/working"
CORPUS_DIRS = ["/kaggle/input/gen3ia-corpus-c3"]


def log(msg):
    print(f"[{int(time.time())}] {msg}", flush=True)


def have_internet():
    import urllib.request
    try:
        urllib.request.urlopen("https://huggingface.co", timeout=8)
        return True
    except Exception:
        return False


def find_local_base():
    for racine, d, files in os.walk("/kaggle/input"):
        if "config.json" in files and any("qwen" in r.lower()
                                          for r in [racine]):
            return racine
    return None


def load_records():
    """Corpus c3 (attaché) + échantillon massif HF si Internet actif."""
    recs = []
    for d in CORPUS_DIRS:
        p = os.path.join(d, "train.jsonl")
        if os.path.exists(p):
            recs += [json.loads(l) for l in open(p, encoding="utf-8")]
    log(f"corpus c3 attaché : {len(recs)} records")
    if have_internet():
        try:
            ds = load_dataset("HuggingFaceTB/smoltalk",
                              "smol-magpie-ultra", split="train",
                              streaming=True)
            n = 0
            for r in ds:
                msgs = r.get("messages")
                if not msgs:
                    continue
                recs.append({"messages": [{"role": m["role"],
                                           "content": str(m["content"])[:1500]}
                                          for m in msgs[:2]],
                             "src": "hf/smoltalk-stream"})
                n += 1
                if n >= 40000:
                    break
            log(f"smoltalk streamé côté serveur : +{n} records "
                f"(sur ~1,1 M disponibles)")
        except Exception as e:
            log(f"stream smoltalk indisponible : {type(e).__name__} {str(e)[:100]}")
    random.shuffle(recs)
    return recs


def enc(tok, rec):
    if rec.get("messages"):
        text = tok.apply_chat_template(rec["messages"], tokenize=False)
        ids = tok(text, add_special_tokens=False)["input_ids"]
    else:
        ids = tok(rec.get("text", ""))["input_ids"]
    return ids[:CTX]


def main():
    log("=== GEN3IA 15B QLORA — démarrage ===")
    online = have_internet()
    log(f"internet côté kernel : {online}")

    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.float16,
                             bnb_4bit_use_double_quant=True)
    tok = None
    model = None
    for candidat in ([find_local_base()] if not online else BASE_CANDIDATES):
        if not candidat:
            continue
        log(f"essai base : {candidat}")
        try:
            tok = AutoTokenizer.from_pretrained(candidat)
            if tok.pad_token is None:
                tok.pad_token = tok.eos_token
            model = AutoModelForCausalLM.from_pretrained(
                candidat, quantization_config=bnb, device_map={"": 0},
                dtype=torch.float16)
            base = candidat
            break
        except (torch.OutOfMemoryError, RuntimeError) as e:
            log(f"{candidat} échec de chargement : {type(e).__name__} "
                f"{str(e)[:120]}")
            model = None
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
    if model is None:
        raise RuntimeError("aucune base chargée — GPU insuffisant")
    n_params = sum(p.numel() for p in model.parameters())
    log(f"paramètres gen3 : {n_params/1e9:.2f} milliards ({base})")
    # PAS de prepare_model_for_kbit_training : son upcast fp32 des params
    # non quantisés provoque un OOM sur T4 16 Go (causes v2 et v4).
    # Recette équivalente sans upcast : checkpointing + gradients d'entrée.
    model.gradient_checkpointing_enable()
    model.enable_input_require_grads()
    lcfg = LoraConfig(
        r=LORA_R, lora_alpha=LORA_ALPHA, lora_dropout=0.05,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj",
                        "gate_proj", "up_proj", "down_proj"],
        task_type="CAUSAL_LM")
    model = get_peft_model(model, lcfg)
    model.gradient_checkpointing_enable()
    model.print_trainable_parameters()
    model.train()

    recs = load_records()[:TARGET_RECORDS]
    encs = [e for e in (enc(tok, r) for r in recs) if len(e) > 16]
    log(f"records encodés pour le fine-tune : {len(encs)}")

    opt = torch.optim.AdamW([p for p in model.parameters()
                             if p.requires_grad], lr=LR)

    DEVICE = next(model.parameters()).device

    def step(batch):
        L = max(len(x) for x in batch)
        ids = torch.full((len(batch), L), tok.pad_token_id,
                         dtype=torch.long)
        att = torch.zeros((len(batch), L), dtype=torch.long)
        for j, x in enumerate(batch):
            ids[j, :len(x)] = torch.tensor(x)
            att[j, :len(x)] = 1
        ids = ids.to(DEVICE)
        att = att.to(DEVICE)
        labels = ids.masked_fill(att == 0, -100)
        loss = model(input_ids=ids, attention_mask=att,
                     labels=labels).loss
        loss = loss / GRAD_ACCUM
        loss.backward()
        return loss.item() * GRAD_ACCUM

    t0 = time.time()
    budget = TIME_MINUTES * 60
    curve, i, pas, cum = [], 0, 0, 0.0
    while time.time() - t0 < budget and i < len(encs):
        batch = encs[i:i + BATCH]
        if len(batch) < BATCH:
            break
        l = step(batch)
        cum += l
        i += BATCH
        if i % GRAD_ACCUM == 0:
            torch.nn.utils.clip_grad_norm_(
                [p for p in model.parameters() if p.requires_grad], 1.0)
            opt.step()
            opt.zero_grad(set_to_none=True)
            pas += 1
            if pas % 5 == 0:
                m = cum / GRAD_ACCUM / 5
                curve.append({"pas": pas, "loss": round(m, 4)})
                log(f"pas {pas} loss={m:.4f} "
                    f"reste {max(0, budget-(time.time()-t0))/60:.0f} min")
                cum = 0.0
        if time.time() - t0 > budget:
            break
    log(f"fine-tune terminé : {pas} pas d'optimiseur, "
        f"{i} records vus")

    path = os.path.join(OUT, "gen3ia-15b-lora")
    model.save_pretrained(path)
    with open(os.path.join(OUT, "train_log.json"), "w") as f:
        json.dump({"base": base, "params_milliards": round(n_params/1e9, 2),
                   "pas": pas, "records_vus": i, "courbe": curve}, f, indent=2)
    log(f"adaptateur sauvegardé : {path}")

    # ---------- Étape 2 : maîtrise ----------
    model.eval()

    @torch.no_grad()
    def gen(prompt, max_new=80):
        text = tok.apply_chat_template(
            [{"role": "user", "content": prompt}], tokenize=False,
            add_generation_prompt=True)
        ids = tok(text, return_tensors="pt").input_ids.to(model.device)
        out = model.generate(ids, max_new_tokens=max_new, do_sample=False,
                             pad_token_id=tok.eos_token_id)
        return tok.decode(out[0][ids.shape[1]:],
                          skip_special_tokens=True).strip()

    sondes = {
        "vision": gen("Décris cette image : un chien court sur une plage "
                      "au coucher du soleil."),
        "code": gen("Écris une fonction Python qui additionne deux "
                    "nombres."),
        "musique": gen("Décris cette musique : une guitare rapide avec "
                       "des percussions."),
        "afrique": gen("Donne un exemple de phrase en wolof pour un "
                       "assistant vocal."),
        "connaissances": gen("Qu'est-ce que la photosynthèse ?"),
    }
    log("sondes Étape 2 : " + json.dumps({k: v[:80] for k, v in
                                          sondes.items()}, ensure_ascii=False))

    # ---------- Étape 3 : anti-copier-coller ----------
    def ngrams(text, n=5):
        mots = re.findall(r"\w+", text.lower())
        return {" ".join(mots[i:i + n])
                for i in range(max(0, len(mots) - n + 1))}

    grams = set()
    for d in CORPUS_DIRS:
        p = os.path.join(d, "train.jsonl")
        if os.path.exists(p):
            for line in open(p, encoding="utf-8"):
                if len(grams) < 400000:
                    grams |= ngrams(line.lower())
    compositions = []
    for p in ["Crée-moi un site vitrine pour une boutique de tissus à "
              "Cotonou avec Tailwind.",
              "Décris une image d'un champignon géant lumineux sur une "
              "plage de lave violette.",
              "Quelle est la capitale du Japon et que sait-on de cette "
              "ville ?"]:
        rep = gen(p, max_new=100)
        g = ngrams(rep)
        copie = (len(g & grams) / len(g)) if g else 0.0
        compositions.append({"prompt": p, "ratio_copie": round(copie, 3),
                             "verdict": "construction_nouvelle"
                             if copie < 0.20 else "hybride/copiage"})
        log(f"composition «{p[:40]}» copie={copie:.2f}")

    with open(os.path.join(OUT, "maitrise_15b_results.json"), "w") as f:
        json.dump({"params_milliards": round(n_params/1e9, 2),
                   "sondes": sondes, "compositions": compositions}, f,
                  ensure_ascii=False, indent=2)
    log("=== GEN3IA 15B — TERMINÉ ===")


if __name__ == "__main__":
    main()
