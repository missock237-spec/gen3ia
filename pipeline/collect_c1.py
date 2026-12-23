#!/usr/bin/env python3
"""Cycle 1 — collecte à licences commerciales vérifiées (4 agents × 10 tours).
Audit API HF effectué le jour de la collecte :
  RETENUES
   - HuggingFaceH4/ultrachat_200k   MIT           (dialogues multi-tours)
   - HuggingFaceTB/smoltalk         Apache-2.0    (SFT, sous-configs pures uniquement :
      smol-magpie-ultra / smol-constraints / smol-rewrite / smol-summarize)
   - PolyAI/minds14                 CC BY-4.0     (transcriptions vocales, attribution)
   - Salesforce/wikitext            CC BY-SA-3.0  (encyclopédique, copyleft signalé)
  EXCLUES (incompatibles commercial)
   - HuggingFaceH4/no_robots   CC BY-NC-4.0
   - DailyDialog (Kaggle)      CC BY-NC-SA-4.0
   - Flickr8k (Kaggle)         licence académique (recherche)
   - Dialogues MCU (Kaggle)    droits d'auteur (scénarios)
   - Snippets web              conditions d'utilisation floues
Sortie: data/raw/c1/{agent}_tourXX.jsonl (chat: messages bruts ; texte: champ text)."""
import json, os, sys

from datasets import load_dataset

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "raw", "c1")
os.makedirs(OUT, exist_ok=True)
N_ROUNDS = 10
PER_ROUND = {"smoltalk": 350, "ultrachat": 350, "minds14": 120, "wikitext": 2000}

SOURCES = {
    "smoltalk": ("HuggingFaceTB/smoltalk", "smol-magpie-ultra", "train"),
    "ultrachat": ("HuggingFaceH4/ultrachat_200k", "default", "train_sft"),
    "minds14": ("PolyAI/minds14", "all", "train"),
    "wikitext": ("Salesforce/wikitext", "wikitext-2-raw-v1", "train"),
}

def clean_messages(ex):
    msgs = []
    for m in ex.get("messages") or []:
        role = m.get("role")
        content = (m.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            msgs.append({"role": role, "content": content})
    return msgs if len(msgs) >= 2 else None

def main():
    selected = sys.argv[1:] or list(PER_ROUND)
    for agent in selected:
        name, config, split = SOURCES[agent]
        per = PER_ROUND[agent]
        counts = {r: 0 for r in range(1, N_ROUNDS + 1)}
        files = {r: open(os.path.join(OUT, f"{agent}_tour{r:02d}.jsonl"), "w",
                         encoding="utf-8") for r in range(1, N_ROUNDS + 1)}
        n_fail = 0
        try:
            ds = load_dataset(name, config, split=split, streaming=True)
            if agent == "minds14":  # audio brut sans décodage (texte seul ici)
                try:
                    from datasets import Audio
                    ds = ds.cast_column("audio", Audio(decode=False))
                except Exception:
                    pass
            for i, ex in enumerate(ds):
                rnd = i // per + 1
                if rnd > N_ROUNDS:
                    break
                try:
                    if agent in ("smoltalk", "ultrachat"):
                        rec = clean_messages(ex)
                    elif agent == "minds14":
                        t = (ex.get("transcription") or "").strip()
                        rec = ({"text": f"[audio-{ex.get('lang', '?')}] {t}"}
                               if len(t) > 3 else None)
                    else:
                        t = (ex.get("text") or "").strip()
                        rec = ({"text": t} if len(t) > 40 else None)
                except Exception:
                    n_fail += 1
                    rec = None
                if rec:
                    rec["src"] = agent
                    files[rnd].write(json.dumps(rec, ensure_ascii=False) + "\n")
                    counts[rnd] += 1
        except Exception as e:
            print(f"[{agent}] ERREUR: {repr(e)[:300]}", flush=True)
        finally:
            for f in files.values():
                f.close()
        print(f"[{agent}] {name} ({config}) -> tours: {counts} (échecs: {n_fail})",
              flush=True)

if __name__ == "__main__":
    main()
