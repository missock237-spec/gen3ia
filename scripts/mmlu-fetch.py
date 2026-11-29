#!/usr/bin/env python3
"""Télécharge de vraies questions MMLU (split test) via l'API datasets-server
de Hugging Face et les sauvegarde comme fixtures du banc standardisé.
Source : cais/mmlu — dataset public standard (même source que les géants).
Usage : python3 scripts/mmlu-fetch.py  (réseau requis, une fois)"""
import json
import pathlib
import urllib.request

SUJETS = ["college_biology", "high_school_geography", "logical_fallacies"]
N = 25
sortie = pathlib.Path("tests/fixtures/mmlu")
sortie.mkdir(parents=True, exist_ok=True)

for sujet in SUJETS:
    url = (f"https://datasets-server.huggingface.co/rows?dataset=cais%2Fmmlu"
           f"&config={sujet}&split=test&offset=0&length={N}")
    with urllib.request.urlopen(url, timeout=60) as r:
        data = json.load(r)
    qas = []
    for row in data.get("rows", []):
        c = row["row"]
        qas.append({
            "question": c["question"],
            "choices": c["choices"],
            "answer": c["answer"],  # index 0-3
            "sujet": sujet,
        })
    dest = sortie / f"{sujet}.json"
    dest.write_text(json.dumps(qas, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{sujet}: {len(qas)} questions réelles → {dest}")
print("MMLU fixtures OK")
