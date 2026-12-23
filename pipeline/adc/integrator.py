"""ADC 5/6 — Intégration : chunks normalisés, scoring, déduplication, budget de
contexte, extraction de faits/règles et PERSISTANCE de la mémoire acquise.

La persistance (acquired.jsonl + facts.jsonl) est la clé de la boucle interne :
les connaissances rapatriées par une requête sont réindexées et resservies à la
requête suivante."""
import json
import os
import re
from datetime import date

from . import memory as mem

FACT_DEF = re.compile(
    r"([A-ZÀ-Ý][\wÀ-ÿ\- ]{3,42}) (?:est|sont|is|means) ([^.;\n]{10,140})")
FACT_NUM = re.compile(
    r"[^.;\n]{0,90}\d[\d\s.,]*\s?(?:%|Go|Mo|To|GW|MW|MWh|TWh|millions?|"
    r"milliards?|€|\$|ans|jours|°C)[^.;\n]{0,60}")

_TYPE_BONUS = {"fait": 4, "dataset": 3, "web": 2, "memoire": 1}


def _chunk(text, kind, source, url="", licence=""):
    text = " ".join(str(text).split())
    if len(text) < 40:
        return None
    return {"texte": text[:420], "type": kind, "source": source,
            "url": url, "licence": licence}


def build(a, mem_hits, docs, web_results, mined, budget_chars=2000):
    """Retourne (chunks retenus, taille en caractères)."""
    kws = a["mots_cles"]
    chunks = []

    for i, fa in enumerate(mem.search_facts(kws), 1):
        chunks.append({"texte": f"RÈGLE/FAIT: {fa['fait']} (acquis le {fa['date']})",
                       "type": "fait", "source": f"F{i}", "url": "",
                       "licence": "interne"})
    for doc_id, _s in mem_hits:
        c = _chunk(docs[doc_id]["text"], "memoire", docs[doc_id]["src"],
                   licence="interne")
        if c:
            chunks.append(c)
    for i, w in enumerate(web_results, 1):
        c = _chunk(w["extrait"], "web", f"W{i}", w["url"], "snippet public")
        if c:
            chunks.append(c)
    for i, ds in enumerate(mined.get("hf", []), 1):
        for s in ds.get("echantillon", []):
            c = _chunk(s, "dataset", f"D{i}: {ds['nom']}", ds["url"],
                       ds["licence"])
            if c:
                chunks.append(c)

    def score(c):
        t = c["texte"].lower()
        return (sum(3 for kw in kws if kw in t)
                + _TYPE_BONUS.get(c["type"], 0))

    chunks = [c for c in chunks if score(c) > 0] or chunks
    chunks.sort(key=score, reverse=True)

    seen, kept = set(), []
    for c in chunks:
        key = c["texte"].lower()[:120]
        if key in seen:
            continue
        seen.add(key)
        kept.append(c)

    total, packed = 0, []
    for c in kept:
        if total + len(c["texte"]) > budget_chars:
            continue
        packed.append(c)
        total += len(c["texte"])
    return packed, total


def render_block(chunks):
    """Bloc de connaissances textuel injecté au moteur."""
    if not chunks:
        return "(aucune connaissance externe disponible)"
    lines = []
    for c in chunks:
        src = c["source"] if c["type"] != "memoire" else f"mémo:{c['source']}"
        lic = f", licence {c['licence']}" if c["licence"] else ""
        lines.append(f"[{src}{lic}] {c['texte']}")
    return "\n".join(lines)


def extract_facts(chunks, kws, cap=6):
    facts = []
    for c in chunks:
        if c["type"] not in ("web", "dataset"):
            continue
        for m in FACT_DEF.findall(c["texte"]):
            f = f"{m[0].strip()} est {m[1].strip()}"
            if any(kw in f.lower() for kw in kws) and len(f) < 200:
                facts.append(f)
        for m in FACT_NUM.findall(c["texte"]):
            m = m.strip()
            if any(kw in m.lower() for kw in kws) and 15 < len(m) < 200:
                facts.append(m)
        if len(facts) >= cap * 2:
            break
    seen, out = set(), []
    for f in facts:
        k = f[:100]
        if k in seen:
            continue
        seen.add(k)
        out.append(f)
    return out[:cap]


def persist(chunks, facts, domaine):
    """Écrit la mémoire acquise : la prochaine requête en hérite."""
    mem.append_facts(facts, domaine)
    os.makedirs(mem.MEMD, exist_ok=True)
    with open(mem.ACQUIRED, "a", encoding="utf-8") as f:
        for c in chunks:
            if c["type"] in ("web", "dataset"):
                f.write(json.dumps(
                    {"text": c["texte"], "src": domaine, "kind": c["type"],
                     "source": c["source"], "url": c["url"],
                     "licence": c["licence"], "date": date.today().isoformat()},
                    ensure_ascii=False) + "\n")
