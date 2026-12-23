#!/usr/bin/env python3
"""Utilitaires communs de la campagne de collecte c2 (multimodal).
Journal horodaté unique + écriture JSONL atomique + chargement robuste HF."""
import json
import os
import threading
import time
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..", "..")
C2 = os.path.join(REPO, "data", "c2")
LOGD = os.path.join(REPO, "data", "logs")
LOG = os.path.join(C2, "campaign_log.md")
_T0 = time.time()
_LOCK = threading.Lock()
DEBUT = datetime.now()


def elapsed() -> str:
    s = int(time.time() - _T0)
    return f"{s//3600}h{s%3600//60:02d}m{s%60:02d}s"


def log(msg):
    with _LOCK:
        os.makedirs(C2, exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"- `{elapsed()}` {msg}\n")
    print(f"[{elapsed()}] {msg}", flush=True)


def jlog(path, rec):
    """Append JSONL thread-safe."""
    with _LOCK:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def count(path):
    try:
        return sum(1 for _ in open(path, encoding="utf-8"))
    except FileNotFoundError:
        return 0


def save_manifest(site, d):
    os.makedirs(C2, exist_ok=True)
    with open(os.path.join(C2, f"manifest_{site}.json"), "w",
              encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=2)


def out(site, name):
    return os.path.join(C2, site, name)
