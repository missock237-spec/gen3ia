#!/usr/bin/env python3
"""Collecte par recherche web (z-ai) pour les sites dont le scraping direct
est impossible depuis le sandbox : Kaggle (JS + jeton requis), Zindi (JS),
Behance (403), Rico (hôte inaccessible), AudioCaps/MTG (URLs inconnues).
On collecte les métadonnées indexées publiquement (titres, URLs, extraits) —
honnêteté : niveau métadonnée, pas téléchargement."""
import json
import os
import subprocess

from common import log, jlog, count, save_manifest, out

REQUETES = [
    ("kaggle_objet_detection", "site:kaggle.com/datasets object detection images"),
    ("kaggle_robotique", "site:kaggle.com/datasets robotics dataset"),
    ("kaggle_templates_web", "site:kaggle.com/datasets website template html css"),
    ("zindi_afrique", "Zindi Africa competition datasets agriculture health"),
    ("behance_web", "Behance website UI design template portfolio public"),
    ("rico_ui", "Rico dataset android UI screenshots semantic descriptions download mirror"),
    ("audiocaps_csv", "AudioCaps captions csv github raw download"),
    ("mtg_jamendo_tsv", "mtg-jamendo-dataset tsv autotagging raw github path"),
    ("nsynth_miroir", "NSynth dataset huggingface mirror notes instruments"),
    ("droid_miroir", "DROID robot dataset open x embodiment download mirror"),
]


def chercher(query, num=8):
    r = subprocess.run(["z-ai", "function", "-n", "web_search", "-a",
                        json.dumps({"query": query, "num": num})],
                     capture_output=True, text=True, timeout=90)
    if r.returncode != 0:
        return []
    try:
        d = json.loads(r.stdout)
        return d.get("data", d.get("results", d.get("result", [])))
    except Exception:
        return []


def main():
    for tag, q in REQUETES:
        try:
            res = chercher(q)
            n = 0
            for it in res:
                if not isinstance(it, dict):
                    continue
                jlog(out("web_meta", f"{tag}.jsonl"),
                     {"src": f"recherche web ({tag})", "type": "meta_site",
                      "licence": "métadonnée publique indexée",
                      "titre": str(it.get("name") or it.get("title") or "")[:160],
                      "url": str(it.get("url") or it.get("link") or "")[:300],
                      "extrait": str(it.get("snippet") or
                                     it.get("content") or "")[:400],
                      "site": str(it.get("host_name") or "")[:80]})
                n += 1
            log(f"[web_meta] {tag}: {n} résultats indexés")
        except Exception as e:
            log(f"[web_meta] ÉCHEC {tag}: {type(e).__name__}: {str(e)[:120]}")
    save_manifest("web_meta", {"site": "web_meta",
                               "total": count(out("web_meta", "dummy"))})


if __name__ == "__main__":
    main()
