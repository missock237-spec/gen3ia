#!/usr/bin/env python3
"""Ingestion progressive des catalogues d'agents → data/knowledge/.

Pour chaque dataset VALIDÉ (valide_echantillon=true) de chaque catalogue :
  - télécharge un petit lot de lignes via datasets-server (aucune IA, aucune
    API de modèle) ;
  - normalise en records gen3 {"text", "src", "licence", "date", "type"} ;
  - déduplique par sha1 du texte normalisé (cumul entre exécutions) ;
  - écrit data/knowledge/<domaine>.jsonl + met à jour manifest.json.
Les fichiers .jsonl sont indexés automatiquement par le canal docs_locaux de
l'acquisition → les connaissances sont disponibles EN LOCAL à la requête.

Usage :
  python3 scripts/ingest_catalogs.py               # tous les domaines
  python3 scripts/ingest_catalogs.py vision        # un seul domaine
Options : --rows=N (25 défaut), --max-par-dataset=N (60 défaut)
"""
import argparse
import glob
import hashlib
import json
import os
import sys
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
CATALOGS = os.path.join(REPO, "acquisition", "catalogs")
SORTIE = os.path.join(REPO, "data", "knowledge")
UA = {"User-Agent": "gen3ia-ingest/1.0 (documents publics non-IA)"}


def _get(url, timeout=25):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def _config_split(ds):
    try:
        sp = _get("https://datasets-server.huggingface.co/splits?dataset="
                  + urllib.parse.quote(ds, safe=""))
        first = (sp.get("splits") or [{}])[0]
        return first.get("config", "default"), first.get("split", "train")
    except Exception:
        return "default", "train"


def _champs_texte(row):
    """Champs texte d'une ligne datasets-server (auto-détection robuste)."""
    out = []
    for v in (row or {}).values():
        if isinstance(v, str) and len(v) > 40:
            out.append(v)
        elif isinstance(v, list) and v and isinstance(v[0], dict):
            for m in v:
                if isinstance(m, dict) and len(str(m.get("content", ""))) > 40:
                    out.append(str(m["content"]))
    return out


def ingester_catalog(chemin_cat, rows_n, max_par_ds, compteur):
    cat = json.load(open(chemin_cat, encoding="utf-8"))
    domaine = cat["domaine"]
    os.makedirs(SORTIE, exist_ok=True)
    fichier = os.path.join(SORTIE, f"{domaine}.jsonl")
    deja = set()
    if os.path.exists(fichier):
        with open(fichier, encoding="utf-8") as f:
            deja = {json.loads(l).get("hash") for l in f if l.strip()}
    manifest = {}
    mf = os.path.join(SORTIE, "manifest.json")
    if os.path.exists(mf):
        manifest = json.load(open(mf, encoding="utf-8"))

    nouveaux = 0
    lignes = []
    for s in cat.get("selection", []):
        if not s.get("valide_echantillon"):
            continue
        ds = s["nom"]
        licence = s.get("licence", "inconnue")
        champ = s.get("champ_texte", "")
        config, split = _config_split(ds)
        try:
            url = ("https://datasets-server.huggingface.co/rows?dataset="
                   + urllib.parse.quote(ds, safe="")
                   + f"&config={urllib.parse.quote(str(config))}"
                   + f"&split={urllib.parse.quote(str(split))}"
                   f"&offset=0&length={rows_n}")
            data = _get(url)
        except Exception as e:
            compteur["echecs"] += 1
            print(f"  !! {ds} : {type(e).__name__}", flush=True)
            time.sleep(1.0)
            continue
        pris = 0
        for row in data.get("rows", []):
            if pris >= max_par_ds:
                break
            r = row.get("row") or {}
            morceaux = []
            if champ and isinstance(r.get(champ), str):
                morceaux = [r[champ]]
            else:
                morceaux = _champs_texte(r)
            for texte in morceaux[:2]:
                texte = " ".join(str(texte).split())[:600]
                if len(texte) < 60:
                    continue
                h = hashlib.sha1(texte.lower().encode()).hexdigest()[:16]
                if h in deja:
                    continue
                deja.add(h)
                lignes.append(json.dumps(
                    {"text": texte, "src": ds, "licence": licence,
                     "date": "2026-12-24", "type": s.get("usage_gen3",
                                                         "connaissances"),
                     "hash": h}, ensure_ascii=False))
                pris += 1
                nouveaux += 1
        compteur["datasets"] += 1
        if pris:
            print(f"  {ds} : +{pris} records ({licence})", flush=True)
        manifest[f"{domaine}/{ds}"] = {"licence": licence, "records": pris,
                                       "usage": s.get("usage_gen3", "")}
        time.sleep(0.8)
    if lignes:
        with open(fichier, "a", encoding="utf-8") as f:
            f.write("\n".join(lignes) + "\n")
    with open(mf, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    return nouveaux


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("domaine", nargs="?", default=None)
    ap.add_argument("--rows", type=int, default=25)
    ap.add_argument("--max-par-dataset", type=int, default=60)
    args = ap.parse_args()
    motifs = [args.domaine + ".json"] if args.domaine else ["*.json"]
    compteur = {"datasets": 0, "echecs": 0}
    total = 0
    for motif in motifs:
        for cat_path in sorted(glob.glob(os.path.join(CATALOGS, motif))):
            print(f"=== {os.path.basename(cat_path)} ===", flush=True)
            total += ingester_catalog(cat_path, args.rows,
                                      args.max_par_dataset, compteur)
    print(f"\nINGESTION TERMINÉE : +{total} records "
          f"({compteur['datasets']} datasets OK, {compteur['echecs']} échecs)")
    print(f"→ {SORTIE}/ (indexé automatiquement par pipeline/acquisition/"
          f"local_docs lors de la prochaine requête)")


if __name__ == "__main__":
    main()
