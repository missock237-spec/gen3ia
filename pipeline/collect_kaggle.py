#!/usr/bin/env python3
"""Agents Kaggle de collecte pour gen3ia — 3 agents x 10 tours.
 kag_1 : dialogues / conversations
 kag_2 : images + captions
 kag_3 : transcriptions vocales (domaine speech)
Chaque agent cherche un petit dataset public (<100 Mo), le télécharge,
puis découpe le texte extrait en 10 lots (un par tour)."""
import csv, io, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "raw", "kaggle")
LOGD = os.path.join(HERE, "..", "data", "logs")
os.makedirs(OUT, exist_ok=True)
os.makedirs(LOGD, exist_ok=True)
N_ROUNDS = 10

AGENTS = {
    "kag_1": ["dialogue conversation chat", "movie lines dialog", "customer support chatbot"],
    "kag_2": ["image caption", "flickr captions annotations", "photos captions"],
    "kag_3": ["movie subtitles srt dataset", "tv series subtitles corpus", "subtitles srt corpus", "librispeech transcripts csv"],
}

def size_bytes(s):
    s = str(s or "").strip()
    if s.isdigit():                      # Kaggle renvoie souvent des octets bruts
        return float(s)
    m = re.match(r"([\d.]+)\s*(KB|MB|GB|B)", s, re.I)
    if not m:
        return None
    v = float(m.group(1)) * {"B": 1, "KB": 1e3, "MB": 1e6, "GB": 1e9}[m.group(2).upper()]
    return v

def cli(args, timeout=900):
    return subprocess.run(["kaggle"] + args, capture_output=True,
                          text=True, timeout=timeout)

def search_small(queries, limit=100 * 1024 * 1024):
    """Retourne (ref, size_str) du premier dataset < limit trouvé."""
    seen = set()
    for q in queries:
        try:
            r = cli(["datasets", "list", "--search", q, "--csv"])
            rows = list(csv.DictReader(io.StringIO(r.stdout)))
        except Exception:
            continue
        for row in rows:
            ref = (row.get("ref") or "").strip()
            sz = size_bytes(row.get("size"))
            if not ref or ref in seen or ref.count("/") != 1:
                continue
            seen.add(ref)
            if sz is not None and sz <= limit:
                return ref, row.get("size"), q
    return None, None, None

TEXT_EXT = {".txt", ".csv", ".tsv", ".jsonl", ".md", ".text", ".srt", ".vtt"}

def extract_texts(root):
    """Lit les fichiers texte et JSON d'un dossier téléchargé -> lignes."""
    lines = []
    for dirpath, _, files in os.walk(root):
        for fn in files:
            p = os.path.join(dirpath, fn)
            ext = os.path.splitext(fn)[1].lower()
            try:
                if os.path.getsize(p) > 60 * 1024 * 1024:
                    continue
                if ext == ".json":
                    with open(p, encoding="utf-8", errors="ignore") as f:
                        obj = json.load(f)
                    buf = []
                    def walk(o, buf=buf):
                        if isinstance(o, str):
                            s = " ".join(o.split())
                            if 25 <= len(s) <= 2000:
                                buf.append(s)
                        elif isinstance(o, list):
                            for v in o[:8000]:
                                walk(v)
                        elif isinstance(o, dict):
                            for v in o.values():
                                walk(v)
                    walk(obj)
                    lines.extend(buf[:40000])
                elif ext in TEXT_EXT:
                    with open(p, encoding="utf-8", errors="ignore") as f:
                        for line in f:
                            line = " ".join(line.split())
                            if len(line) >= 25 and "-->" not in line \
                                    and not line.isdigit():
                                lines.append(line)
            except Exception:
                continue
    return lines

def collect(agent, queries):
    dest = os.path.join(OUT, agent)
    ref_path = os.path.join(dest, "_ref.txt")
    if os.path.isdir(dest) and os.listdir(dest):
        ref = open(ref_path).read().strip() if os.path.exists(ref_path) else "cache"
        print(f"[{agent}] réutilisation du cache local ({ref})", flush=True)
    else:
        ref, size_str, q = search_small(queries)
        if not ref:
            print(f"[{agent}] aucun dataset trouvé pour {queries}", flush=True)
            return 0
        os.makedirs(dest, exist_ok=True)
        print(f"[{agent}] téléchargement {ref} ({size_str}) via « {q} »",
              flush=True)
        try:
            r = cli(["datasets", "download", "-d", ref, "-p", dest, "--unzip"],
                    timeout=900)
            if r.returncode != 0 and not os.listdir(dest):
                print(f"[{agent}] échec téléchargement: {r.stderr[:200]}",
                      flush=True)
                return 0
        except Exception as e:
            print(f"[{agent}] exception téléchargement: {e}", flush=True)
            return 0
        with open(ref_path, "w") as f:
            f.write(ref)
    lines = extract_texts(dest)
    # nettoyage léger : dédoublonnage en conservant l'ordre
    seen, clean = set(), []
    for line in lines:
        k = line[:300]
        if k not in seen:
            seen.add(k)
            clean.append(line)
    per = max(1, len(clean) // N_ROUNDS)
    total = 0
    for rnd in range(1, N_ROUNDS + 1):
        chunk = clean[(rnd - 1) * per: rnd * per if rnd < N_ROUNDS else len(clean)]
        with open(os.path.join(OUT, f"{agent}_tour{rnd:02d}.jsonl"), "w",
                  encoding="utf-8") as f:
            for line in chunk:
                f.write(json.dumps({"text": line, "src": agent,
                                    "dataset": ref}, ensure_ascii=False) + "\n")
        total += len(chunk)
    print(f"[{agent}] {ref}: {len(lines)} lignes brutes -> {total} propres en 10 tours",
          flush=True)
    return total

def main():
    stats = {}
    for agent, queries in AGENTS.items():
        stats[agent] = {"docs": collect(agent, queries)}
    with open(os.path.join(LOGD, "kaggle_summary.json"), "w") as f:
        json.dump(stats, f, indent=2)
    print("TOTAL kaggle:", sum(s["docs"] for s in stats.values()))

if __name__ == "__main__":
    main()
