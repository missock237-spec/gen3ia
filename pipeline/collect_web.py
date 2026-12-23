#!/usr/bin/env python3
"""Agents web de collecte pour gen3ia — 3 agents x 10 tours.
Chaque agent interroge le moteur de recherche (web_search) sur un lot de
requêtes thématiques et stocke titre + extrait + url en JSONL."""
import json, os, re, subprocess, time

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "raw", "web")
LOGD = os.path.join(HERE, "..", "data", "logs")
os.makedirs(OUT, exist_ok=True)
os.makedirs(LOGD, exist_ok=True)

N_AGENTS, N_ROUNDS, Q_PER_ROUND = 3, 10, 2

QUERIES = [
    "transformer architecture explained",
    "instruction tuning large language models",
    "multimodal vision language model training",
    "speech recognition datasets overview",
    "text to speech natural voice synthesis",
    "image captioning datasets COCO Flickr",
    "pretraining vs fine tuning LLM",
    "RLHF alignment process explained",
    "perplexity language model evaluation",
    "conversational AI dialogue systems design",
    "vision transformer ViT explained",
    "wav2vec self-supervised speech learning",
    "CLIP contrastive image text pretraining",
    "LLM benchmark MMLU HellaSwag",
    "web crawl data cleaning training corpus",
    "retrieval augmented generation pipeline",
    "diffusion models image generation explained",
    "neural vocoder HiFi-GAN audio",
    "tokenization BPE sentencepiece explained",
    "chain of thought prompting",
    "open source LLM training recipes data mixture",
    "multilingual NLP corpora OSCAR CCNet",
    "video understanding models data",
    "common voice crowd sourced speech dataset",
    "loRA parameter efficient fine tuning",
    "synthetic data generation for LLM training",
    "evaluating chatbots human preference",
    "curriculum learning training order",
    "knowledge distillation smaller models",
    "ASR error rate WER CER metrics",
]

def search(query, num=8, retries=2):
    """Retourne une liste de dicts {text, url, query} ou {'error': ...}."""
    raw = ""
    for attempt in range(retries + 1):
        try:
            r = subprocess.run(
                ["z-ai", "function", "-n", "web_search", "-a",
                 json.dumps({"query": query, "num": num})],
                capture_output=True, text=True, timeout=90)
            raw = r.stdout.strip()
            data = None
            if raw:
                # le CLI z-ai entoure le JSON de lignes de log : extraire le JSON
                i, j = raw.find("["), raw.rfind("]")
                k, l = raw.find("{"), raw.rfind("}")
                try:
                    if i != -1 and j > i:
                        data = json.loads(raw[i:j + 1])
                    elif k != -1 and l > k:
                        data = json.loads(raw[k:l + 1])
                except Exception:
                    data = None
        except Exception as e:
            data = {"__exc__": repr(e)}
        if data is not None:
            break
        time.sleep(2.0)  # rate-limit éventuel : on réessaie
    items = None
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        for k in ("results", "result", "search_results", "items", "data"):
            v = data.get(k)
            if isinstance(v, list):
                items = v
                break
            if isinstance(v, dict):
                for k2 in ("results", "result", "items"):
                    if isinstance(v.get(k2), list):
                        items = v[k2]
                        break
                if items:
                    break
    if items is None:
        return {"error": "format inconnu: " + str(data)[:200]}
    out = []
    for it in items:
        if isinstance(it, dict):
            txt = " ".join(str(it.get(k, "") or "") for k in
                           ("title", "name", "snippet", "content", "description", "text", "body"))
            txt = re.sub(r"\s+", " ", txt).strip()
            if len(txt) >= 30:
                out.append({"text": txt,
                            "url": it.get("url") or it.get("link"),
                            "query": query})
    return {"items": out}

def main():
    total, errors = 0, 0
    for agent in range(N_AGENTS):
        for rnd in range(1, N_ROUNDS + 1):
            base = (agent * N_ROUNDS * Q_PER_ROUND + (rnd - 1) * Q_PER_ROUND) % len(QUERIES)
            batch = [QUERIES[(base + i) % len(QUERIES)] for i in range(Q_PER_ROUND)]
            recs = []
            for q in batch:
                res = search(q)
                if "items" in res:
                    recs += res["items"]
                else:
                    errors += 1
                time.sleep(1.0)
            path = os.path.join(OUT, f"web_agent{agent+1}_tour{rnd:02d}.jsonl")
            if os.path.exists(path) and os.path.getsize(path) > 50:
                continue  # tour déjà rempli (reprise idempotente)
            with open(path, "w", encoding="utf-8") as f:
                for rec in recs:
                    f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            total += len(recs)
            print(f"[web agent{agent+1} tour {rnd:2d}] {len(recs):3d} docs", flush=True)
    print(f"TOTAL web: {total} docs, {errors} erreurs")
    with open(os.path.join(LOGD, "web_summary.json"), "w") as f:
        json.dump({"docs": total, "erreurs": errors,
                   "agents": N_AGENTS, "tours": N_ROUNDS}, f, indent=2)

if __name__ == "__main__":
    main()
