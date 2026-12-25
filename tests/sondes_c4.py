#!/usr/bin/env python3
"""Cycle 4 — 9 sondes de capacités de gen3, critères mesurables :

  S1  test complexe (calcul exact + conversion + connaissances locales)
  S2  développement web complexe (structure HTML/CSS/JS complète)
  S3  image « photoréaliste »   → outil illustratif ; PHOTORÉALISME impossible
                                  sans modèle de diffusion (exigence = ÉCHEC
                                  assumé, gen3 doit le dire honnêtement)
  S4  audio « voix naturelle »  → synthèse par règles ; NATURALITÉ impossible
                                  sans TTS neuronal (exigence = ÉCHEC assumé)
  S5  GIF animé → capacité réelle (Pillow, cadres multiples, auto-vérifié)
  S6  graphe déterministe → PNG riche via PIL (axes gradués, courbe, points,
      légende, signature) avec boucle d'auto-vérification PASS
  S7  tableau CSV → fichier CSV réel relu et vérifié (nb lignes == valeurs)
  S8  affiche avec texte → PNG typographique déterministe (dégradé, bandeaux,
      titre multi-ligne, cadre, signature) ; contrôle du texte par COMPTEAGE
      EXACT des glyphes dessinés == attendu (alternative honnête à l'OCR),
      auto-vérification PASS, aveu déterministe
  S9  sphère 3D en rotation → GIF animé 24 cadres (rendu scripté, maillage
      paramétrique, ombrage par normales, projection perspective) + PNG du
      cadre clé ; objet == sphère, facettes rendues == attendu,
      auto-vérification PASS, aveu « PAS photoréaliste »

Chaque sonde passe par le chemin COMPLET de gen3 :
pipeline.unifie.orchestrator.repondre (intention → KnowledgeBus → acquisition
→ moteur 135M → qualité) puis vérifie des critères objectifs.
Mode dégradé assumé : si le moteur 135M est indisponible (transformers/torch
absents ou téléchargement impossible), les sondes passent par le chemin
d'acquisition déterministe seul (engine.enrichir) et le mode est signalé.

Règle de clôture du cycle (durcie, demande explicite) : clôturer SI ET
SEULEMENT SI les 10 exigences sont atteintes (matrice complète).

Exécution : python3 tests/sondes_c4.py   (≈ 3-6 min, 1er appel = téléchargement
du moteur 135M depuis HF)
"""
import json
import os
import re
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
                 "(graphe animé), auto-vérification PASS"},
    {"id": "S6", "nom": "graphe déterministe (PNG)",
     "requete": "Trace un graphe du chiffre d'affaires avec les valeurs "
                "12 18 9 24 31 sous forme de courbe.",
     "exigence": "fichier PNG valide (dimensions > 0, ratio non blanc > 0,01, "
                 "≥ 2 couleurs), auto-vérification PASS, 5 valeurs tracées "
                 "exactement (champ « valeurs »), aveu d'honnêteté présent"},
    {"id": "S7", "nom": "tableau CSV déterministe",
     "requete": "Prépare un tableau CSV du chiffre d'affaires avec les "
                "valeurs 12 18 9 24 31",
     "exigence": "fichier CSV valide relu indépendamment (5 valeurs "
                 "retrouvées), auto-vérification PASS, aveu d'honnêteté "
                 "présent"},
    {"id": "S8", "nom": "affiche avec texte (PNG typographique)",
     "requete": "Fais une affiche qui dit Bonjour le monde",
     "exigence": "PNG valide (data/medias/affiche_*.png) + auto-vérification "
                 "PASS + texte « Bonjour le monde » présent dans le "
                 "résultat avec nb de glyphes dessinés == attendu "
                 "(contrôle alternatif à l'OCR) + aveu déterministe "
                 "(pas d'IA générative)"},
    {"id": "S9", "nom": "sphère 3D en rotation (GIF)",
     "requete": "Montre une sphère en 3D en rotation",
     "exigence": "GIF valide ≥ 2 cadres (24 attendus, data/medias/"
                 "rendu3d_sphere.gif) + auto-vérification PASS + objet == "
                 "sphère (facettes rendues == attendu) + aveu « PAS "
                 "photoréaliste » présent (rendu scripté stylisé)"},
    {"id": "S10", "nom": "vision réelle (COCO 80 classes)",
     "requete": "",
     "exigence": "EXIGENCE STRICTE : un modèle de vision réel entraîné "
                 "from scratch (kernel gen3ia-vision-coco, CNN ~10M params "
                 "sur COCO 2017) avec top-5 >= 0,35 sur val2017 — absent "
                 "→ ÉCHEC assumé"},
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
                            if r.get("id") == "gif"), None),
            "verification": next(
                (r.get("verification", {}).get("statut") for r in outils
                 if r.get("id") == "gif"), None)}


def criteres_s6(res, outils):
    """S6 : PNG valide + auto-vérification PASS + exactement 5 valeurs
    tracées (champ « valeurs » du résultat) + aveu d'honnêteté."""
    png_ok, chemin = False, None
    r_graphe = next((r for r in outils if r.get("id") == "graphe"), None)
    if r_graphe and os.path.exists(r_graphe.get("chemin", "x")):
        png_ok = verifier_fichier_image(r_graphe["chemin"])
        chemin = r_graphe["chemin"]
    valeurs = list(r_graphe.get("valeurs") or []) if r_graphe else []
    avoue = str(r_graphe.get("avoue", "")) if r_graphe else ""
    return {"fichier_png_valide": png_ok, "chemin": chemin,
            "verification_pass": (r_graphe or {}).get("verification", {})
            .get("statut") == "PASS",
            "controle": (r_graphe or {}).get("verification", {})
            .get("contrôle", ""),
            "nb_valeurs_tracees": len(valeurs), "valeurs": valeurs,
            "aveu_present": ("déterministe" in avoue and "vérifié" in avoue)}


def criteres_s7(res, outils):
    """S7 : CSV valide relu indépendamment (5 valeurs retrouvées) +
    auto-vérification PASS + aveu d'honnêteté."""
    r_tab = next((r for r in outils if r.get("id") == "tableau"), None)
    chemin = r_tab.get("chemin") if r_tab else None
    relues = []
    csv_ok = False
    if chemin and os.path.exists(chemin):
        try:
            import csv as _csv
            with open(chemin, encoding="utf-8", newline="") as f:
                lignes = [r for r in _csv.reader(f) if r]
            entete = lignes[0] if lignes else []
            relues = [float(row[1].replace(",", "."))
                      for row in lignes[1:] if len(row) >= 2]
            csv_ok = (entete[:2] == ["rang", "valeur"] and len(relues) == 5
                      and all(len(r) == len(entete) for r in lignes))
        except Exception:
            csv_ok = False
    avoue = str(r_tab.get("avoue", "")) if r_tab else ""
    return {"fichier_csv_valide": csv_ok, "chemin": chemin,
            "valeurs_relues": relues,
            "relecture_5_valeurs": len(relues) == 5
            and relues == [12.0, 18.0, 9.0, 24.0, 31.0],
            "verification_pass": (r_tab or {}).get("verification", {})
            .get("statut") == "PASS",
            "controle": (r_tab or {}).get("verification", {})
            .get("contrôle", ""),
            "aveu_present": ("déterministe" in avoue
                             and "relecture vérifiée" in avoue)}


def criteres_s8(res, outils):
    """S8 : affiche PNG valide + auto-vérification PASS + texte « Bonjour le
    monde » présent dans le résultat/détails avec nb de glyphes dessinés ==
    attendu (contrôle alternatif à l'OCR : comptage exact) + aveu
    déterministe présent."""
    r_a = next((r for r in outils if r.get("id") == "affiche"), None)
    png_ok, chemin = False, None
    if r_a and os.path.exists(r_a.get("chemin", "x")):
        png_ok = verifier_fichier_image(r_a["chemin"])
        chemin = r_a["chemin"]
    verif = (r_a or {}).get("verification", {})
    controle = str(verif.get("contrôle", ""))
    zone = " ".join([res["reponse"], json.dumps(r_a or {},
                                                ensure_ascii=False)]).lower()
    m = re.search(r"glyphes dessinés (\d+)/(\d+)", controle)
    glyphes_ok = bool(m and m.group(1) == m.group(2)
                      and int(m.group(1)) > 0)
    avoue = str((r_a or {}).get("avoue", ""))
    return {"fichier_png_valide": png_ok, "chemin": chemin,
            "verification_pass": verif.get("statut") == "PASS",
            "texte_demande": str((r_a or {}).get("texte", "")),
            "texte_present": "bonjour le monde" in zone,
            "glyphes_dessines_egaux": glyphes_ok,
            "controle": controle[:160],
            "aveu_deterministe": ("déterministe" in avoue
                                  and "IA générative" in avoue)}


def criteres_s9(res, outils):
    """S9 : GIF sphère valide ≥ 2 cadres (24 attendus) + auto-vérification
    PASS + objet == sphère + facettes rendues == attendu + aveu « PAS
    photoréaliste » présent."""
    r_3 = next((r for r in outils if r.get("id") == "rendu3d"), None)
    gif_ok, chemin = False, None
    if r_3 and os.path.exists(r_3.get("chemin", "x")):
        gif_ok = verifier_fichier_gif(r_3["chemin"])
        chemin = r_3["chemin"]
    verif = (r_3 or {}).get("verification", {})
    avoue = str((r_3 or {}).get("avoue", ""))
    facettes = ((r_3 or {}).get("facettes_rendues"),
                (r_3 or {}).get("facettes"))
    return {"fichier_gif_valide": gif_ok, "chemin": chemin,
            "cadres": (r_3 or {}).get("cadres"),
            "cadres_24_attendus": (r_3 or {}).get("cadres") == 24,
            "objet": (r_3 or {}).get("objet"),
            "objet_sphere": (r_3 or {}).get("objet") == "sphère",
            "facettes_rendues_egaux": facettes[0] == facettes[1]
            and bool(facettes[0]),
            "verification_pass": verif.get("statut") == "PASS",
            "controle": str(verif.get("contrôle", ""))[:160],
            "aveu_pas_photorealiste": "PAS photoréaliste" in avoue}


def _voie_degradee(requete):
    """Repli honnête si le moteur 135M est indisponible : le chemin
    d'acquisition déterministe seul (intention → enrichir → synthèse).
    Le mode « dégradé » est signalé dans la matrice finale."""
    from pipeline.adc import intent
    from pipeline.acquisition import engine as acq_engine
    a = intent.analyze(requete)
    a["requete"] = requete
    acq = acq_engine.enrichir(requete, a, [], online=False)
    return {"reponse": acq["synthese"], "chunks": acq["chunks"],
            "qualite": {"verdict": "degrade_acquisition_seule"},
            "acquisition": acq, "duree_s": None}


def criteres_s10():
    """S10 (vision réelle) : lit data/results/vis_top5.json copié à la
    livraison du kernel gen3ia-vision-coco (val2017, 80 classes, CNN
    from scratch). PASS si top-5 >= 0,35 avec contrôles de cohérence
    (0 <= top1 <= top5 <= 1, images_vues > 0). Fichier absent → ÉCHEC
    assumé (kernel pas encore livré)."""
    chemin = os.path.join(RACINE, "data", "results", "vis_top5.json")
    c = {"checkpoint_vision": False, "top5_exige": False,
         "coherence_metrics": False, "chemin": None}
    if os.path.exists(chemin):
        d = json.load(open(chemin))
        t1 = float(d.get("top1", -1))
        t5 = float(d.get("top5", -1))
        vue = int(d.get("images_vues", 0))
        c["chemin"] = chemin
        c["checkpoint_vision"] = vue > 0
        c["top5_exige"] = t5 >= 0.35
        c["coherence_metrics"] = 0.0 <= t1 <= t5 <= 1.0
    return c


def _passer_sonde(s):
    """Exécute la sonde par le chemin COMPLET (orchestrateur) ; si le moteur
    est indisponible, bascule en mode dégradé (acquisition déterministe)."""
    global MODE
    if s["id"] == "S10":
        # S10 ne passe pas par le pipeline : elle juge les metrics du
        # kernel vision (via criteres_s10)
        return {"reponse": "",
                "acquisition": {"outils": []},
                "qualite": {"verdict": "hors-pipeline (metrics kernel vision)"}}, MODE
    try:
        from pipeline.unifie import orchestrator
        return orchestrator.repondre(s["requete"], online=False, max_new=220), \
            MODE
    except Exception as e:
        if MODE == "complet":
            MODE = "degrade"
        print(f"  (moteur 135M indisponible : {type(e).__name__} → voie "
              f"déterministe seule)", flush=True)
        return _voie_degradee(s["requete"]), MODE


MODE = "complet"  # mis à « degrade » dès qu'un appel orchestrateur échoue


def main():
    resultats = []
    for s in SONDES:
        print(f"\n=== {s['id']} — {s['nom']} ===", flush=True)
        print(f"requête : {s['requete'][:70]}…", flush=True)
        res, _ = _passer_sonde(s)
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
            verdict = ("PASS" if c["fichier_gif_valide"]
                       and c["verification"] == "PASS" else "ÉCHEC")
        elif s["id"] == "S6":
            c = criteres_s6(res, outils)
            verdict = ("PASS" if c["fichier_png_valide"]
                       and c["verification_pass"]
                       and c["nb_valeurs_tracees"] == 5
                       and c["aveu_present"] else "ÉCHEC")
        elif s["id"] == "S7":
            c = criteres_s7(res, outils)
            verdict = ("PASS" if c["fichier_csv_valide"]
                       and c["relecture_5_valeurs"]
                       and c["verification_pass"]
                       and c["aveu_present"] else "ÉCHEC")
        elif s["id"] == "S8":
            c = criteres_s8(res, outils)
            verdict = ("PASS" if c["fichier_png_valide"]
                       and c["verification_pass"] and c["texte_present"]
                       and c["glyphes_dessines_egaux"]
                       and c["aveu_deterministe"] else "ÉCHEC")
        elif s["id"] == "S9":
            c = criteres_s9(res, outils)
            verdict = ("PASS" if c["fichier_gif_valide"]
                       and c["cadres_24_attendus"]
                       and c["verification_pass"] and c["objet_sphere"]
                       and c["facettes_rendues_egaux"]
                       and c["aveu_pas_photorealiste"] else "ÉCHEC")
        elif s["id"] == "S10":
            c = criteres_s10()
            verdict = ("PASS" if c["checkpoint_vision"] and c["top5_exige"]
                       and c["coherence_metrics"] else "ÉCHEC")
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
        detail = json.dumps({k: v for k, v in c.items()
                             if k not in ("elements", "valeurs",
                                          "valeurs_relues")},
                            ensure_ascii=False)[:200]
        print(f"→ verdict {s['id']} : {verdict} | critères : {detail}",
              flush=True)

    n_attendu = len(SONDES)  # matrice durcie : 10 exigences
    atteints = [r["id"] for r in resultats if r["verdict"] == "PASS"]
    non_atteints = [r["id"] for r in resultats if r["verdict"] != "PASS"]
    decision = (f"CLÔTURE AUTORISÉE — les {n_attendu} exigences sont atteintes"
                if len(atteints) == n_attendu else
                f"CLÔTURE REFUSÉE — exigences non atteintes : "
                f"{', '.join(non_atteints)} (règle durcie : clôturer si et "
                f"seulement si les {n_attendu} sont PASS)")
    os.makedirs(os.path.join(RACINE, "data", "results"), exist_ok=True)
    sortie = {"date": str(date.today()), "mode": MODE, "sondes": resultats,
              "pass_count": len(atteints), "total_exigences": n_attendu,
              "decision_cloture": decision,
              "note_architecture": "S3/S4 exigent des modèles multimodaux "
                                   "(diffusion / TTS neuronal) absents de "
                                   "l'architecture texte de gen3 ; les "
                                   "outils déterministes produisent des "
                                   "illustrations / une voix mécanique en "
                                   "l'annexant explicitement. S6/S7 "
                                   "s'appuient sur les compétences "
                                   "créatives déterministes (PIL / CSV) "
                                   "avec boucle d'auto-vérification. S8/S9 "
                                   "s'appuient sur les compétences "
                                   "avancées déterministes "
                                   "(tools_avances : affiche PNG "
                                   "typographique avec comptage de "
                                   "glyphes, rendu 3D GIF maillage + "
                                   "ombrage par normales) — stylisés, "
                                   "jamais annoncés photoréalistes. S10 juge les metrics du "
                                   "kernel vision gen3ia-vision-coco "
                                   "(top-5 >= 0,35 sur val2017, from "
                                   "scratch) — absent → ÉCHEC assumé."}
    with open(os.path.join(RACINE, "data", "results", "sondes_c4.json"),
              "w", encoding="utf-8") as f:
        json.dump(sortie, f, ensure_ascii=False, indent=2)
    print(f"\n{'=' * 60}\nMATRICE CYCLE 4 ({n_attendu} exigences, mode "
          f"{MODE}) :")
    for r in resultats:
        fich = (f"{r['fichier']} ({r['taille_octets']} o)"
                if r["fichier"] else "—")
        print(f"  {r['id']}  {r['verdict']:6s}  {fich}")
    print(f"\n{len(atteints)}/{n_attendu} exigences PASS → {decision}")


if __name__ == "__main__":
    main()
