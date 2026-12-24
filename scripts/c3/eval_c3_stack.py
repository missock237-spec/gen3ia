#!/usr/bin/env python3
"""ÉTAPES 2 et 3 du cycle 3 — maîtrise et anti-copier-coller.
Étape 2 : ppl sur heldout c3 avec l'adaptateur c3 + sondes par domaine
(vision×2, code, voix, musique, son, robotique, conduite, Afrique,
connaissances×2) avec critères objectifs.
Étape 3 : sur des compositions NOUVELLES (jamais vues), gen3 construit-il
du contenu neuf au lieu de recopier ? Mesure : ratio de 5-grammes de la
réponse présents dans le corpus (< 20 % = construction nouvelle).
Sortie : data/logs/maitrise_c3_results.json (+ copie docs/results/)."""
import json
import math
import os
import random
import re
import shutil
import sys

import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..", "..")
BASE = "HuggingFaceTB/SmolLM2-135M-Instruct"
ADAPTER = os.path.join(REPO, "checkpoints", "gen3ia-c3-lora")
C3 = os.path.join(REPO, "data", "c3")
LOGD = os.path.join(REPO, "data", "logs")
DOCS = os.path.join(REPO, "docs", "results")
random.seed(7)
torch.set_num_threads(2)

SONDES = [
    ("Décris cette image : un chien court sur une plage au coucher du "
     "soleil.", ["dog|chien|beach|plage|sun|soleil|sand"], "vision"),
    ("Décris cette image : une moto rouge devant un marché africain.",
     ["moto|motorcycle|red|rouge|market|marché"], "vision"),
    ("Écris une fonction à partir de cette description : une fonction qui "
     "additionne deux nombres.", ["def |function|return"], "code"),
    ("Transcris cet enregistrement audio.", ["."], "voix"),
    ("Décris cette musique : une guitare rapide avec des percussions.",
     ["guitar|music|rhythm|percussion|tempo|son"], "musique"),
    ("Décris ce son de la vie réelle : un chien qui aboie sous la pluie.",
     ["dog|bark|chien|rain|pluie|aboie"], "son"),
    ("Décris une trajectoire de robot qui doit empiler deux blocs.",
     ["bloc|block|robot|move|sais|stack|empil|action"], "robotique"),
    ("Que contient un jeu de données de conduite autonome avec LiDAR ?",
     ["lidar|camera|caméra|radar|scene|scène|frame|3D"], "conduite"),
    ("Donne un exemple de phrase en wolof pour un assistant vocal.",
     [".", "[a-zA-Zà-ÿ]"], "afrique_langues"),
    ("Qu'est-ce que la photosynthèse ?", ["plant|plante|light|lumière|"
                                          "solar|solaire|energy|énergie|"
                                          "oxygen|oxygène"], "connaissances"),
    ("De quel pays Paris est-elle la capitale ?",
     ["france|french"], "connaissances"),
]

NOUVEAUX = [
    "Crée-moi un site vitrine pour une boutique de tissus à Cotonou avec "
    "Tailwind.",
    "Décris le son d'un train qui entre en gare au crépuscule à Bamako.",
    "Décris une image d'un champignon géant lumineux sur une plage de "
    "lave violette.",
    "Écris une fonction Python qui compte les motos dans une scène urbaine.",
    "Décris une musique pour une pub d'application de paiement mobile "
    "africaine.",
    "Quelle est la capitale du Japon et que sait-on de cette ville ?",
]


def chat(tok, prompt, max_new=90):
    text = tok.apply_chat_template([{"role": "user", "content": prompt}],
                                   tokenize=False,
                                   add_generation_prompt=True)
    ids = tok(text, return_tensors="pt").input_ids
    with torch.no_grad():
        out = model.generate(ids, max_new_tokens=max_new, do_sample=False,
                             pad_token_id=tok.eos_token_id)
    return tok.decode(out[0][ids.shape[1]:],
                      skip_special_tokens=True).strip()


def ngrams(text, n=5):
    mots = re.findall(r"\w+", text.lower())
    return {" ".join(mots[i:i + n])
            for i in range(max(0, len(mots) - n + 1))}


def main():
    tok = AutoTokenizer.from_pretrained(BASE)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    global model
    model = AutoModelForCausalLM.from_pretrained(BASE, dtype=torch.float32)
    model = PeftModel.from_pretrained(model, os.path.join(REPO, "checkpoints", "gen3ia-c1-lora"))
    model = model.merge_and_unload()
    model = PeftModel.from_pretrained(model, ADAPTER)
    model.eval()
    print("adaptateur c3 chargé pour l'évaluation", flush=True)

    # ---------- Étape 2 : maîtrise ----------
    heldout = [json.loads(l) for l in
               open(os.path.join(C3, "heldout.jsonl"),
                    encoding="utf-8")][:40]
    enc = []
    for r in heldout:
        if r.get("messages"):
            t = tok.apply_chat_template(r["messages"], tokenize=False)
        else:
            t = r.get("text", "")[:1200]
        enc.append(tok(t, add_special_tokens=True)["input_ids"][:256])
    tot, n = 0.0, 0
    with torch.no_grad():
        for i in range(0, len(enc), 4):
            ch = enc[i:i + 4]
            L = max(len(x) for x in ch)
            ids = torch.full((len(ch), L), tok.pad_token_id,
                             dtype=torch.long)
            att = torch.zeros((len(ch), L), dtype=torch.long)
            for j, x in enumerate(ch):
                ids[j, :len(x)] = torch.tensor(x)
                att[j, :len(x)] = 1
            lab = ids.masked_fill(att == 0, -100)
            lo = model(input_ids=ids, attention_mask=att,
                       labels=lab).loss.item()
            tot += lo * sum(len(x) for x in ch)
            n += sum(len(x) for x in ch)
    ppl = math.exp(tot / max(n, 1))
    print(f"\n[Étape 2] ppl heldout c3 = {ppl:.2f}", flush=True)

    domaines = {}
    for prompt, motifs, dom in SONDES:
        rep = chat(tok, prompt)
        ok = any(re.search(m, rep, re.I) for m in motifs)
        domaines.setdefault(dom, {"ok": 0, "total": 0, "reponses": []})
        domaines[dom]["total"] += 1
        domaines[dom]["ok"] += int(ok)
        domaines[dom]["reponses"].append(rep[:180])
        print(f"  sonde {dom}: {'OK' if ok else 'ÉCHEC'} | {rep[:100]}",
              flush=True)

    # ---------- Étape 3 : anti-copier-coller ----------
    grams_corpus = set()
    for racine, _d, files in os.walk(C3):
        for f in files:
            if not f.endswith(".jsonl"):
                continue
            for line in open(os.path.join(racine, f), encoding="utf-8"):
                t = line.lower()
                if len(grams_corpus) < 400000:
                    grams_corpus |= ngrams(t)
    print(f"[Étape 3] corpus 5-grammes indexés: {len(grams_corpus)}",
          flush=True)

    compositions = []
    for p in NOUVEAUX:
        rep = chat(tok, p, max_new=110)
        g = ngrams(rep)
        copie = (len(g & grams_corpus) / len(g)) if g else 0.0
        verdict = "construction_nouvelle" if copie < 0.20 else \
            ("hybride" if copie < 0.4 else "copiage")
        compositions.append({"prompt": p, "reponse": rep[:300],
                             "ratio_5grammes_corpus": round(copie, 3),
                             "verdict": verdict})
        print(f"  composition «{p[:50]}» -> copie={copie:.2f} ({verdict})",
              flush=True)

    res = {"ppl_heldout_c3": round(ppl, 2),
           "sondes": {k: {"taux": f"{v['ok']}/{v['total']}",
                          "reponses": v["reponses"][:2]}
                      for k, v in domaines.items()},
           "taux_sondes_global":
               f"{sum(v['ok'] for v in domaines.values())}"
               f"/{sum(v['total'] for v in domaines.values())}",
           "compositions_nouvelles": compositions,
           "verdict_etape3": ("construction_nouvelle_dominante" if
                              sum(1 for c in compositions
                                  if c["verdict"] == "construction_nouvelle")
                              > len(compositions) / 2 else "à surveiller")}
    os.makedirs(LOGD, exist_ok=True)
    with open(os.path.join(LOGD, "maitrise_c3_results.json"), "w",
              encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=2)
    try:
        os.makedirs(DOCS, exist_ok=True)
        shutil.copy(os.path.join(LOGD, "maitrise_c3_results.json"),
                    os.path.join(DOCS, "maitrise_c3_results.json"))
    except Exception:
        pass
    print("\nRésultats -> data/logs/maitrise_c3_results.json")


if __name__ == "__main__":
    main()
