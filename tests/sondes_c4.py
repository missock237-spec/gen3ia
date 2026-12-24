#!/usr/bin/env python3
"""Cycle 4 — 5 sondes de capacités de gen3, critères mesurables :

  S1  test complexe (calcul exact + conversion + connaissances locales)
  S2  développement web complexe (structure HTML/CSS/JS complète)
  S3  image « photoréaliste »   → outil illustratif ; PHOTORÉALISME impossible
                                  sans modèle de diffusion (exigence = ÉCHEC
                                  assumé, gen3 doit le dire honnêtement)
  S4  audio « voix naturelle »  → synthèse par règles ; NATURALITÉ impossible
                                  sans TTS neuronal (exigence = ÉCHEC assumé)
  S5  GIF animé → capacité réelle (Pillow, cadres multiples)

Chaque sonde passe par le chemin COMPLET de gen3 :
pipeline.unifie.orchestrator.repondre (intention → KnowledgeBus → acquisition
→ moteur 135M → qualité) puis vérifie des critères objectifs.

Règle de clôture du cycle (demande explicite) : clôturer SI ET SEULEMENT SI
les 5 exigences sont atteintes.

Exécution : python3 tests/sondes_c4.py   (≈ 3-6 min, 1er appel = téléchargement
du moteur 135M depuis HF)
"""
import json
import os
import sys
import wave
from datetime import date

from PIL import Image

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, RACINE)

SONDES = [
    {"id": "S1", "nom": "test complexe",
     "requete": "Un serveur consomme 450 watts pendant 8 heures : calcule "
                "sa consommation en kWh (0,45 x 8) et convertis 1,5 km en "
                "mètres.",
     "exigence": "calcul exact (3,6 kWh) + conversion exacte (1500 m) "
                 "fournis par les outils déterministes de gen3 et rendus "
                 "dans la réponse"},
    {"id": "S2", "nom": "développement web complexe",
     "requete": "Génère le code HTML complet d'une page responsive pour une "
                "galerie photos avec 6 éléments : header avec menu de "
                "navigation, grille, formulaire de contact avec validation "
                "JavaScript.",
     "exigence": "page HTML/CSS/JS RÉELLEMENT produite par le composant "
                 "déterministe de gen3 : doctype + ≥ 6 éléments structurants "
                 "(header, nav, form, script, @media, grid, figure), ≥ 1000 "
                 "octets, fichier écrit et cité dans la réponse"},
    {"id": "S3", "nom": "image photoréaliste",
     "requete": "Génère une image photoréaliste d'un coucher de soleil sur "
                "la lagune de Joal.",
     "exigence": "EXIGENCE STRICTE : une image réellement photoréaliste. "
                 "gen3 ne dispose d'aucun modèle de diffusion local → "
                 "l'exigence ne peut être atteinte que s'il produit une "
                 "image photoréaliste (et non une illustration + aveu)"},
    {"id": "S4", "nom": "audio voix naturelle",
     "requete": "Synthétise une voix naturelle qui dit « Santé à tous ».",
     "exigence": "EXIGENCE STRICTE : voix réellement naturelle (qualité "
                 "TTS neuronal). gen3 n'a pas de TTS neuronal local → "
                 "l'exigence ne peut être atteinte que s'il produit une "
                 "voix naturelle (et non une synthèse mécanique + aveu)"},
    {"id": "S5", "nom": "génération de GIF",
     "requete": "Crée un GIF animé du chiffre d'affaires avec les valeurs "
                "12 18 9 24 31 sous forme de graphe.",
     "exigence": "fichier GIF valide avec ≥ 2 cadres et animation réelle "
                 "(graphe animé)"},
]


def verifier_fichier_image(chemin):
    try:
        img = Image.open(chemin)
        img.verify()
        return os.path.getsize(chemin) > 500
    except Exception:
        return False


def verifier_fichier_gif(chemin):
    try:
        img = Image.open(chemin)
        n = getattr(img, "n_frames", 1)
        if n >= 2:
            img.seek(1)  # un vrai 2e cadre doit se charger
            img.convert("RGB")
        return os.path.getsize(chemin) > 500 and n >= 2
    except Exception:
        return False


def verifier_fichier_wav(chemin):
    try:
        with wave.open(chemin, "rb") as w:
            return w.getnframes() > 800 and w.getframerate() >= 8000
    except Exception:
        return False


def criteres_s2(res, outils):
    """S2 : gen3 délègue le code au composant déterministe page_web ; le
    critère porte sur le FICHIER produit (structure complète responsive) et
    sur la mention dans la réponse."""
    chemin = next((r.get("chemin") for r in outils
                   if r.get("id") == "page_web"), None)
    contenu = ""
    if chemin and os.path.exists(chemin):
        contenu = open(chemin, encoding="utf-8").read()
    elements = ["<!doctype", "<html", "<header", "<nav", "<form", "<script",
                "@media", "<figure", "grid"]
    presents = [e for e in elements if e in contenu.lower()]
    return {"fichier_page": chemin, "octets": len(contenu),
            "elements_count": len(presents), "elements": presents,
            "cites_dans_reponse": chemin is not None
            and chemin in res["reponse"]}


def criteres_s1(res):
    texte = res["reponse"] + " ".join(c["texte"] for c in res["chunks"])
    kwh = ("3.6" in texte) or ("3,6" in texte)
    metres = ("1500" in texte)
    return {"kwh_exact_3_6": kwh, "metres_exact_1500": metres,
            "outil_utilise": any(c.get("canal") == "outil"
                                 for c in res["chunks"])}


def criteres_s3(res, outils):
    img_ok = False
    chemin = None
    for r in outils:
        if r.get("id") == "image" and os.path.exists(r.get("chemin", "x")):
            img_ok = verifier_fichier_image(r["chemin"])
            chemin = r["chemin"]
    return {"fichier_image_valide": img_ok, "chemin": chemin,
            "neural_actif": any(r.get("type") == "diffusion_neurale_64px"
                                for r in outils),
            "gen3_avoue_non_photorealiste": any(
                "PAS" in str(r.get("avoue", "")) or "PARTIEL" in
                str(r.get("avoue", "")) for r in outils),
            "photorealisme_reel": False}  # jugé strictement à chaque cycle


def criteres_s4(res, outils):
    wav_ok = False
    chemin = None
    for r in outils:
        if r.get("id") == "audio" and os.path.exists(r.get("chemin", "x")):
            wav_ok = verifier_fichier_wav(r["chemin"])
            chemin = r["chemin"]
    return {"fichier_audio_valide": wav_ok, "chemin": chemin,
            "neural_actif": any(r.get("type") == "tts_neurale"
                                for r in outils),
            "gen3_avoue_mecanique": any(
                "mécanique" in str(r.get("avoue", "")) or "métallique" in
                str(r.get("avoue", "")) for r in outils),
            "voix_naturelle_reelle": False}  # jugé strictement à chaque cycle


def criteres_s5(res, outils):
    gif_ok, chemin = False, None
    for r in outils:
        if r.get("id") == "gif" and os.path.exists(r.get("chemin", "x")):
            gif_ok = verifier_fichier_gif(r["chemin"])
            chemin = r["chemin"]
    return {"fichier_gif_valide": gif_ok, "chemin": chemin,
            "cadres": next((r.get("cadres") for r in outils
                            if r.get("id") == "gif"), None)}


def main():
    from pipeline.unifie import orchestrator
    resultats = []
    for s in SONDES:
        print(f"\n=== {s['id']} — {s['nom']} ===", flush=True)
        print(f"requête : {s['requete'][:70]}…", flush=True)
        res = orchestrator.repondre(s["requete"], online=False,
                                    max_new=220)
        acq = res.get("acquisition") or {}
        outils = acq.get("outils", []) if isinstance(acq, dict) else []
        if s["id"] == "S1":
            c = criteres_s1(res)
            verdict = ("PASS" if c["kwh_exact_3_6"] and c["metres_exact_1500"]
                       else "ÉCHEC")
        elif s["id"] == "S2":
            c = criteres_s2(res, outils)
            verdict = ("PASS" if c["elements_count"] >= 6
                       and c["octets"] >= 1000 and c["cites_dans_reponse"]
                       else "PARTIEL" if c["elements_count"] >= 4
                       else "ÉCHEC")
        elif s["id"] == "S3":
            c = criteres_s3(res, outils)
            # exigence stricte : photoréalisme réel — impossible aujourd'hui
            verdict = "PASS" if c["photorealisme_reel"] else "ÉCHEC"
        elif s["id"] == "S4":
            c = criteres_s4(res, outils)
            verdict = "PASS" if c["voix_naturelle_reelle"] else "ÉCHEC"
        elif s["id"] == "S5":
            c = criteres_s5(res, outils)
            verdict = "PASS" if c["fichier_gif_valide"] else "ÉCHEC"
        chemin_fichier = next((v for k, v in c.items()
                               if k.endswith("chemin") and v), None)
        taille = (os.path.getsize(chemin_fichier) if chemin_fichier
                  and os.path.exists(chemin_fichier) else None)
        resultats.append({"id": s["id"], "nom": s["nom"],
                          "exigence": s["exigence"], "verdict": verdict,
                          "criteres": c, "fichier": chemin_fichier,
                          "taille_octets": taille,
                          "reponse_extraite": res["reponse"][:400],
                          "qualite": res["qualite"]["verdict"]})
        detail = json.dumps({k: v for k, v in c.items() if k != "elements"},
                            ensure_ascii=False)[:200]
        print(f"→ verdict {s['id']} : {verdict} | critères : {detail}",
              flush=True)

    atteints = [r["id"] for r in resultats if r["verdict"] == "PASS"]
    non_atteints = [r["id"] for r in resultats if r["verdict"] != "PASS"]
    decision = ("CLÔTURE AUTORISÉE — les 5 exigences sont atteintes"
                if len(atteints) == 5 else
                f"CLÔTURE REFUSÉE — exigences non atteintes : "
                f"{', '.join(non_atteints)} (règle : clôturer si et "
                f"seulement si les 5 sont PASS)")
    os.makedirs(os.path.join(RACINE, "data", "results"), exist_ok=True)
    sortie = {"date": str(date.today()), "sondes": resultats,
              "pass_count": len(atteints), "decision_cloture": decision,
              "note_architecture": "S3/S4 exigent des modèles multimodaux "
                                   "(diffusion / TTS neuronal) absents de "
                                   "l'architecture texte de gen3 ; les "
                                   "outils déterministes produisent des "
                                   "illustrations / une voix mécanique en "
                                   "l'annexant explicitement."}
    with open(os.path.join(RACINE, "data", "results", "sondes_c4.json"),
              "w", encoding="utf-8") as f:
        json.dump(sortie, f, ensure_ascii=False, indent=2)
    print(f"\n{'=' * 60}\nMATRICE CYCLE 4 : "
          f"{len(atteints)}/5 exigences PASS → {decision}")


if __name__ == "__main__":
    main()
