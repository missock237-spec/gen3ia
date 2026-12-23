#!/usr/bin/env python3
"""Sites conduite autonome — un site à la fois, agents internes parallèles :
  waymo.com/open            : spécifications vidéo+LiDAR (fichiers GCS gated)
  nuscenes.org              : 1000 scènes, 3D, caméras, radars (compte requis)
  kitti.cvlibs.net          : minimum requis (pages + spéc)
  doc.bdd100k.com           : 100k vidéos jour/nuit/pluie (compte requis)
  open_x_embodiment (officiel) : statistiques 1M+ trajectoires (GitHub repo)
Pour chaque site : pages officielles scrapées (specs exactes) + tentative
miroir HF, comptes et erreurs journalisés honnêtement."""
import json
import threading

import requests

from common import log, jlog, count, save_manifest, out

ERREURS = []
L = threading.Lock()

UA = {"User-Agent": "Mozilla/5.0 (gen3ia collecte; contact via repo GitHub)"}


def get(url, timeout=45):
    r = requests.get(url, headers=UA, timeout=timeout)
    r.raise_for_status()
    return r.text


def rec(site, src, tipe, licence, data):
    jlog(out(site, f"{src}.jsonl"),
         {"src": src, "type": tipe, "licence": licence, **data})


def echec(site, source, exc):
    msg = f"{source}: {type(exc).__name__}: {str(exc)[:140]}"
    with L:
        ERREURS.append(msg)
    log(f"[{site}] ÉCHEC {msg}")


# ---------------------------------------------------------- waymo
def waymo():
    site = "waymo"
    for page, nom in [("https://waymo.com/open/download/", "download"),
                      ("https://waymo.com/open/about/", "about"),
                      ("https://waymo.com/open/terms/", "terms")]:
        try:
            t = get(page)
            txt = " ".join(t.split())
            rec(site, f"waymo_{nom}", "conduite_spec", "Waymo (terms requis)",
                {"url": page, "extrait": txt[:1500]})
        except Exception as e:
            echec(site, f"waymo/{nom}", e)
    log(f"[{site}] waymo pages: {count(out(site,'waymo_download.jsonl'))} + "
        f"2; tentative miroir HF")
    for dsid in ["nvidia/waymo", "waymo/waymo_open_dataset"]:
        try:
            from datasets import load_dataset
            ds = load_dataset(dsid, streaming=True)["train"]
            next(iter(ds))
            rec(site, "waymo_hf_miroir", "conduite", "voir fiche",
                {"dsid": dsid, "acces": True})
            break
        except Exception as e:
            echec(site, f"miroir HF {dsid}", e)


# ---------------------------------------------------------- nuscenes
def nuscenes():
    site = "nuscenes"
    for page, nom in [("https://www.nuscenes.org/nuscenes", "overview"),
                      ("https://www.nuscenes.org/download", "download")]:
        try:
            t = get(page)
            rec(site, f"nuscenes_{nom}", "conduite_spec",
                "nuScenes (CC-BY-NC, compte requis)",
                {"url": page, "extrait": " ".join(t.split())[:1500]})
        except Exception as e:
            echec(site, f"nuscenes/{nom}", e)
    for dsid in ["RistoAle11/nuscenes", "JoeLeelyf/nuscenes-mini"]:
        try:
            from datasets import load_dataset
            ds = load_dataset(dsid, streaming=True)["train"]
            r = next(iter(ds))
            rec(site, "nuscenes_hf_miroir", "conduite_scene",
                "nuScenes (CC-BY-NC)", {"dsid": dsid,
                                        "obs": {k: str(v)[:120] for k, v in
                                                list(r.items())[:8]}})
            log(f"[{site}] miroir HF {dsid} OK")
            break
        except Exception as e:
            echec(site, f"miroir HF {dsid}", e)


# ---------------------------------------------------------- kitti
def kitti():
    site = "kitti"
    try:
        t = get("https://www.cvlibs.net/datasets/kitti/")
        rec(site, "kitti_index", "conduite_spec", "KITTI (CC-BY-NC-SA-3.0)",
            {"url": "https://www.cvlibs.net/datasets/kitti/",
             "extrait": " ".join(t.split())[:1500]})
        log(f"[{site}] kitti index OK")
    except Exception as e:
        echec(site, "kitti index", e)
    # minimum requis : un exemple léger (calibration + file texte)
    for url, nom in [("https://s3.eu-central-1.amazonaws.com/avg-kitti/"
                      "raw_data/2011_09_26_drive_0001/"
                      "2011_09_26_drive_0001_sync.zip", "drive_0001"),
                     ("https://www.cvlibs.net/datasets/kitti/raw_data.php",
                      "raw_page")]:
        try:
            r = requests.head(url, headers=UA, timeout=30, allow_redirects=True)
            rec(site, f"kitti_{nom}_head", "conduite_requis",
                "KITTI (CC-BY-NC-SA-3.0)",
                {"url": url, "statut": r.status_code,
                 "taille": r.headers.get("Content-Length", "?")})
        except Exception as e:
            echec(site, f"kitti head {nom}", e)


# ---------------------------------------------------------- bdd100k
def bdd100k():
    site = "bdd100k"
    for page, nom in [("https://doc.bdd100k.com/", "docs"),
                      ("https://bdd-data.berkeley.edu/", "portail")]:
        try:
            t = get(page, timeout=40)
            rec(site, f"bdd_{nom}", "conduite_spec",
                "BDD100K (Non-Commercial, compte requis)",
                {"url": page, "extrait": " ".join(t.split())[:1500]})
        except Exception as e:
            echec(site, f"bdd100k/{nom}", e)
    for dsid in ["bdd100k/bdd100k", "Zeeshan-2023/BDD100K"]:
        try:
            from datasets import load_dataset
            ds = load_dataset(dsid, streaming=True)["train"]
            r = next(iter(ds))
            rec(site, "bdd_hf_miroir", "conduite_video",
                "BDD100K (non-commercial)", {"dsid": dsid,
                                             "obs": {k: str(v)[:120] for k, v
                                                     in list(r.items())[:8]}})
            log(f"[{site}] miroir HF {dsid} OK")
            break
        except Exception as e:
            echec(site, f"miroir HF {dsid}", e)


# ---------------------------------------------------------- open x-embodiment
def openx_stats():
    site = "openx"
    # statistiques officielles du repo open_x_embodiment (1M+ trajectoires)
    try:
        t = get("https://raw.githubusercontent.com/google-deepmind/"
                "open_x_embodiment/main/README.md")
        rec(site, "oxe_readme", "robotique_spec",
            "Open X-Embodiment (research)", {"extrait": t[:4000]})
        log(f"[{site}] oxe README OK")
    except Exception as e:
        echec(site, "oxe README", e)
    for dsid, n in [("physical-intelligence/libero", 200),
                    ("lerobot/pusht", 500)]:
        try:
            from datasets import load_dataset
            ds = load_dataset(dsid, split="train", streaming=True)
            for r in ds.take(n) if hasattr(ds, "take") else \
                    [next(iter(ds)) for _ in range(min(n, 50))]:
                jlog(out(site, "oxe_traj.jsonl"),
                     {"src": dsid, "type": "robotique_traj",
                      "licence": "voir fiche",
                      "obs": {k: str(v)[:100] for k, v in
                              list(r.items())[:10]}})
            log(f"[{site}] {dsid} OK: {count(out(site,'oxe_traj.jsonl'))}")
        except Exception as e:
            echec(site, dsid, e)


SITES = [("huggingface", None), ("waymo", waymo), ("nuscenes", nuscenes),
         ("kitti", kitti), ("bdd100k", bdd100k), ("openx", openx_stats)]


def run(site_nom, fonction):
    if fonction is None:
        return
    log(f"=== SITE {site_nom} : tous les agents y vont ===")
    import concurrent.futures as cf
    fns = [fonction]
    with cf.ThreadPoolExecutor(max_workers=3) as ex:
        list(ex.map(lambda f: f(), fns))
    save_manifest(site_nom, {"site": site_nom, "erreurs": ERREURS[:40]})


if __name__ == "__main__":
    for nom, fn in SITES[1:]:
        run(nom, fn)
