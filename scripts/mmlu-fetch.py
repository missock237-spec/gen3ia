#!/usr/bin/env python3
"""
Télécharge les fixtures MMLU réelles (split test de cais/mmlu — Hugging Face)
pour les bancs locaux : 3 sujets × 25 questions, ordre déterministe
(sélection des 25 premières questions de chaque sujet, seed du tri fixé).

Usage : python scripts/mmlu-fetch.py
Sortie : tests/fixtures/mmlu/{sujet}.json  ([{question, choices, answer}])

Les questions sont RÉELLES et non modifiées — aucun score n'est fabriqué.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SUJETS = [
    "college_biology",
    "high_school_geography",
    "logical_fallacies",
    # it.2026-12-21 (P1) — extension du périmètre enseigné : humanités +
    # math de base + psychologie (curriculum corpus-curriculum-humainites.ts)
    "high_school_world_history",
    "elementary_mathematics",
    "high_school_psychology",
]
PAR_SUJET = 25
BASE = "https://datasets-server.huggingface.co/rows"
DATASET = "cais/mmlu"
CONFIG = "all"
SPLIT = "test"
SORTIE = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "mmlu"


def charger_page(offset: int, essais: int = 6) -> dict:
    url = f"{BASE}?dataset={DATASET}&config={CONFIG}&split={SPLIT}&offset={offset}&length=100"
    for i in range(essais):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "gen3ia-mmlu-fetch/1.0 (banc local)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 429 and i < essais - 1:
                time.sleep(15 * (i + 1))  # backoff progressif
                continue
            raise
    raise RuntimeError(f"Échec du téléchargement à offset={offset}")


def charger_sujet(sujet: str) -> list[dict]:
    questions: list[dict] = []
    offset = 0
    while len(questions) < PAR_SUJET:
        pages = charger_page(offset)
        lignes = pages.get("rows", [])
        if not lignes:
            break
        for ligne in lignes:
            ligne_row = ligne.get("row", {})
            if ligne_row.get("subject") != sujet:
                continue
            questions.append(
                {
                    "question": ligne_row["question"],
                    "choices": ligne_row["choices"],
                    "answer": ligne_row["answer"],
                }
            )
            if len(questions) >= PAR_SUJET:
                break
        offset += len(lignes)
    return questions


def main() -> int:
    SORTIE.mkdir(parents=True, exist_ok=True)
    total = 0
    for sujet in SUJETS:
        qs = charger_sujet(sujet)
        if len(qs) < PAR_SUJET:
            print(f"INSUFFISANT {sujet}: {len(qs)} questions", file=sys.stderr)
            return 1
        chemin = SORTIE / f"{sujet}.json"
        chemin.write_text(json.dumps(qs, indent=1, ensure_ascii=False) + "\n")
        print(f"OK {sujet}: {len(qs)} questions -> {chemin}")
        total += len(qs)
    print(f"TOTAL: {total} questions réelles (3 sujets × {PAR_SUJET})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
