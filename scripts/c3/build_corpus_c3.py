#!/usr/bin/env python3
"""Corpus c3 : convertit toute la collecte en records SFT (messages chat
ou texte brut), déduplique, split train/heldout, manifeste exact par
source. Mêmes règles que build_corpus_c2. Sortie : data/c3/{train,
heldout}.jsonl + manifest_c3.json (copié aussi dans docs/results/)."""
import json
import os
import random
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common_c3 import C3, LOGD, log  # noqa: E402

random.seed(42)

CONV = {  # (question utilisateur, clé réponse) par type
    "vision_texte": ("Décris cette image.", "captions"),
    "robotique_episode": ("Liste les informations de cet épisode robotique.",
                          None),
    "robotique_traj": ("Décris cette trajectoire de robot.", None),
    "code_fonction": ("Écris une fonction à partir de cette description.",
                      "code"),
    "voix_transcript": ("Transcris cet enregistrement audio.", "texte"),
    "musique_desc": ("Décris cette musique.", "caption"),
    "son_desc": ("Décris ce son de la vie réelle.", "caption"),
}
TEXTE_BRUT = {"connaissances", "afrique_langues", "code_web",
              "musique_tags", "son_ontologie", "ui_ecran", "multilingue",
              "instrument_note", "dataset_robotique"}


def record_chat(r):
    t = r.get("type", "")
    if t in ("code_instruction", "instruction_generale"):
        instr = r.get("instruction", "")
        out = r.get("sortie", "")
        if instr and out:
            return {"messages": [{"role": "user", "content": instr},
                                 {"role": "assistant", "content": out}],
                    "src": r["src"], "type": t}
        return None
    if t in CONV:
        q = CONV[t][0]
        if t == "vision_texte":
            caps = r.get("captions") or [r.get("caption", "")]
            a = caps[0] if caps else ""
        else:
            a = r.get(CONV[t][1] or "", "")
            if not a:
                a = json.dumps({k: v for k, v in r.items()
                                if k not in ("src", "type")},
                               ensure_ascii=False)[:900]
        if not a:
            return None
        return {"messages": [{"role": "user", "content": q},
                             {"role": "assistant", "content": a}],
                "src": r["src"], "type": t}
    if t in TEXTE_BRUT or r.get("texte"):
        t2 = r.get("texte") or json.dumps(r, ensure_ascii=False)[:1500]
        if len(t2) < 60:
            return None
        return {"text": t2, "src": r["src"], "type": t or "divers"}
    return None


def main():
    recs, vus, sources = [], set(), {}
    for racine, _d, files in os.walk(C3):
        for f in files:
            if not f.endswith(".jsonl") or f in ("train.jsonl",
                                                 "heldout.jsonl"):
                continue
            p = os.path.join(racine, f)
            for line in open(p, encoding="utf-8"):
                try:
                    r = json.loads(line)
                except Exception:
                    continue
                c = record_chat(r)
                if c is None:
                    continue
                cle = (c.get("type"), (c.get("text") or
                                       json.dumps(c.get("messages"),
                                                  ensure_ascii=False))[:200])
                if cle in vus:
                    continue
                vus.add(cle)
                recs.append(c)
                sources[c["src"]] = sources.get(c["src"], 0) + 1

    random.shuffle(recs)
    heldout = recs[:150]
    train = recs[150:]
    os.makedirs(C3, exist_ok=True)
    with open(os.path.join(C3, "train.jsonl"), "w", encoding="utf-8") as f:
        for r in train:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with open(os.path.join(C3, "heldout.jsonl"), "w", encoding="utf-8") as f:
        for r in heldout:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    manifest = {
        "cycle": "C3",
        "date": "2026-12-24",
        "total_records": len(recs),
        "train": len(train),
        "heldout": len(heldout),
        "par_source": dict(sorted(sources.items(),
                                  key=lambda kv: -kv[1])),
        "sources_exclues": {
            "lambdalabs/pokemon-blip-captions":
                "droits d'auteur (sprites Nintendo) — non collecté",
            "mozilla-foundation/common_voice": "gated — acceptation requise",
        },
    }
    with open(os.path.join(C3, "manifest_c3.json"), "w",
              encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    try:
        docs = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                            "..", "..", "docs", "results")
        os.makedirs(docs, exist_ok=True)
        shutil.copy(os.path.join(C3, "manifest_c3.json"),
                    os.path.join(docs, "manifest_c3.json"))
    except Exception:
        pass
    log(f"CORPUS C3 : {len(recs)} records "
        f"(train {len(train)} / heldout {len(heldout)}), "
        f"{len(sources)} sources")


if __name__ == "__main__":
    main()
