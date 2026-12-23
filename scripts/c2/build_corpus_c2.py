#!/usr/bin/env python3
"""Corpus c2 multimodal : convertit toute la collecte en records SFT
(messages chat ou texte brut), split train/heldout, manifeste de comptes
exacts par source. Sortie : data/c2/{train,heldout}.jsonl + manifeste."""
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import C2, LOGD, log  # noqa: E402

random.seed(42)

CONV = {  # (question utilisateur, clé réponse) par type
    "vision_texte": ("Décris cette image.", "captions"),
    "robotique_episode": ("Liste les informations de cet épisode robotique.",
                          None),
    "robotique_traj": ("Décris cette trajectoire de robot.", None),
    "code_fonction": ("Écris une fonction à partir de cette description.",
                      "code"),
    "code_instruction": (None, "sortie"),          # instruction déjà présente
    "voix_transcript": ("Transcris cet enregistrement audio.", "texte"),
    "voix_transcript_fr": ("Transcris cet enregistrement audio.", "texte"),
    "musique_desc": ("Décris cette musique.", "caption"),
    "son_desc": ("Décris ce son de la vie réelle.", "caption"),
}


def record_chat(r):
    t = r.get("type", "")
    if t == "code_instruction":
        instr = r.get("instruction", "")
        out = r.get("sortie", "")
        if instr and out:
            return {"messages": [{"role": "user", "content": instr},
                                 {"role": "assistant", "content": out}],
                    "src": r["src"], "type": t}
        return None
    if t in ("code_web", "voix_transcript_fr") or t.startswith("conduite") \
            or t in ("design_public", "dataset_afrique", "afrique_",
                     "musique_tags", "son_ontologie", "son_clip_meta",
                     "ui_ecran", "ui_ecran_meta", "vision_classif",
                     "multilingue", "instrument_note", "dataset_robotique"):
        return {"text": json.dumps(r, ensure_ascii=False)[:1500],
                "src": r["src"], "type": t}
    if t in CONV:
        q = CONV[t][0]
        if t == "vision_texte":
            caps = r.get("captions") or [r.get("caption", "")]
            a = caps[0] if caps else ""
        else:
            a = r.get(CONV[t][1] or "", "")
            if not a:
                a = json.dumps({k: v for k, v in r.items()
                                if k not in ("src", "type", "licence")},
                               ensure_ascii=False)[:600]
        if len(str(a)) < 15:
            return None
        return {"messages": [{"role": "user", "content": q},
                             {"role": "assistant", "content": str(a)[:800]}],
                "src": r["src"], "type": t}
    return {"text": json.dumps(r, ensure_ascii=False)[:1500],
            "src": r.get("src", "?"), "type": t}


def main():
    stats = {}
    train, heldout = [], []
    for racine, _d, files in os.walk(C2):
        for f in sorted(files):
            if not f.endswith(".jsonl"):
                continue
            p = os.path.join(racine, f)
            n_in = n_out = 0
            for line in open(p, encoding="utf-8"):
                n_in += 1
                try:
                    r = json.loads(line)
                except Exception:
                    continue
                rec = record_chat(r)
                if not rec:
                    continue
                n_out += 1
                (heldout if random.random() < 0.05 else train).append(rec)
            if n_in:
                stats[os.path.relpath(p, C2)] = {"lus": n_in, "retomus": n_out}
    random.shuffle(train)
    random.shuffle(heldout)
    train = train[:6000]
    heldout = heldout[:120]
    with open(os.path.join(C2, "train.jsonl"), "w", encoding="utf-8") as f:
        for r in train:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with open(os.path.join(C2, "heldout.jsonl"), "w", encoding="utf-8") as f:
        for r in heldout:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with open(os.path.join(C2, "manifeste_corpus.json"), "w",
              encoding="utf-8") as f:
        json.dump({"train": len(train), "heldout": len(heldout),
                   "stats_par_fichier": stats}, f, ensure_ascii=False,
                  indent=2)
    log(f"corpus c2: train={len(train)} heldout={len(heldout)} "
        f"(fichiers: {len(stats)})")


if __name__ == "__main__":
    main()
