#!/usr/bin/env python3
"""Orchestrateur de la campagne c2 — décompte 5 h, sites traités UN PAR UN
(tous les agents sur un seul site à la fois), journal horodaté continu."""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import C2, LOGD, log, elapsed, DEBUT  # noqa: E402

BUDGET_S = 5 * 3600


def temps_restant():
    reste = BUDGET_S - (time.time() - DEBUT.timestamp())
    return max(0, int(reste))


def main():
    log("=== CAMPAGNE C2 DÉMARRÉE — décompte 5 h (budget "
        f"{BUDGET_S//3600} h) ===")
    log("ÉTAPE 1 : collecte site par site, agents tous sur un même site")

    log("--- SITE 1 : Hugging Face (4 workers: vision/robot, code, voix, "
        "musique) ---")
    import site_hf
    m = site_hf.collect()
    log(f"site huggingface terminé, erreurs: {len(m['erreurs'])}")

    if temps_restant() < 1800:
        log("budget trop court pour continuer la collecte — passage corpus")
    else:
        log("--- SITES 2-6 : conduite autonome (waymo, nuscenes, kitti, "
            "bdd100k, openx) ---")
        import site_automotive
        site_automotive.__name__ and site_automotive
        for nom, fn in site_automotive.SITES[1:]:
            if temps_restant() < 600:
                log("budget épuisé, fin de collecte sites")
                break
            log(f"=== SITE {nom} : tous les agents y vont ===")
            fn()
            site_automotive.save_manifest(nom, {"site": nom,
                                                "erreurs":
                                                site_automotive.ERREURS[:40]})

        log("--- SITES 7-11 : kaggle, zindi, ai4d, rico, behance ---")
        import site_africa_design
        for nom, fn in site_africa_design.SITES:
            if temps_restant() < 600:
                log("budget épuisé, fin de collecte sites")
                break
            log(f"=== SITE {nom} : tous les agents y vont ===")
            fn()
            site_africa_design.save_manifest(nom, {"site": nom,
                                                   "erreurs":
                                                   site_africa_design
                                                   .ERREURS[:40]})

    # inventaire exact de tout ce qui a été collecté
    inventaire = {}
    for racine, _d, files in os.walk(C2):
        for f in files:
            if f.endswith(".jsonl"):
                p = os.path.join(racine, f)
                n = sum(1 for _ in open(p, encoding="utf-8"))
                inventaire[os.path.relpath(p, C2)] = n
    total = sum(inventaire.values())
    with open(os.path.join(C2, "inventaire_collecte.json"), "w",
              encoding="utf-8") as f:
        json.dump({"total_enregistrements": total,
                   "temps_ecoule": elapsed(),
                   "fichiers": inventaire}, f, ensure_ascii=False, indent=2)
    log(f"COLLECTE TERMINÉE : {total} enregistrements exacts, "
        f"{len(inventaire)} fichiers — inventaire_collecte.json")


if __name__ == "__main__":
    main()
