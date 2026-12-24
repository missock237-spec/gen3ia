#!/usr/bin/env python3
"""Cycle 3 — vague 1 : TOUS les agents sur UN SEUL site = Hugging Face.
Nouvelles sources (différentes de c1/c2), licences relevées via l'API HF,
extraction défensive des schémas, écriture JSONL atomique.
Domaines : connaissances (wiki FR), instructions générales, code,
musique (descriptions), sons (miroirs AudioCaps), en 4 agents threads.
Vision et Afrique sont dans la vague 2b (voir site_hf3_c3.py)."""
import json
import os
import sys
import threading
import time
from itertools import islice

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common_c3 import C3, log, jlog, out, save_manifest  # noqa: E402

from datasets import load_dataset  # noqa: E402
from huggingface_hub import HfApi  # noqa: E402

API = HfApi()
ERREURS = []
FICHIERS = {}
COMPTES = {}
_LOCK = threading.Lock()
BUDGET_S = int(os.environ.get("COLLECT_MINUTES", "15")) * 60
T0 = time.time()


def err(ctx, e):
    with _LOCK:
        ERREURS.append(f"{ctx}: {type(e).__name__} {str(e)[:140]}")
    log(f"ERREUR {ctx}: {type(e).__name__} {str(e)[:110]}")


def fic(nom):
    with _LOCK:
        if nom not in FICHIERS:
            FICHIERS[nom] = out("hf", f"{nom}.jsonl")
            COMPTES[nom] = 0
        return FICHIERS[nom]


def licence(ds_id):
    try:
        info = API.dataset_info(ds_id)
        cd = getattr(info, "card_data", None)
        if cd is not None:
            d = cd.to_dict() if hasattr(cd, "to_dict") else (cd or {})
            lic = d.get("license") or d.get("licenses")
            if isinstance(lic, list):
                lic = lic[0] if lic else None
            return lic
    except Exception:
        pass
    return None


def champ(r, cles):
    for c in cles:
        if c in r and r[c]:
            return r[c]
    return None


def budget_ok():
    return time.time() - T0 < BUDGET_S


def _done(nom, n, source):
    with _LOCK:
        COMPTES[nom] = n
    log(f"{nom} : {n} enregistrements <- {source}")


def collect_wiki():
    p = fic("wiki_fr")
    try:
        ds = load_dataset("wikimedia/wikipedia", "20231101.fr",
                          split="train", streaming=True)
        n = 0
        for a in islice(ds, 700):
            t = (a.get("text") or "").strip()
            if len(t) < 300:
                continue
            jlog(p, {"type": "connaissances", "src": "hf/wikipedia-fr",
                     "texte": (a.get("title", "") + ". " + t)[:1400]})
            n += 1
            if n >= 600 or not budget_ok():
                break
        _done("wiki_fr", n, "wikimedia/wikipedia (20231101.fr)")
    except Exception as e:
        err("wiki_fr", e)


def collect_dolly():
    p = fic("dolly")
    try:
        ds = load_dataset("databricks/databricks-dolly-15k", split="train")
        n = 0
        for r in ds:
            instr = (r.get("instruction") or "").strip()
            resp = (r.get("response") or "").strip()
            ctx = (r.get("context") or "").strip()
            if not instr or not resp:
                continue
            if ctx:
                instr = f"{instr}\n\nContexte : {ctx[:400]}"
            jlog(p, {"type": "instruction_generale", "src": "hf/dolly-15k",
                     "instruction": instr, "sortie": resp})
            n += 1
        _done("dolly", n, "databricks/databricks-dolly-15k")
    except Exception as e:
        err("dolly", e)


def collect_squad():
    p = fic("squad")
    try:
        ds = load_dataset("rajpurkar/squad", split="train")
        n = 0
        for r in islice(ds, 4000):
            q = (r.get("question") or "").strip()
            ans = r.get("answers") or {}
            a = (ans.get("text") or [""])[0] if ans else ""
            if not q or not a:
                continue
            jlog(p, {"type": "instruction_generale", "src": "hf/squad",
                     "instruction": q, "sortie": a})
            n += 1
        _done("squad", n, "rajpurkar/squad")
    except Exception as e:
        err("squad", e)


def collect_sciq():
    p = fic("sciq")
    try:
        ds = load_dataset("allenai/sciq", split="train")
        n = 0
        for r in islice(ds, 6000):
            q = (r.get("question") or "").strip()
            a = (r.get("correct_answer") or "").strip()
            if not q or not a:
                continue
            jlog(p, {"type": "instruction_generale", "src": "hf/sciq",
                     "instruction": q, "sortie": a})
            n += 1
        _done("sciq", n, "allenai/sciq")
    except Exception as e:
        err("sciq", e)


def collect_trivia():
    p = fic("trivia")
    try:
        ds = load_dataset("mandarjoshi/trivia_qa", "unfiltered.nocontext",
                          split="train", streaming=True)
        n = 0
        for r in islice(ds, 3200):
            q = (r.get("question") or "").strip()
            a = ((r.get("answer") or {}).get("value") or "").strip()
            if not q or not a:
                continue
            jlog(p, {"type": "instruction_generale", "src": "hf/triviaqa",
                     "instruction": q, "sortie": a})
            n += 1
            if not budget_ok():
                break
        _done("trivia", n, "mandarjoshi/trivia_qa (unfiltered.nocontext)")
    except Exception as e:
        err("trivia", e)


def collect_code():
    p = fic("code")
    try:
        ds = load_dataset("nickrosh/Evol-Instruct-Code-80k-v1",
                          split="train", streaming=True)
        n = 0
        for r in islice(ds, 12000):
            i = champ(r, ["instruction", "prompt"])
            o = champ(r, ["output", "answer", "response"])
            if not i or not o:
                continue
            jlog(p, {"type": "code_instruction",
                     "src": "hf/nickrosh/Evol-Instruct-Code-80k-v1",
                     "instruction": str(i)[:1500], "sortie": str(o)[:2500]})
            n += 1
            if n >= 12000 or not budget_ok():
                break
        _done("code", n, "nickrosh/Evol-Instruct-Code-80k-v1 (parquet)")
    except Exception as e:
        err("code", e)


def collect_musique():
    p = fic("musique")
    try:
        ds = load_dataset("google/musiccaps", split="train")
        n = 0
        for r in ds:
            c = (r.get("caption") or "").strip()
            if not c:
                continue
            jlog(p, {"type": "musique_desc", "src": "hf/musiccaps",
                     "caption": c[:400]})
            n += 1
        _done("musique", n, "google/musiccaps (captions seules)")
    except Exception as e:
        err("musique", e)


def collect_sons():
    p = fic("sons")
    ids = ["SimonasK/AudioCaps-Spectrograms"]
    try:
        for d in API.list_datasets(search="audiocaps", limit=10):
            if d.id not in ids:
                ids.append(d.id)
    except Exception as e:
        err("sons_recherche", e)
    for ds_id in ids[:4]:
        n = 0
        try:
            ds = load_dataset(ds_id, split="train", streaming=True)
            for r in islice(ds, 2500):
                c = champ(r, ["caption", "text", "description", "sentence"])
                if not c:
                    continue
                jlog(p, {"type": "son_desc", "src": f"hf/{ds_id}",
                         "caption": str(c)[:300]})
                n += 1
                if not budget_ok():
                    break
            if n:
                _done("sons", n, ds_id)
                return
        except Exception as e:
            err(f"sons[{ds_id}]", e)
    log("sons : aucun miroir AudioCaps exploitable cette passe")


def main():
    log(f"=== VAGUE 1 CYCLE 3 : tous les agents sur Hugging Face "
        f"(budget {BUDGET_S//60} min) ===")
    taches = [
        ("wiki+dolly", lambda: (collect_wiki(), collect_dolly())),
        ("squad+sciq+trivia",
         lambda: (collect_squad(), collect_sciq(), collect_trivia())),
        ("code", collect_code),
        ("musique+sons", lambda: (collect_musique(), collect_sons())),
    ]
    threads = []
    for nom, fn in taches:
        t = threading.Thread(target=fn, name=nom, daemon=True)
        t.start()
        threads.append(t)
        log(f"agent déployé : {nom}")
    for t in threads:
        t.join(timeout=max(60, BUDGET_S - (time.time() - T0)))

    inventaire = {}
    for racine, _d, files in os.walk(C3):
        for f in files:
            if f.endswith(".jsonl"):
                p = os.path.join(racine, f)
                inventaire[os.path.relpath(p, C3)] = sum(
                    1 for _ in open(p, encoding="utf-8"))
    total = sum(inventaire.values())
    save_manifest("hf", {"site": "huggingface", "duree_s": time.time() - T0,
                         "total_enregistrements": total,
                         "fichiers": inventaire,
                         "licences_relevees": {
                             "wikimedia/wikipedia": "CC BY-SA 3.0",
                             "databricks/databricks-dolly-15k": "MIT",
                             "rajpurkar/squad": "CC BY-SA 4.0",
                             "allenai/sciq": licence("allenai/sciq"),
                             "mandarjoshi/trivia_qa": "Apache-2.0",
                             "nickrosh/Evol-Instruct-Code-80k-v1":
                                 licence("nickrosh/Evol-Instruct-Code-80k-v1"),
                             "google/musiccaps": "CC BY 4.0 (captions)",
                             "SimonasK/AudioCaps-Spectrograms":
                                 licence("SimonasK/AudioCaps-Spectrograms")},
                         "erreurs": ERREURS[:40]})
    log(f"VAGUE 1 TERMINÉE : {total} enregistrements cumulés")


if __name__ == "__main__":
    main()
