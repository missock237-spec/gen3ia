#!/usr/bin/env python3
"""Agents Hugging Face de collecte pour gen3ia — 4 agents x 10 tours.
 hf_1 : wikitext-2-raw-v1      (corpus encyclopédique, modèle de langue)
 hf_2 : no_robots              (dialogues 100% humains, instruction)
 hf_3 : ultrachat_200k         (conversations multi-tours)
 hf_4 : minds14                (audio + transcription — domaine « speech »)
Chaque agent effectue une seule passe en streaming et route les exemples
dans 10 fichiers, un par tour. Les tokens ne sont jamais écrits sur disque :
HF_TOKEN est lu par la lib huggingface_hub via l'environnement."""
import json, os, sys

from datasets import load_dataset

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "raw", "hf")
os.makedirs(OUT, exist_ok=True)
N_ROUNDS = 10

# exemples par tour pour chaque agent
PER_ROUND = {"hf_1": 2000, "hf_2": 900, "hf_3": 300, "hf_4": 150}

def route(agent, examples):
    """Générateur : rend (tour, exemple_texte)."""
    per = PER_ROUND[agent]
    for i, ex in enumerate(examples):
        rnd = i // per + 1
        if rnd > N_ROUNDS:
            break
        yield rnd, ex

def fmt_dialogue(ex):
    """no_robots / ultrachat : messages -> dialogue texte."""
    msgs = ex.get("messages") or []
    parts = []
    for m in msgs:
        role = "U" if m.get("role") == "user" else "A"
        parts.append(f"{role}: {m.get('content','').strip()}")
    if ex.get("prompt") and not parts:
        parts.append("U: " + str(ex["prompt"]).strip())
    return "\n".join(p for p in parts if p.strip())

def main():
    sel = sys.argv[1:] or None  # ex. : python collect_hf.py hf_4
    for agent, cfg in {
        "hf_1": ("Salesforce/wikitext", "wikitext-2-raw-v1", "train"),
        "hf_2": ("HuggingFaceH4/no_robots", None, "train"),
        "hf_3": ("HuggingFaceH4/ultrachat_200k", "default", "train_sft"),
        "hf_4": ("PolyAI/minds14", "all", "train"),
    }.items():
        if sel and agent not in sel:
            continue
        name, config, split = cfg
        counts = {r: 0 for r in range(1, N_ROUNDS + 1)}
        files = {r: open(os.path.join(OUT, f"{agent}_tour{r:02d}.jsonl"), "w",
                         encoding="utf-8") for r in range(1, N_ROUNDS + 1)}
        try:
            if config:
                ds = load_dataset(name, config, split=split, streaming=True)
            else:
                ds = load_dataset(name, split=split, streaming=True)
            if agent == "hf_4":
                # audio brut sans décodage (pas besoin de torchcodec pour le texte)
                try:
                    from datasets import Audio
                    ds = ds.cast_column("audio", Audio(decode=False))
                except Exception:
                    pass
            def to_text(ex):
                if agent == "hf_1":
                    t = (ex.get("text") or "").strip()
                    return t if len(t) > 40 else None
                if agent == "hf_4":
                    t = (ex.get("transcription") or "").strip()
                    return (f"[audio-fr/{ex.get('lang','?')}] {t}"
                            if len(t) > 3 else None)
                return fmt_dialogue(ex) or None
            n_fail = 0
            for rnd, ex in route(agent, ds):
                try:
                    t = to_text(ex)
                except Exception:
                    n_fail += 1
                    t = None
                if t:
                    files[rnd].write(json.dumps({"text": t, "src": agent},
                                                ensure_ascii=False) + "\n")
                    counts[rnd] += 1
        finally:
            for f in files.values():
                f.close()
        print(f"[{agent}] {name} -> tours: {counts} (échecs lecture: {n_fail})",
              flush=True)

if __name__ == "__main__":
    main()
