#!/usr/bin/env python3
"""Tests du mécanisme d'acquisition de gen3 — exécution directe :

    python3 tests/test_acquisition.py

Scénarios couverts (contraintes de la commande) :
  T1  requête résolue par les connaissances locales → ZÉRO appel externe
  T2  lacune → outil de compétence déterministe (calcul exact, hors-ligne)
  T2b lacune → recherche externe non-IA déclenchée (Wikipedia simulée)
  T3  repli hors-ligne propre + échec de source → aveu d'incertitude
  T4  cache : 1er passage → stockage ; 2e passage → servi du cache, zéro net
  T5  aucune API de modèle d'IA importée ni appelable (scan AST + runtime +
      garde d'URL)
  T6  indexation incrémentale locale (MD/JSON/CSV/PDF/SQLite), mtime skip

Aucun réseau réel n'est requis : les sources externes sont simulées par
monkeypatching (les vraies sont testables via la démo orchestrator)."""
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import time

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, RACINE)

from pipeline.acquisition import (engine, external_fetch, gap_detector,
                                  local_docs, noai_guard, skills, store)
from pipeline.adc import intent

TMP = tempfile.mkdtemp(prefix="gen3ia_tests_")


def cfg_test():
    base = json.load(open(os.path.join(RACINE,
                                       "pipeline/acquisition/config.json"),
                          encoding="utf-8"))
    base["reseau"]["sources_autorisees"] = ["wikipedia"]
    base["reseau"]["ddg_active"] = False
    base["reseau"]["flux_rss"] = []
    base["reseau"]["hosts_rest_autorises"] = []
    base["cache"]["db"] = os.path.join(TMP, "store.db")
    base["cache"]["active"] = True
    base["docs_locaux"]["db"] = os.path.join(TMP, "docs.db")
    base["docs_locaux"]["chemins"] = [TMP]
    return base


RESULTATS = []


def check(nom, cond, info=""):
    RESULTATS.append((nom, bool(cond)))
    print(f"{'PASS' if cond else 'FAIL'} — {nom}"
          + (f"  [{info}]" if info and not cond else ""))


def chunks_locaux_couvrants(requete):
    a = intent.analyze(requete)
    kws = a["mots_cles"]
    texte = ("Guide technique : " + " ".join(kws)
             + ". Cette fiche documente en détail le fonctionnement, les "
               "avantages et les limites du sujet demandé, avec des chiffres "
               "et des recommandations concrètes issues du corpus local.")
    return a, [{"texte": texte, "canal": "memoire", "priorite": 1,
                "source": "M1", "url": "", "licence": "interne", "date": "",
                "type": "memoire"}]


def t1_local_suffit():
    req = "Comment fonctionne une batterie sodium pour le stockage ?"
    a, chunks = chunks_locaux_couvrants(req)
    res = engine.enrichir(req, a, chunks, cfg=cfg_test(), online=True)
    c = res["compteur"]
    check("T1 couverture locale suffisante", not res["lacune"]["lacune"],
          str(res["lacune"]))
    check("T1 zéro appel réseau", c["net"] == 0, str(c))
    check("T1 zéro écriture cache", c["stores"] == 0, str(c))
    check("T1 zéro action externe",
          not any(p.startswith("ext:") for p in
                  [x["action"] for x in res["actions"] if isinstance(x, dict)]))


def t2_outil_calcul_hors_ligne():
    req = "Combien font 23 x 47 ?"
    a = intent.analyze(req)
    res = engine.enrichir(req, a, [], cfg=cfg_test(), online=False)
    c = res["compteur"]
    outil = [ch for ch in res["chunks"] if ch["canal"] == "outil"]
    check("T2 outil déclenché par lacune + intention calcul",
          c["skills"] >= 1 and len(outil) == 1, str(c))
    check("T2 résultat exact 1081", "1081" in outil[0]["texte"]
          if outil else False, str(outil))
    check("T2 zéro réseau (outils 100 % locaux)", c["net"] == 0, str(c))
    check("T2 synthèse cite l'outil", "[Outil:calcul]" in res["synthese"],
          res["synthese"][:120])


def t2b_lacune_externe():
    req = "Qui est Abdou Diouf et quel rôle a-t-il joué au Sénégal ?"
    a = intent.analyze(req)
    passage = {"titre": "Abdou Diouf", "url": "https://fr.wikipedia.org/wiki/Abdou_Diouf",
               "texte": "Abdou Diouf est un homme d'État sénégalais, second "
                        "président du Sénégal de 1981 à 2000, puis secrétaire "
                        "général de la francophonie ; Diouf a joué un rôle "
                        "majeur dans la transition démocratique du Sénégal.",
               "type": "wikipedia", "date": ""}

    def fake_wikipedia(query, compteur=None, timeout=8, langues=("fr", "en")):
        if compteur is not None:
            compteur["net"] += 1
        return [dict(passage)]

    orig = external_fetch.fetch_wikipedia
    external_fetch.fetch_wikipedia = fake_wikipedia
    try:
        res = engine.enrichir(req, a, [], cfg=cfg_test(), online=True)
    finally:
        external_fetch.fetch_wikipedia = orig
    c = res["compteur"]
    ext = [x for x in res["actions"] if isinstance(x, dict)
           and x.get("action") == "externes"]
    check("T2b lacune détectée", res["lacune"]["lacune"], str(res["lacune"]))
    check("T2b recherche externe déclenchée", len(ext) == 1, str(res["actions"]))
    check("T2b appel réseau comptabilisé", c["net"] >= 1, str(c))
    check("T2b passage externe injecté",
          any(ch["canal"] == "web_ext" for ch in res["chunks"]),
          str([ch["canal"] for ch in res["chunks"]]))
    check("T2b source citée avec URL",
          "wikipedia.org" in res["synthese"], res["synthese"][:150])
    return req, a


def t3_hors_ligne_et_echec():
    # --- 3a : hors-ligne propre ---
    req = "Histoire du royaume du Tekrour au fleuve Sénégal"
    a = intent.analyze(req)
    res = engine.enrichir(req, a, [], cfg=cfg_test(), online=False)
    check("T3 hors-ligne : aucune action externe planifiée",
          not any(isinstance(x, dict) and x.get("action") == "externes"
                  for x in res["actions"]), str(res["actions"]))
    check("T3 hors-ligne annoncé honnêtement",
          "hors-ligne" in res["synthese"], res["synthese"][:120])
    # --- 3b : échec de la source externe ---
    def fake_ko(query, compteur=None, timeout=8, langues=("fr", "en")):
        raise OSError("réseau coupé")
    orig = external_fetch.fetch_wikipedia
    external_fetch.fetch_wikipedia = fake_ko
    try:
        res2 = engine.enrichir(req, a, [], cfg=cfg_test(), online=True)
    finally:
        external_fetch.fetch_wikipedia = orig
    check("T3 échec source → erreurs tracées", len(res2["erreurs"]) >= 1,
          str(res2["erreurs"]))
    check("T3 échec source → aveu d'incertitude (rien inventé)",
          "Incertitude" in res2["synthese"]
          and "n'a pas trouvé de source fiable" in res2["synthese"],
          res2["synthese"][:180])


def t4_cache():
    cfg = cfg_test()
    req = "Quelle est la capitale de la Bolivie ?"
    a = intent.analyze(req)
    passage = {"titre": "La Paz", "url": "https://fr.wikipedia.org/wiki/La_Paz",
               "texte": "La Paz est le siège du gouvernement de la Bolivie ; "
                        "la capitale constitutionnelle de la Bolivie est "
                        "Sucre, mais La Paz concentre les pouvoirs politiques.",
               "type": "wikipedia", "date": ""}

    def fake(query, compteur=None, timeout=8, langues=("fr", "en")):
        if compteur is not None:
            compteur["net"] += 1
        return [dict(passage)]

    orig = external_fetch.fetch_wikipedia
    external_fetch.fetch_wikipedia = fake
    try:
        r1 = engine.enrichir(req, a, [], cfg=cfg, online=True)
        r2 = engine.enrichir(req, a, [], cfg=cfg, online=True)
    finally:
        external_fetch.fetch_wikipedia = orig
    c1, c2 = r1["compteur"], r2["compteur"]
    check("T4 1er passage : stocké en cache", c1["stores"] >= 1, str(c1))
    check("T4 2e passage : servi du cache", c2["cache_hits"] >= 1, str(c2))
    check("T4 2e passage : ZÉRO appel réseau", c2["net"] == 0, str(c2))
    check("T4 chunk canal 'cache' présent",
          any(ch["canal"] == "cache" for ch in r2["chunks"]),
          str([ch["canal"] for ch in r2["chunks"]]))
    stats = store.statistiques(cfg)
    check("T4 cache persistant (SQLite)", stats["entrees"] >= 1, str(stats))


def t5_no_api_ia():
    v1 = noai_guard.scan_imports(
        [os.path.join(RACINE, "pipeline", "acquisition"),
         os.path.join(RACINE, "pipeline", "adc"),
         os.path.join(RACINE, "pipeline", "unifie")])
    check("T5 aucun import d'API IA dans le code", v1 == [], str(v1[:3]))
    check("T5 runtime : aucun module IA chargé", noai_guard.runtime_check() == [])
    try:
        noai_guard.assert_url_ok("https://api.openai.com/v1/chat")
        interdit = False
    except ValueError:
        interdit = True
    check("T5 URL d'API IA bloquée à la volée", interdit)
    try:
        noai_guard.assert_url_ok("https://fr.wikipedia.org/w/api.php")
        ok = True
    except ValueError:
        ok = False
    check("T5 source documentaire non-IA autorisée (Wikipedia)", ok)
    src = open(os.path.join(RACINE, "pipeline", "acquisition",
                            "external_fetch.py"), encoding="utf-8").read()
    check("T5 external_fetch n'importe aucun SDK IA",
          all(m not in src for m in ("import openai", "import anthropic",
                                     "import cohere", "import mistral")))


def t6_docs_incrementeaux():
    cfg = cfg_test()
    docs_dir = TMP
    with open(os.path.join(docs_dir, "fiche.md"), "w", encoding="utf-8") as f:
        f.write("# Fiche test\n\nLe token unique kivuvu désigne un procédé "
                "de filtration de l'eau par gravité utilisée au Sahel.\n\n"
                "Second paragraphe avec assez de contenu pour former un "
                "chunk de recherche locale valide et indépendant.")
    with open(os.path.join(docs_dir, "donnees.json"), "w", encoding="utf-8") as f:
        json.dump({"notes": ["Le token kivuzo concerne la fabrication "
                             "locale de filtres en céramique argileuse."]}, f)
    with open(os.path.join(docs_dir, "table.csv"), "w", encoding="utf-8") as f:
        f.write("ville,population\nBignona,45000\nKolda,60000\n")
    con = sqlite3.connect(os.path.join(docs_dir, "base.db"))
    con.execute("CREATE TABLE notes (contenu TEXT)")
    con.execute("INSERT INTO notes VALUES ('Le token kivuk note la vente "
                "de filtres dans les marchés de Bignona.')")
    con.commit()
    con.close()
    # PDF minimal (gracieux : si non parseable → 0 chunk, pas de crash)
    with open(os.path.join(docs_dir, "vide.pdf"), "wb") as f:
        f.write(b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
                b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
                b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>"
                b"endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n")

    exclus = (os.path.join(TMP, "store.db"),)
    s1 = local_docs.indexer(cfg["docs_locaux"], exclure=exclus)
    check("T6 indexation initiale (5 docs)", s1["indexes"] == 5, str(s1))
    hits = local_docs.chercher("kivuvu filtration eau", cfg["docs_locaux"])
    check("T6 recherche BM25 locale trouve le MD",
          len(hits) >= 1 and "kivuvu" in hits[0]["texte"], str(hits[:1]))
    hits_db = local_docs.chercher("marchés Bignona filtres", cfg["docs_locaux"])
    check("T6 base SQLite indexée et cherchable",
          len(hits_db) >= 1 and any("kivuk" in h["texte"] for h in hits_db),
          str(hits_db[:1]))
    time.sleep(1.1)
    p = os.path.join(docs_dir, "fiche.md")
    with open(p, "a", encoding="utf-8") as f:
        f.write("\n\nMise à jour : token kivuy pour la version améliorée.")
    os.utime(p, (os.path.getmtime(p) + 2, os.path.getmtime(p) + 2))
    s2 = local_docs.indexer(cfg["docs_locaux"], exclure=exclus)
    check("T6 incrémental : 1 seul doc réindexé", s2["indexes"] == 1, str(s2))
    check("T6 incrémental : 4 docs inchangés (mtime skip)",
          s2["inchanges"] == 4, str(s2))


def t7_conversions_dates():
    r1 = skills.executer("Convertis 42 km en miles")
    check("T7 conversion d'unités exacte", r1 and abs(
        float(r1[0]["resultat"]) - 26.0989) < 0.01, str(r1))
    r2 = skills.executer("Convertis 100 °f en °c")
    check("T7 conversion température", r2 and abs(
        float(r2[0]["resultat"]) - 37.7778) < 0.01, str(r2))
    try:
        skills.calcul("__import__('os').system('x')")
        ok = False
    except (ValueError, SyntaxError):
        ok = True
    check("T7 calcul sûr : injection bloquée", ok)


def main():
    t1_local_suffit()
    t2_outil_calcul_hors_ligne()
    t2b_lacune_externe()
    t3_hors_ligne_et_echec()
    t4_cache()
    t5_no_api_ia()
    t6_docs_incrementeaux()
    t7_conversions_dates()
    echecs = [n for n, ok in RESULTATS if not ok]
    print(f"\n{'=' * 60}\n{len(RESULTATS) - len(echecs)}/{len(RESULTATS)} "
          f"tests PASS — répertoire temporaire : {TMP}")
    if echecs:
        print("ÉCHECS : " + ", ".join(echecs))
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
