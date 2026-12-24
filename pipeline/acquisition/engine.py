"""Moteur d'acquisition à la requête — orchestre les 8 modules.

enrichir(query, intention, chunks_locaux, cfg=None, online=True) :
  1. détecte la lacune (gap_detector) ;
  2. planifie les actions (router) ;
  3. exécute : compétences déterministes → cache local → docs locaux indexés
     → sources externes non-IA (Wikipedia/DDG/RSS/REST) ;
  4. synthétise (phrases clés + citations ou aveu d'incertitude) ;
  5. écrit dans le cache contrôlé (dédup + TTL + score) ;
  6. retourne des chunks compatibles KnowledgeBus + un compte rendu complet.

Compatible hors-ligne propre : si online=False ou le réseau est désactivé,
les étapes externes sont sautées et la synthèse l'annonce honnêtement."""
import json
import os
import re

from pipeline.acquisition import (external_fetch, gap_detector, local_docs,
                                  router, skills, store, synthesize)

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
_WORD = re.compile(r"[a-zà-ÿ0-9]{3,}")


def charger_cfg(path=None):
    path = path or os.path.join(HERE, "config.json")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def enrichir(query, a, chunks_locaux, cfg=None, online=True):
    cfg = cfg or charger_cfg()
    a = dict(a)
    a.setdefault("requete", query)  # tout appelant n'initialise pas l'intention
    compteur = {"net": 0, "cache_hits": 0, "stores": 0, "skills": 0,
                "docs_indexes": 0, "docs_hits": 0}
    actions, erreurs, passages_ok = [], [], []
    chunks_out = []
    res_outils = []

    # 1) lacune
    gap = gap_detector.analyser(a, chunks_locaux, cfg)

    # 2) plan
    plan = router.planifier(a, gap, cfg, online=online)

    # 3) exécution dans l'ordre du plan
    kws = a.get("mots_cles", [])
    veut_chiffres = bool(re.search(r"\d", query))

    if "competences" in plan:
        res_outils = skills.executer(
            query, tuple(cfg.get("competences", {})
                         .get("modules_supplementaires", [])))
        compteur["skills"] = len(res_outils)
        for r in res_outils:
            det = f" ({r['details']})" if r.get("details") else ""
            chunks_out.append({
                "texte": f"RÉSULTAT D'OUTIL ({r['id']}): "
                         f"{r['resultat']}{det}",
                "canal": "outil", "priorite": 6,
                "source": f"O:{r['id']}", "url": "",
                "licence": "interne", "date": "", "type": "outil",
                "couverture": 1.0})

    if "docs_locaux" in plan:
        try:
            exclure = (os.path.join(REPO, cfg.get("cache", {}).get("db",
                                                                 "x")),)
            stats = local_docs.indexer(cfg["docs_locaux"], compteur,
                                       exclure=exclure)
            hits = local_docs.chercher(query, cfg["docs_locaux"], k=4)
        except Exception as e:
            hits, stats = [], {"erreur": type(e).__name__}
        compteur["docs_hits"] = len(hits)
        for h in hits:
            chunks_out.append({
                "texte": h["texte"][:420], "canal": "doc_local",
                "priorite": 2, "source": f"L: {os.path.basename(h['chemin'])}",
                "url": "", "licence": "interne",
                "date": "", "type": "doc_local",
                "couverture": round(
                    sum(1 for kw in kws if kw in h["texte"].lower())
                    / max(len(kws), 1), 2)})
            passages_ok.append({"texte": h["texte"], "titre":
                                os.path.basename(h["chemin"]),
                                "url": "", "source": h["chemin"],
                                "type": "doc_local",
                                "licence": "interne", "date": ""})
        actions.append({"action": "docs_locaux", "stats": stats,
                        "hits": len(hits)})

    besoin_ext = any(p.startswith("ext:") for p in plan)
    if besoin_ext:
        # 3a. cache d'abord (aucun réseau si ça suffit)
        tries = [p[4:] for p in plan if p.startswith("ext:")]
        cached = store.chercher(a, cfg, k=4)
        if cached:
            compteur["cache_hits"] = len(cached)
            for p in cached:
                chunks_out.append({
                    "texte": p["texte"][:420], "canal": "cache",
                    "priorite": 2, "source": f"C: {p['titre']}"[:60],
                    "url": p["url"], "licence": p.get("licence", "interne"),
                    "date": p["date"], "type": "cache",
                    "couverture": p.get("couverture_cache", 0.0)})
                passages_ok.append(p)
            actions.append({"action": "cache", "hits": len(cached)})

        # 3b. sources externes SEULEMENT si le cache n'a rien donné
        if not cached:
            avant = compteur["net"]
            passages, errs = external_fetch.rechercher(
                query, cfg["reseau"], compteur=compteur, filtres=tries)
            compteur["net_last"] = compteur["net"] - avant
            erreurs += errs
            actions.append({"action": "externes", "sources": tries,
                            "passages": len(passages), "erreurs": errs})
            passages_ok += passages
            chunks_out += synthesize.composer_chunks(passages, kws, cfg)
            # 3c. écriture filtrée dans le cache contrôlé
            try:
                store.enregistrer(passages, query, a, cfg, compteur)
            except Exception:
                pass

    phrases = synthesize.extraire_phrases(
        [dict(p, canal=("cache" if p.get("type") == "cache" else p.get("type")))
         for p in passages_ok], kws, veut_chiffres)
    synthese = synthesize.composer(
        res_outils, phrases, erreurs,
        online=online and cfg["reseau"]["active"], requete=query)

    return {"chunks": chunks_out, "lacune": gap, "actions": actions,
            "compteur": compteur, "erreurs": erreurs, "synthese": synthese,
            "outils": res_outils}
