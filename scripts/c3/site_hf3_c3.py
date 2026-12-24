#!/usr/bin/env python3
"""Cycle 3 — vague 2b, Hugging Face, séquentiel (RAM 3 Go) :
vision (prompts SD + légendes COCO URL/TEXT) + textes d'Afrique
(wolof, bambara, swahili). Pas d'audio, pas de datasets 'script'.
Colonnes capitalisées prises en charge (Prompt, TEXT)."""
import os
import sys
import time
from itertools import islice

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common_c3 import C3, log, jlog, out, save_manifest  # noqa: E402

from datasets import load_dataset  # noqa: E402

ERREURS = []
T0 = time.time()


def err(ctx, e):
    ERREURS.append(f"{ctx}: {type(e).__name__} {str(e)[:140]}")
    log(f"ERREUR {ctx}: {type(e).__name__} {str(e)[:110]}")


def champ(r, cles):
    for c in cles:
        if c in r and r[c]:
            return r[c]
    return None


def nblignes(p):
    return sum(1 for _ in open(p, encoding="utf-8")) if os.path.exists(p) else 0


def collect_vision():
    p = out("hf", "vision.jsonl")
    pris, deja = 0, nblignes(p)
    cible = 9000 - deja
    if cible <= 0:
        return
    for ds_id, cles in [("Gustavosta/Stable-Diffusion-Prompts",
                         ["Prompt", "prompt", "test_prompt", "text"]),
                        ("ChristophSchuhmann/MS_COCO_2017_URL_TEXT",
                         ["TEXT", "caption", "text", "llava_caption"])]:
        if pris >= cible:
            break
        try:
            ds = load_dataset(ds_id, split="train", streaming=True)
            n = 0
            for r in islice(ds, cible - pris + 200):
                c = champ(r, cles)
                if not c or len(str(c)) < 15:
                    continue
                jlog(p, {"type": "vision_texte", "src": f"hf/{ds_id}",
                         "captions": [str(c)[:400]]})
                n += 1
                if pris + n >= cible:
                    break
            if n:
                pris += n
                log(f"vision : +{n} <- {ds_id}")
        except Exception as e:
            err(f"vision[{ds_id}]", e)
    log(f"vision total vague 2b : +{pris}")


def collect_afrique():
    p = out("hf", "afrique.jsonl")
    pris, deja = 0, nblignes(p)
    cible = 3000 - deja
    if cible <= 0:
        return
    cands = [("m-a-d-i/wori-wolof-instructions",
              ["instruction", "text", "prompt"],
              ["output", "response", "completion"]),
             ("oza75/bambara-texts", ["text", "sentence", "content"], None),
             ("startlingadama/bambara-french",
              ["bambara", "source", "text"], ["french", "target"]),
             ("community-datasets/swahili_news",
              ["text", "content", "news"], None),
             ("iamshnoo/alpaca-cleaned-swahili",
              ["instruction", "text"], ["output", "response"])]
    for ds_id, ki, ko in cands:
        if pris >= cible:
            break
        try:
            ds = load_dataset(ds_id, split="train", streaming=True)
            n = 0
            for r in islice(ds, cible - pris + 100):
                i = champ(r, ki)
                if not i:
                    continue
                o = champ(r, ko) if ko else None
                if o:
                    t = f"{i} -> {o}"
                elif isinstance(i, list):
                    t = " ".join(str(x) for x in i)
                else:
                    t = str(i)
                if len(t) < 40:
                    continue
                jlog(p, {"type": "afrique_langues", "src": f"hf/{ds_id}",
                         "texte": t[:600]})
                n += 1
                if pris + n >= cible:
                    break
            if n:
                pris += n
                log(f"afrique : +{n} <- {ds_id}")
        except Exception as e:
            err(f"afrique[{ds_id}]", e)
    log(f"afrique total vague 2b : +{pris}")


def main():
    log("=== VAGUE 2b CYCLE 3 : HF, séquentiel (vision + Afrique) ===")
    collect_vision()
    collect_afrique()
    inventaire = {}
    for racine, _d, files in os.walk(C3):
        for f in files:
            if f.endswith(".jsonl"):
                p = os.path.join(racine, f)
                inventaire[os.path.relpath(p, C3)] = sum(
                    1 for _ in open(p, encoding="utf-8"))
    total = sum(inventaire.values())
    save_manifest("hf3", {"site": "huggingface",
                          "duree_s": time.time() - T0,
                          "total_cumule": total,
                          "fichiers": inventaire,
                          "erreurs": ERREURS[:30]})
    log(f"VAGUE 2b TERMINÉE : total cumulé {total} enregistrements")


if __name__ == "__main__":
    main()
