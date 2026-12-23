#!/usr/bin/env python3
"""Cycle 1 — construction du corpus commercial-compatible + manifeste de traçabilité.
Fusionne data/raw/c1/*.jsonl, déduplique, découpe train/heldout et écrit
data/c1/{train,heldout}.jsonl + manifest.json (licences par source, exclusions)."""
import glob, hashlib, json, os, random
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "..", "data", "raw", "c1")
OUTD = os.path.join(HERE, "..", "data", "c1")
LOGD = os.path.join(HERE, "..", "data", "logs")
os.makedirs(OUTD, exist_ok=True)
os.makedirs(LOGD, exist_ok=True)
random.seed(42)

LICENCES = {
    "smoltalk": {"dataset": "HuggingFaceTB/smoltalk (config smol-magpie-ultra)",
                 "licence": "Apache-2.0", "commercial_ok": True,
                 "url": "https://huggingface.co/datasets/HuggingFaceTB/smoltalk"},
    "ultrachat": {"dataset": "HuggingFaceH4/ultrachat_200k (split train_sft)",
                  "licence": "MIT", "commercial_ok": True,
                  "url": "https://huggingface.co/datasets/HuggingFaceH4/ultrachat_200k"},
    "minds14": {"dataset": "PolyAI/minds14 (transcriptions, audio exclu en local)",
                "licence": "CC BY-4.0", "commercial_ok": True,
                "url": "https://huggingface.co/datasets/PolyAI/minds14"},
    "wikitext": {"dataset": "Salesforce/wikitext (wikitext-2-raw-v1)",
                 "licence": "CC BY-SA-3.0", "commercial_ok": True,
                 "url": "https://huggingface.co/datasets/Salesforce/wikitext",
                 "note": "copyleft share-alike : impose CC BY-SA sur les redistributions du corpus"},
}
EXCLUSIONS = {
    "HuggingFaceH4/no_robots": "CC BY-NC-4.0 — usage non commercial interdit",
    "DailyDialog (Kaggle, cycle 0)": "CC BY-NC-SA-4.0 — non commercial",
    "Flickr8k captions (Kaggle, cycle 0)": "licence académique — recherche uniquement",
    "Dialogues MCU (Kaggle, cycle 0)": "droits d'auteur (scénarios Marvel)",
    "Snippets web (cycle 0)": "conditions d'utilisation des moteurs floues",
}

def iter_docs():
    for path in sorted(glob.glob(os.path.join(RAW, "*.jsonl"))):
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                msgs = rec.get("messages")
                text = rec.get("text") or " ".join(
                    m.get("content", "") for m in (msgs or []))
                if len(text) >= 40:
                    yield rec.get("src", "?"), rec, len(text)

def main():
    seen, docs, stats = set(), [], {}
    for src, rec, nchars in iter_docs():
        key = (rec.get("text") or json.dumps(rec.get("messages", "")))[:500]
        h = hashlib.md5(key.encode()).hexdigest()
        if h in seen:
            continue
        seen.add(h)
        docs.append(rec)
        s = stats.setdefault(src, {"docs": 0, "chars": 0})
        s["docs"] += 1
        s["chars"] += nchars

    random.shuffle(docs)
    n_hold = max(60, len(docs) // 25)
    heldout, train = docs[:n_hold], docs[n_hold:]

    def dump(name, part):
        with open(os.path.join(OUTD, name), "w", encoding="utf-8") as f:
            for rec in part:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    dump("train.jsonl", train)
    dump("heldout.jsonl", heldout)

    total_docs = len(docs)
    total_chars = sum(s["chars"] for s in stats.values())
    manifest = {
        "cycle": "C1", "date": date.today().isoformat(),
        "base_model": {"nom": "HuggingFaceTB/SmolLM2-135M", "licence": "Apache-2.0"},
        "sources_retained": LICENCES, "sources_exclues": EXCLUSIONS,
        "stats_par_source": stats,
        "decoupe": {"train": len(train), "heldout": len(heldout)},
        "total": {"docs": total_docs, "chars": total_chars,
                  "tokens_estimes": round(total_chars / 4)},
    }
    with open(os.path.join(OUTD, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(f"corpus C1: {total_docs} docs | {total_chars/1e6:.2f} Mo car. | "
          f"~{total_chars/4e6:.2f} M tokens")
    for src, s in sorted(stats.items()):
        print(f"  {src:10s}: {s['docs']:6d} docs | {s['chars']/1e6:7.2f} Mo")
    print(f"train/heldout: {len(train)}/{len(heldout)} — manifeste écrit")

if __name__ == "__main__":
    main()
