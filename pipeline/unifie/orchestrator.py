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
from pipeline.unifie import quality, react


HERE = os.path.dirname(os.path.abspath(__file__))
LOGD = os.path.join(HERE, "..", "..", "data", "logs")


def repondre(query, online=True, web=True, datasets=True, max_new=None,
             cfg=None, acquisition=True, session=None, chunks_session=None):
    """Répond à une requête par l'architecture unifiée.
    Étage ReAct (cycle 7) : si la planification DÉTERMINISTE détecte ≥ 2
    étapes, la demande est exécutée par la boucle outillée (react.py) —
    sinon le chemin court historique est emprunté à l'identique (latence
    préservée). session/chunks_session (optionnels) injectent le résumé
    progressif d'une SessionReact au contexte du bus ; l'API historique est
    inchangée (les sondes S1-S7 passent par le même appel)."""
    t0 = time.time()
    cfg = cfg or bus_mod.load_config()

    # étage 0 : intention (ModalityResolver produit en amont côté machine user)
    a = intent.analyze(query)
    a["requete"] = query

    # étage 0b : boucle ReAct DÉTERMINISTE — déclenchée SEULEMENT si la
    # planification par règles détecte ≥ seuil étapes (défaut 2) ; le LLM
    # local 135M n'est jamais planificateur (routeur/compositeur du chemin
    # court uniquement).
    if acquisition and cfg.get("react", {}).get("active", True):
        ctx_session = None
        if session is not None:
            try:
                ctx_session = session.resume_progressif()
            except Exception:
                ctx_session = None
        plan = react.planifier(query, contexte=ctx_session)
        if len(plan) >= int(cfg.get("react", {}).get("seuil_etapes", 2)):
            res_react = react.executer_plan(plan, {
                "cfg": cfg, "online": online,
                "valeurs": (ctx_session or {}).get("valeurs_liste") or []})
            reponse = react.synthese(res_react)
            duree = round(time.time() - t0, 1)
            return react.resultat_orchestrateur(query, res_react, reponse,
                                                duree, cfg, online=online)

    # étage 2 : KnowledgeBus (canaux unifiés) — + résumé de session éventuel
    b = bus_mod.KnowledgeBus(cfg)
    chunks, stats = b.collecter(a, online=online, web=web, datasets=datasets)
    if chunks_session:
        chunks = list(chunks_session) + chunks
        stats["session"] = len(chunks_session)

    # étage 2b : acquisition à la requête (lacune → outils / docs locaux /
    # sources externes NON-IA + cache contrôlé). 100 % local en décision.
    acq = None
    if acquisition and cfg.get("acquisition", {}).get("active", True):
        try:
            from pipeline.acquisition import engine as acquisition_engine
            acq = acquisition_engine.enrichir(query, a, chunks, online=online)
            chunks = chunks + acq["chunks"]
        except Exception as e:
            acq = {"erreur": repr(e)[:200]}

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
             "intention": a, "canaux": stats, "acquisition": acq,
             "qualite": qual, "duree_s": duree, "reponse": reponse}
    os.makedirs(LOGD, exist_ok=True)
    path = os.path.join(
        LOGD, f"uni_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(trace, f, ensure_ascii=False, indent=2)

    return {"reponse": reponse, "brute": brute, "qualite": qual,
            "trace_path": path, "stats": stats, "chunks": chunks,
            "acquisition": acq, "duree_s": duree}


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
                   cfg=bus_mod.load_config(opts.get("--config")),
                   acquisition="--no-acquisition" not in args)
    a = res["stats"]
    acq = res.get("acquisition") or {}
    acq_txt = ""
    if isinstance(acq, dict) and "compteur" in acq:
        c = acq["compteur"]
        acq_txt = (f" | acquisition: lacune={acq['lacune']['lacune']} "
                   f"actions={len(acq['actions'])} net={c['net']} "
                   f"cache={c['cache_hits']} outils={c['skills']}")
    print(f"[GEN3-UNI] canaux: {a['par_canal']} | docs indexés: "
          f"{a['docs_indexes']} | conflits: {len(a['conflits'])} | "
          f"qualité: {res['qualite']['verdict']} "
          f"({res['qualite']['checks']}){acq_txt} | {res['duree_s']} s")
    print("\n=== RÉPONSE gen3 (architecture unifiée) ===")
    print(res["reponse"])
    print(f"\ntrace: {res['trace_path']}")


if __name__ == "__main__":
    main()
