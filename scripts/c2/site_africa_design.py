#!/usr/bin/env python3
"""Sites Afrique / Kaggle / design d'interfaces — un site à la fois :
  Kaggle           : datasets détection d'objets + robotique + templates web
  Zindi            : datasets Afrique (pages publiques des compétitions)
  AI4D Africa      : agriculture, santé, langues (GitHub/Zindi AI4D)
  Rico (direct)    : captures d'écran d'apps + UI (Columbia)
  Behance          : designs publics UI/web (scraping léger des pages publiques)
  WebUI templates  : pages publiques de templates HTML/CSS
Comptes exacts + erreurs honnêtes (comptes Kaggle/Zindi requis -> fallback
pages publiques)."""
import json
import re
import threading

import requests

from common import log, jlog, count, save_manifest, out

ERREURS = []
L = threading.Lock()
UA = {"User-Agent": "Mozilla/5.0 (gen3ia collecte; contact via repo GitHub)"}


def get(url, timeout=40):
    r = requests.get(url, headers=UA, timeout=timeout)
    r.raise_for_status()
    return r.text


def echec(site, source, exc):
    msg = f"{source}: {type(exc).__name__}: {str(exc)[:140]}"
    with L:
        ERREURS.append(msg)
    log(f"[{site}] ÉCHEC {msg}")


# ---------------------------------------------------------- Kaggle
def kaggle():
    site = "kaggle"
    try:
        from kaggle.api.kaggle_api_extended import KaggleApi
        api = KaggleApi()
        api.authenticate()  # lit KAGGLE_API_TOKEN / ~/.kaggle si présent
        for requete, theme in [("object detection", "vision"),
                               ("robotics", "robotique"),
                               ("website template html", "web"),
                               ("html css website", "web")]:
            try:
                ds = api.dataset_list(search=requete, page_size=20)
                for d in ds:
                    jlog(out(site, f"kaggle_{theme}.jsonl"),
                         {"src": "kaggle", "type": f"dataset_{theme}",
                          "licence": str(getattr(d, "licenseName", "?"))[:80],
                          "ref": f"{d.ref}", "titre": d.title[:160],
                          "taille": str(getattr(d, "totalBytes", "?"))})
                log(f"[{site}] kaggle {theme}: {len(ds)} datasets listés")
            except Exception as e:
                echec(site, f"kaggle {requete}", e)
    except Exception as e:
        # pas de jeton Kaggle dans ce sandbox -> pages publiques
        echec(site, "kaggle API auth", e)
        try:
            t = get("https://www.kaggle.com/datasets?search=website+template")
            rec(site, "kaggle_web_public", "web_templates", "voir pages",
                {"extrait": " ".join(t.split())[:2000]})
            log(f"[{site}] kaggle pages publiques OK (fallback)")
        except Exception as e2:
            echec(site, "kaggle public", e2)


# ---------------------------------------------------------- Zindi
def zindi():
    site = "zindi"
    try:
        t = get("https://zindi.africa/competitions")
        titres = re.findall(r'"title":"([^"]{10,120})"', t)[:100]
        for ti in titres:
            jlog(out(site, "zindi_competitions.jsonl"),
                 {"src": "zindi", "type": "dataset_afrique",
                  "licence": "voir page Zindi", "titre": ti})
        log(f"[{site}] zindi compétitions: {len(titres)}")
    except Exception as e:
        echec(site, "zindi competitions", e)


# ---------------------------------------------------------- AI4D Africa
def ai4d():
    site = "ai4d"
    repos = ["https://api.github.com/repos/earthai-tech/ai4d-datasets",
             "https://api.github.com/search/repositories?q=AI4D+africa"]
    try:
        r = requests.get(repos[1], headers=UA, timeout=40,
                         params={"per_page": 30})
        for it in r.json().get("items", []):
            jlog(out(site, "ai4d_repos.jsonl"),
                 {"src": "github AI4D", "type": "afrique_agriculture_sante_langues",
                  "licence": str(it.get("license", {}).get("name", "?")),
                  "repo": it.get("full_name", "")[:120],
                  "desc": str(it.get("description", ""))[:300]})
        log(f"[{site}] ai4d repos: "
            f"{count(out(site,'ai4d_repos.jsonl'))}")
    except Exception as e:
        echec(site, "ai4d github search", e)


# ---------------------------------------------------------- Rico direct
def rico_direct():
    site = "rico_direct"
    urls = [("http://download.cs.columbia.edu/Assets/datasets/rico/"
             "unique_uis.tar.gz", "unique_uis"),
            ("https://storage.googleapis.com/crowdsourcing-proxy/rico/"
             "semantic_descriptions.json", "semantic_desc")]
    for url, nom in urls:
        try:
            r = requests.head(url, headers=UA, timeout=30,
                              allow_redirects=True)
            jlog(out(site, f"{nom}_head.jsonl"),
                 {"src": "Rico (Columbia)", "type": "ui_ecran_meta",
                  "licence": "Rico (research)",
                  "url": url, "statut": r.status_code,
                  "taille": r.headers.get("Content-Length", "?")})
        except Exception as e:
            echec(site, f"rico {nom}", e)
    log(f"[{site}] rico direct: {count(out(site,'unique_uis_head.jsonl'))}")


# ---------------------------------------------------------- Behance
def behance():
    site = "behance"
    for mot, nom in [("website+design", "web"), ("app+ui", "ui"),
                     ("dashboard+design", "ui")]:
        try:
            t = get(f"https://www.behance.net/search/projects?search={mot}")
            titres = re.findall(r'"name":"([^"]{8,120})"', t)[:80]
            for ti in titres:
                jlog(out(site, f"behance_{nom}.jsonl"),
                     {"src": "behance", "type": "design_public",
                      "licence": "© auteurs (entraînement interdit -> "
                                 "référence design uniquement)",
                      "titre": ti})
            log(f"[{site}] behance {mot}: {len(titres)}")
        except Exception as e:
            echec(site, f"behance {mot}", e)


SITES = [("kaggle", kaggle), ("zindi", zindi), ("ai4d", ai4d),
         ("rico_direct", rico_direct), ("behance", behance)]


if __name__ == "__main__":
    import concurrent.futures as cf
    for nom, fn in SITES:
        log(f"=== SITE {nom} : tous les agents y vont ===")
        with cf.ThreadPoolExecutor(max_workers=2) as ex:
            list(ex.map(lambda f: f(), [fn]))
        save_manifest(nom, {"site": nom, "erreurs": ERREURS[:40]})
