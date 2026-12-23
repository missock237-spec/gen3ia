"""ADC — Orchestrateur bout-en-bout.

gen3ia analyse la requête, réunit mémoire interne (corpus entraîné + acquis),
web temps réel et datasets licenciés, injecte le tout au moteur interne,
répond, puis persiste la mémoire acquise pour la requête suivante.
Trace JSON complète : data/logs/adc_<ts>.json

Usage :
  python3 -m pipeline.adc.pipeline_dynamic "requête utilisateur"
  options : --no-web  --no-datasets  --max-new=64  --selftest"""
import json
import os
import sys
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
LOGD = os.path.join(HERE, "..", "..", "data", "logs")

from . import datasetminer, engine, intent, integrator, memory, websearch


def run(query, use_web=True, use_datasets=True, max_new=64,
        budget_chars=2000, hf_token=None):
    t0 = time.time()
    trace = {"requete": query,
             "ts": datetime.now(timezone.utc).isoformat()}

    a = intent.analyze(query)
    trace["intention"] = a
    print(f"[intention] langue={a['langue']} domaine={a['domaine']} "
          f"intention={a['intentions']} mots-cles={a['mots_cles'][:5]}",
          flush=True)

    idx, docs = memory.build_index()
    mem_hits = idx.search(" ".join(a["mots_cles"]) or query, k=4)
    trace["memoire"] = {"docs_indexes": idx.n_docs,
                        "scores": [round(s, 2) for _, s in mem_hits]}
    print(f"[memoire] {idx.n_docs} docs indexes, {len(mem_hits)} extraits",
          flush=True)

    web_results = []
    if use_web:
        for q in a["requetes_expandues"][:2]:
            r = websearch.search(q, num=4)
            web_results += r
            trace.setdefault("web", []).append({"requete": q,
                                                "resultats": len(r)})
        print(f"[web] {len(web_results)} resultats temps reel", flush=True)

    mined = {"hf": [], "kaggle": []}
    if use_datasets:
        mined = datasetminer.mine(a["requetes_expandues"][0], token=hf_token)
        if len(mined["hf"]) < 2:
            q2 = intent.HF_QUERIES.get(a["domaine"],
                                       " ".join(a["mots_cles"][:3]))
            extra = datasetminer.mine(q2, hf_limit=4, kg_limit=0,
                                      token=hf_token)
            seen = {d["nom"] for d in mined["hf"]}
            mined["hf"] += [d for d in extra["hf"] if d["nom"] not in seen]
        trace["datasets"] = {
            "hf_injectables": [{"nom": d["nom"], "licence": d["licence"],
                                "echantillons": len(d.get("echantillon", []))}
                               for d in mined["hf"]],
            "kaggle_exclus_par_surete": [d["nom"] for d in mined["kaggle"]]}
        print(f"[datasets] HF injectables: {len(mined['hf'])} | candidats "
              f"Kaggle exclus (licence non verifiable): {len(mined['kaggle'])}",
              flush=True)

    chunks, total_chars = integrator.build(a, mem_hits, docs, web_results,
                                           mined, budget_chars)
    facts = integrator.extract_facts(chunks, a["mots_cles"])
    block = integrator.render_block(chunks)
    trace["integration"] = {"chunks": len(chunks),
                            "caracteres": total_chars,
                            "faits_extraits": facts}
    print(f"[integration] {len(chunks)} chunks ({total_chars} car), "
          f"{len(facts)} faits/regles extraits", flush=True)

    answer = engine.generate(block, query, max_new=max_new)
    integrator.persist(chunks, facts, a["domaine"])

    trace["reponse"] = answer
    trace["duree_s"] = round(time.time() - t0, 1)
    os.makedirs(LOGD, exist_ok=True)
    path = os.path.join(
        LOGD, f"adc_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(trace, f, ensure_ascii=False, indent=2)
    return {"reponse": answer, "trace": trace, "trace_path": path,
            "chunks": chunks, "facts": facts}


def selftest():
    a = intent.analyze("Quelles sont les dernieres avancees sur les batteries "
                       "sodium-ion ?")
    assert a["domaine"] in ("energie", "tech_ia"), a["domaine"]
    idx, docs = memory.build_index(max_docs=2000)
    assert idx.n_docs > 0
    assert callable(websearch.search) and callable(datasetminer.mine)
    block = integrator.render_block([{"texte": "x est un test suffisant pour "
                                               "la demo ok",
                                      "type": "web", "source": "W1",
                                      "url": "u", "licence": "mit"}])
    assert "[W1" in block
    print("SELFTEST OK")


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--selftest" in args:
        selftest()
        sys.exit(0)
    query = " ".join(a for a in args if not a.startswith("--"))
    if not query:
        print("usage: python3 -m pipeline.adc.pipeline_dynamic \"requête\" "
              "[--no-web] [--no-datasets] [--max-new=64] [--selftest]")
        sys.exit(1)
    res = run(query,
              use_web="--no-web" not in args,
              use_datasets="--no-datasets" not in args,
              max_new=int(dict(a.split("=", 1) for a in args
                               if a.startswith("--")).get("--max-new", 64)))
    print("\n=== RÉPONSE gen3 ===")
    print(res["reponse"])
    print(f"\ntrace: {res['trace_path']}")
