#!/usr/bin/env python3
"""Fusionne la collecte des 10 agents (web / hf / kaggle) en un corpus propre,
isole un jeu de validation et un jeu de test tenus à l'écart, et imprime
les statistiques réelles (documents, caractères, tokens estimés)."""
import glob, hashlib, json, os, random

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "..", "data", "raw")
OUTD = os.path.join(HERE, "..", "data", "corpus")
LOGD = os.path.join(HERE, "..", "data", "logs")
os.makedirs(OUTD, exist_ok=True)
random.seed(42)

MIN_LEN = 40          # caractères minimum
MAX_DOCS = 220000     # garde-fou mémoire (RAM 4 Go)

def iter_docs():
    for path in sorted(glob.glob(os.path.join(RAW, "**", "*.jsonl"), recursive=True)):
        src = os.path.basename(path).split("_")[0]
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                t = (rec.get("text") or "").strip()
                if len(t) >= MIN_LEN:
                    yield src, t
    for path in sorted(glob.glob(os.path.join(RAW, "**", "*.txt"))):
        src = os.path.basename(path).split("_")[0]
        with open(path, encoding="utf-8", errors="ignore") as f:
            for para in f.read().split("\n\n"):
                para = para.strip()
                if len(para) >= MIN_LEN:
                    yield src, para

def main():
    seen = set()
    docs = []
    stats = {}
    for src, t in iter_docs():
        if len(docs) >= MAX_DOCS:
            break
        h = hashlib.md5(t[:500].encode()).hexdigest()
        if h in seen:
            continue
        seen.add(h)
        docs.append((src, t))
        s = stats.setdefault(src, {"docs": 0, "chars": 0})
        s["docs"] += 1
        s["chars"] += len(t)

    random.shuffle(docs)
    n = len(docs)
    n_test, n_valid = max(200, n // 50), max(200, n // 50)
    test, valid, train = docs[:n_test], docs[n_test:n_test + n_valid], docs[n_test + n_valid:]

    def dump(name, part):
        with open(os.path.join(OUTD, name), "w", encoding="utf-8") as f:
            for src, t in part:
                f.write(t + "\n\n")
        return sum(len(t) for _, t in part)

    chars = {"train": dump("train.txt", train),
             "valid": dump("valid.txt", valid),
             "test": dump("test.txt", test)}

    print(f"documents conservés: {n} (sur {MAX_DOCS} max)")
    for src, s in sorted(stats.items()):
        est_tok = s["chars"] / 4  # estimation ~4 caractères/token
        print(f"  {src:8s}: {s['docs']:7d} docs | {s['chars']/1e6:8.2f} Mo car. | "
              f"~{est_tok/1e6:6.2f} M tokens")
    total_chars = sum(s["chars"] for s in stats.values())
    print(f"  TOTAL   : {n} docs | {total_chars/1e6:.2f} Mo caractères | "
          f"~{total_chars/4e6:.2f} M tokens")
    print(f"train/valid/test: {len(train)}/{len(valid)}/{len(test)} docs — "
          f"{chars['train']/1e6:.1f}/{chars['valid']/1e6:.2f}/{chars['test']/1e6:.2f} Mo")

    with open(os.path.join(LOGD, "corpus_stats.json"), "w") as f:
        json.dump({"docs": n, "stats_par_source": stats,
                   "decoupe": chars}, f, indent=2)

if __name__ == "__main__":
    main()
