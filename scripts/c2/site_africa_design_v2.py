#!/usr/bin/env python3
"""Sites Afrique/Kaggle/design — vague 2, robuste aux SystemExit (le paquet
kaggle fait un sys.exit sans jeton). Kaggle : pages publiques uniquement."""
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


def kaggle():
    site = "kaggle"
    # jeton présent ? (sinon pages publiques — pas d'API)
    tok = None
    import os
    if os.environ.get("KAGGLE_API_TOKEN"):
        tok = os.environ["KAGGLE_API_TOKEN"]
    for requete, theme in [("object detection", "vision"),
                           ("robotics", "robotique"),
                           ("website template html", "web")]:
        try:
            h = dict(UA)
            if tok:
                h["Authorization"] = f"Bearer {tok}"
            t = get("https://www.kaggle.com/api/i/search.SearchWebService/"
                    "WebSearch?query=" + requests.utils.quote(requete),
                    timeout=30) if False else \
                get(f"https://www.kaggle.com/datasets?search="
                    f"{requests.utils.quote(requete)}")
            titres = re.findall(r'"datasetUrl":"[^"]*?/datasets/'
                                r'([^"]{3,90})"', t)[:30] or \
                re.findall(r'href="/datasets/([a-z0-9-]+/[a-z0-9-]{3,80})"',
                           t)[:30]
            for ref in set(titres):
                jlog(out(site, f"kaggle_{theme}.jsonl"),
                     {"src": "kaggle (page publique)", "type":
                      f"dataset_{theme}", "licence": "voir page kaggle",
                      "ref": ref, "recherche": requete})
            log(f"[{site}] kaggle {theme}: {len(set(titres))} datasets listés")
        except Exception as e:
            echec(site, f"kaggle {requete}", e)


def zindi():
    site = "zindi"
    try:
        t = get("https://zindi.africa/competitions")
        titres = re.findall(r'"title":"([^"]{10,120})"', t)[:100] or \
            re.findall(r'<h5[^>]*>([^<]{10,120})</h5>', t)[:100]
        for ti in titres:
            jlog(out(site, "zindi_competitions.jsonl"),
                 {"src": "zindi", "type": "dataset_afrique",
                  "licence": "voir page Zindi", "titre": ti.strip()})
        log(f"[{site}] zindi: {len(titres)} titres")
    except Exception as e:
        echec(site, "zindi", e)


def ai4d():
    site = "ai4d"
    try:
        r = requests.get("https://api.github.com/search/repositories",
                         headers=UA, timeout=40,
                         params={"q": "AI4D africa dataset", "per_page": 30})
        for it in r.json().get("items", []):
            jlog(out(site, "ai4d_repos.jsonl"),
                 {"src": "github AI4D",
                  "type": "afrique_agriculture_sante_langues",
                  "licence": str((it.get("license") or {}).get("name", "?")),
                  "repo": it.get("full_name", "")[:120],
                  "desc": str(it.get("description", ""))[:300]})
        log(f"[{site}] ai4d repos: {count(out(site,'ai4d_repos.jsonl'))}")
    except Exception as e:
        echec(site, "ai4d github", e)


def rico_direct():
    site = "rico_direct"
    for url, nom in [("http://download.cs.columbia.edu/Assets/datasets/"
                      "rico/unique_uis.tar.gz", "unique_uis"),
                     ("https://storage.googleapis.com/crowdsourcing-proxy/"
                      "rico/semantic_descriptions.json", "semantic_desc")]:
        try:
            r = requests.head(url, headers=UA, timeout=30,
                              allow_redirects=True)
            jlog(out(site, f"{nom}_head.jsonl"),
                 {"src": "Rico (Columbia)", "type": "ui_ecran_meta",
                  "licence": "Rico (recherche)", "url": url,
                  "statut": r.status_code,
                  "taille": r.headers.get("Content-Length", "?")})
        except Exception as e:
            echec(site, f"rico {nom}", e)
    log(f"[{site}] rico head: {count(out(site,'unique_uis_head.jsonl'))}")


def behance():
    site = "behance"
    for mot, nom in [("website%20design", "web"), ("app%20ui", "ui")]:
        try:
            t = get(f"https://www.behance.net/search/projects?search={mot}")
            titres = re.findall(r'"name":"([^"]{8,120})"', t)[:80]
            for ti in titres:
                jlog(out(site, f"behance_{nom}.jsonl"),
                     {"src": "behance", "type": "design_public",
                      "licence": "© auteurs (référence design, pas "
                                 "d'entraînement)",
                      "titre": ti})
            log(f"[{site}] behance {nom}: {len(titres)}")
        except Exception as e:
            echec(site, f"behance {nom}", e)


SITES = [("kaggle", kaggle), ("zindi", zindi), ("ai4d", ai4d),
         ("rico_direct", rico_direct), ("behance", behance)]

if __name__ == "__main__":
    for nom, fn in SITES:
        log(f"=== SITE {nom} : tous les agents y vont (v2) ===")
        try:
            fn()
        except BaseException as e:  # SystemExit du paquet kaggle inclus
            echec(nom, "run site", e)
        save_manifest(nom, {"site": nom, "erreurs": ERREURS[:40]})
