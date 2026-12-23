"""ADC 4/6 — Exploration des plateformes de jeux de données, licences vérifiées.

Hugging Face Hub : API /api/datasets?search=… ; licence lue depuis les tags ;
seules les licences de la liste ALLOW (compatibles commercial) sont injectées
au moteur ; échantillons de lignes via datasets-server (aucun téléchargement
complet, pour rester temps réel).

Kaggle : l'API `datasets list` n'expose pas la licence → les candidats sont
listés dans la trace pour traçabilité mais EXCLUS du contexte par défaut
(sûreté commerciale : licence non vérifiable = non utilisé)."""
import csv
import io
import json
import os
import shutil
import subprocess
import urllib.parse
import urllib.request

HF_ALLOW = {
    "apache-2.0", "mit", "cc-by-4.0", "cc-by-3.0", "cc-by-sa-3.0",
    "cc-by-sa-4.0", "bsd-2-clause", "bsd-3-clause", "cc0-1.0",
    "odc-by-1.0", "cdla-sharing-1.0", "cdla-permissive-2.0",
    "other-permissive", "openrail",
}


def _get_json(url, timeout=20, token=None):
    req = urllib.request.Request(url, headers={"User-Agent": "gen3ia-adc/1.0"})
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def _hf_samples(ds_id, token=None):
    try:
        sp = _get_json("https://datasets-server.huggingface.co/splits?dataset="
                       + urllib.parse.quote(ds_id, safe=""), timeout=25,
                       token=token)
        first = ((sp.get("splits") or [{}])[0])
        config = first.get("config", "default")
        split = first.get("split", "train")
    except Exception:
        config, split = "default", "train"
    url = ("https://datasets-server.huggingface.co/rows?dataset="
           + urllib.parse.quote(ds_id, safe="")
           + f"&config={urllib.parse.quote(config)}"
           + f"&split={urllib.parse.quote(split)}&offset=0&length=2")
    try:
        data = _get_json(url, timeout=25, token=token)
        sams = []
        for row in data.get("rows", []):
            vals = [str(v)[:280] for v in (row.get("row") or {}).values()
                    if isinstance(v, (str, int, float)) and len(str(v)) > 8]
            if vals:
                sams.append(" | ".join(vals[:3])[:340])
        return sams[:2]
    except Exception:
        return []


def mine_hf(query, limit=6, n_samples=2, token=None):
    def fetch(q):
        url = ("https://huggingface.co/api/datasets?search="
               + urllib.parse.quote(q)
               + "&limit=25&sort=downloads&direction=-1&full=false")
        try:
            return _get_json(url, token=token)
        except Exception as e:
            print(f"[datasetminer] HF échec: {repr(e)[:120]}", flush=True)
            return []

    out = []
    for q in (query, f"{query} dataset", " ".join(query.split()[:2])):
        for d in fetch(q):
            tags = d.get("tags", [])
            card = d.get("cardData") or {}
            lic = next((t.split(":", 1)[1] for t in tags
                        if t.startswith("license:")), None) or card.get("license")
            if lic and str(lic).lower() in HF_ALLOW:
                out.append({"plateforme": "huggingface", "nom": d.get("id"),
                            "licence": str(lic).lower(), "commercial_ok": True,
                            "telechargements": d.get("downloads", 0)
                            or d.get("likes", 0),
                            "url": "https://huggingface.co/datasets/"
                                   + str(d.get("id"))})
        if out:
            break
    out.sort(key=lambda x: -x["telechargements"])
    top = out[:limit]
    for t in top[:n_samples]:
        t["echantillon"] = _hf_samples(t["nom"], token)
    return top


def mine_kaggle(query, limit=3):
    if not shutil.which("kaggle"):
        return []
    try:
        proc = subprocess.run(["kaggle", "datasets", "list", "-s", query,
                               "--csv"], capture_output=True, text=True,
                              timeout=45)
        rows = list(csv.DictReader(io.StringIO(proc.stdout)))
        out = []
        for r in rows[:limit]:
            ref = (r.get("ref") or r.get("reference") or "").strip()
            out.append({"plateforme": "kaggle", "nom": ref,
                        "titre": (r.get("title") or "").strip()[:80],
                        "licence": "non vérifiable via API list",
                        "commercial_ok": False,
                        "url": f"https://www.kaggle.com/datasets/{ref}",
                        "note": "exclu du contexte par sûreté — licence à "
                                "vérifier manuellement avant usage"})
        return [x for x in out if x["nom"]]
    except Exception as e:
        print(f"[datasetminer] Kaggle échec: {repr(e)[:120]}", flush=True)
        return []


def mine(query, hf_limit=6, kg_limit=3, token=None):
    """Retourne {hf: [jeux licenciés injectables], kaggle: [candidats exclus]}."""
    token = token or os.environ.get("HF_TOKEN")
    return {"hf": mine_hf(query, hf_limit, token=token),
            "kaggle": mine_kaggle(query, kg_limit)}
