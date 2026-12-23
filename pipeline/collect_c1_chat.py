#!/usr/bin/env python3
"""Cycle 1 — collecte chat (smoltalk + ultrachat) via pyarrow + HfFileSystem.
Contourne le bug de décodage streaming de `datasets` (colonnes messages
list<struct>). Lecture séquentielle partielle des parquets : seules les lignes
nécessaires sont téléchargées."""
import json, os

import pyarrow.parquet as pq
from huggingface_hub import HfFileSystem

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "raw", "c1")
os.makedirs(OUT, exist_ok=True)
N_ROUNDS = 10

PATTERNS = {
    "smoltalk": ["datasets/HuggingFaceTB/smoltalk/**/smol-magpie-ultra/*.parquet",
                 "datasets/HuggingFaceTB/smoltalk/smol-magpie-ultra/*.parquet",
                 "datasets/HuggingFaceTB/smoltalk/**/*magpie*/*.parquet"],
    "ultrachat": ["datasets/HuggingFaceH4/ultrachat_200k/**/train_sft*.parquet",
                  "datasets/HuggingFaceH4/ultrachat_200k/data/train_sft*.parquet"],
}
PER_ROUND = {"smoltalk": 250, "ultrachat": 350}

def collect_rows(fs, patterns, n):
    files = []
    for pattern in patterns:
        files = sorted(fs.glob(pattern))
        if files:
            print(f"  {len(files)} fichiers parquet trouvés via {pattern}",
                  flush=True)
            break
    rows = []
    for f in files[:4]:
        with fs.open(f, "rb") as fh:
            pf = pq.ParquetFile(fh)
            for batch in pf.iter_batches(batch_size=128):
                for row in batch.to_pylist():
                    rows.append(row)
                    if len(rows) >= n:
                        return rows
    return rows

def clean_messages(msgs):
    out = []
    for m in msgs or []:
        role = m.get("role")
        content = (m.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            out.append({"role": role, "content": content})
    return out if len(out) >= 2 else None

def main():
    fs = HfFileSystem(token=os.environ.get("HF_TOKEN") or None)
    for agent, patterns in PATTERNS.items():
        per = PER_ROUND[agent]
        rows = collect_rows(fs, patterns, per * N_ROUNDS)
        counts = {r: 0 for r in range(1, N_ROUNDS + 1)}
        files = {r: open(os.path.join(OUT, f"{agent}_tour{r:02d}.jsonl"), "w",
                         encoding="utf-8") for r in range(1, N_ROUNDS + 1)}
        for i, ex in enumerate(rows):
            rnd = i // per + 1
            if rnd > N_ROUNDS:
                break
            rec = clean_messages(ex.get("messages"))
            if rec:
                files[rnd].write(json.dumps(
                    {"messages": rec, "src": agent},
                    ensure_ascii=False) + "\n")
                counts[rnd] += 1
        for f in files.values():
            f.close()
        print(f"[{agent}] {len(rows)} lignes parquet -> tours: {counts}",
              flush=True)

if __name__ == "__main__":
    main()
