"""ADC 2/6 — Mémoire interne : BM25 sur le corpus entraîné + mémoire acquise
entre les requêtes, et stock de faits/règles extraits (data/memory/facts.jsonl).

Le corpus entraîné (data/c1/train.jsonl) est la « connaissance dormante » du
modèle ; acquired.jsonl est ce que l'ADC a rapatrié lors des requêtes
précédentes ; facts.jsonl les règles/formules extraites. Les trois sont
indexés ensemble : chaque requête hérite des acquis des précédentes."""
import json
import math
import os
import re
import time
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..", "..")
MEMD = os.path.join(REPO, "data", "memory")
CORPUS = os.path.join(REPO, "data", "c1", "train.jsonl")
ACQUIRED = os.path.join(MEMD, "acquired.jsonl")
FACTS = os.path.join(MEMD, "facts.jsonl")

_WORD = re.compile(r"[a-zà-ÿ0-9]{3,}")

def tokens(text):
    return _WORD.findall(text.lower())


def record_text(rec):
    if rec.get("text"):
        return rec["text"]
    return " ".join(m.get("content", "") for m in rec.get("messages", []))


class BM25:
    def __init__(self, k1=1.5, b=0.75):
        self.k1, self.b = k1, b
        self.postings = {}   # token -> {doc_id: tf}
        self.doclen = {}
        self.n_docs = 0

    def add(self, doc_id, text):
        toks = tokens(text)[:1200]
        self.doclen[doc_id] = len(toks)
        self.n_docs += 1
        for t in set(toks):
            self.postings.setdefault(t, {})[doc_id] = toks.count(t)

    def search(self, query, k=5):
        q = [t for t in tokens(query) if t in self.postings]
        if not q:
            return []
        avgdl = sum(self.doclen.values()) / max(self.n_docs, 1)
        scores = {}
        for t in q:
            idf = math.log(1 + (self.n_docs - len(self.postings[t]) + 0.5) /
                           (len(self.postings[t]) + 0.5))
            for doc_id, tf in self.postings[t].items():
                dl = self.doclen[doc_id]
                s = idf * tf * (self.k1 + 1) / (tf + self.k1 * (1 - self.b + self.b * dl / avgdl))
                scores[doc_id] = scores.get(doc_id, 0.0) + s
        return sorted(scores.items(), key=lambda x: -x[1])[:k]


def build_index(max_docs=20000):
    """Indexe corpus entraîné + mémoire acquise. Retourne (index, docs)."""
    docs = {}
    idx = BM25()
    paths = [p for p in (CORPUS, ACQUIRED) if os.path.exists(p)]
    i = 0
    for path in paths:
        with open(path, encoding="utf-8") as f:
            for line in f:
                if i >= max_docs:
                    break
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                text = record_text(rec)[:1500]
                if len(text) < 40:
                    continue
                docs[i] = {"text": text, "src": rec.get("src", "memoire"),
                           "kind": "corpus" if path == CORPUS else "acquis"}
                idx.add(i, text)
                i += 1
    return idx, docs


def load_facts():
    if not os.path.exists(FACTS):
        return []
    with open(FACTS, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def search_facts(query_kws, k=6):
    facts = load_facts()
    out = []
    for fa in facts:
        t = tokens(fa.get("fait", "").lower())
        score = sum(1 for kw in query_kws if kw in t)
        if score:
            out.append((score, fa))
    out.sort(key=lambda x: -x[0])
    return [fa for _, fa in out[:k]]


def append_facts(new_facts, domaine):
    os.makedirs(MEMD, exist_ok=True)
    seen = set()
    if os.path.exists(FACTS):
        with open(FACTS, encoding="utf-8") as f:
            seen = {json.loads(l).get("fait", "")[:120] for l in f if l.strip()}
    with open(FACTS, "a", encoding="utf-8") as f:
        for fa in new_facts:
            if fa[:120] in seen:
                continue
            seen.add(fa[:120])
            f.write(json.dumps({"fait": fa, "domaine": domaine,
                                "date": date.today().isoformat(),
                                "ts": time.time()},
                               ensure_ascii=False) + "\n")


if __name__ == "__main__":
    import sys
    t0 = time.time()
    idx, docs = build_index()
    hits = idx.search(" ".join(sys.argv[1:]), k=3)
    print(f"index: {idx.n_docs} docs en {time.time()-t0:.1f}s")
    for s, d in hits:
        print(f"  [{docs[d]['kind']}/{docs[d]['src']}] {s:.2f} :: "
              f"{docs[d]['text'][:120]}...")
