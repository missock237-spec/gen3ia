"""GEN3-UNI — Orchestrateur unique (étage 5) : LE point d'entrée de gen3.

Une seule commande interroge l'architecture fusionnée (produit + plateforme +
entraînement + ADC) :

  python3 -m pipeline.unifie.orchestrator "requête"            # en ligne
      [--offline] [--no-web] [--no-datasets] [--max-new=56] [--config=...]
  python3 -m pipeline.unifie.orchestrator --eval               # suite d'évals"""
import json
import os
import sys
import time
from datetime import datetime, timezone

from pipeline.adc import engine, intent, integrator
from pipeline.unifie import bus as bus_mod
from pipeline.unifie import quality

HERE = os.path.dirname(os.path.abspath(__file__))
LOGD = os.path.join(HERE, "..", "..", "data", "logs")


def repondre(query, online=True, web=True, datasets=True, max_new=None,
             cfg=None):
    t0 = time.time()
    cfg = cfg or bus_mod.load_config()

    # étage 0 : intention (ModalityResolver produit en amont côté machine user)
    a = intent.analyze(query)
    a["requete"] = query

    # étage 2 : KnowledgeBus (canaux unifiés)
    b = bus_mod.KnowledgeBus(cfg)
    chunks, stats = b.collecter(a, online=online, web=web, datasets=datasets)

    # étage 4a : garde-fou licences (défense finale)
    ok_lic, src_bad = quality.licences_ok(chunks)
    if not ok_lic:
        chunks = [c for c in chunks if c["source"] != src_bad]
        stats["licence_exclue_defense"] = src_bad

    # étage 1 : raisonneur (SmolLM2 + LoRA, connaissance injectée)
    block = bus_mod.render_block(chunks)
    brute = engine.generate(block, query,
                            max_new=max_new or cfg["budgets"]["max_new"],
                            ctx_cap=cfg["budgets"]["ctx_cap"])

    # étage 4b : contrôle qualité — repli honnête si non fiable
    qual = quality.verifier(brute, a, chunks, cfg)
    reponse = brute if qual["verdict"] == "ok" else quality.repli(a, chunks, cfg)

    # boucle mémoire conservée à l'identique (héritage ADC)
    faits = integrator.extract_facts(chunks, a["mots_cles"])
    integrator.persist(chunks, faits, a["domaine"])

    duree = round(time.time() - t0, 1)
    trace = {"architecture": "GEN3-UNI", "requete": query,
             "ts": datetime.now(timezone.utc).isoformat(),
             "mode": {"online": online, "web": web, "datasets": datasets},
             "intention": a, "canaux": stats, "qualite": qual,
             "duree_s": duree, "reponse": reponse}
    os.makedirs(LOGD, exist_ok=True)
    path = os.path.join(
        LOGD, f"uni_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(trace, f, ensure_ascii=False, indent=2)

    return {"reponse": reponse, "brute": brute, "qualite": qual,
            "trace_path": path, "stats": stats, "chunks": chunks,
            "duree_s": duree}


def main():
    args = sys.argv[1:]
    if "--eval" in args:
        from pipeline.unifie import eval_unifie
        eval_unifie.run()
        return
    opts = dict(a.split("=", 1) for a in args if a.startswith("--")
                and "=" in a)
    query = " ".join(a for a in args if not a.startswith("--"))
    if not query:
        print("usage: python3 -m pipeline.unifie.orchestrator \"requête\" "
              "[--offline] [--no-web] [--no-datasets] [--max-new=56] "
              "[--config=...] | --eval")
        sys.exit(1)
    res = repondre(query,
                   online="--offline" not in args,
                   web="--no-web" not in args,
                   datasets="--no-datasets" not in args,
                   max_new=int(opts.get("--max-new",
                                        56)) if "--max-new" in opts else None,
                   cfg=bus_mod.load_config(opts.get("--config")))
    a = res["stats"]
    print(f"[GEN3-UNI] canaux: {a['par_canal']} | docs indexés: "
          f"{a['docs_indexes']} | conflits: {len(a['conflits'])} | "
          f"qualité: {res['qualite']['verdict']} "
          f"({res['qualite']['checks']}) | {res['duree_s']} s")
    print("\n=== RÉPONSE gen3 (architecture unifiée) ===")
    print(res["reponse"])
    print(f"\ntrace: {res['trace_path']}")


if __name__ == "__main__":
    main()
