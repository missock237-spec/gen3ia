#!/usr/bin/env python3
"""Tests du cycle 7 — boucle ReAct déterministe + session multi-tours.
Exécution directe :

    python3 tests/test_react.py

Scénarios couverts (contraintes de la commande) :
  T1  plan ReAct détecté (≥ 3 étapes) sur « Calcule 12×18 puis trace un
      graphe … et prépare un tableau CSV des mêmes valeurs » → exécution,
      tous verdicts PASS, fichiers réels re-vérifiés indépendamment
  T2  échec simulé (vérification PNG forcée KO) → 2 boucles de révision →
      aveu final explicite, étape suivante continue (contrat d'honnêteté)
  T3  demande simple « quel temps à Paris » → plan VIDE, chemin court,
      latence mesurée < seuil (référence ~11,6 s à préserver)
  T4  SessionReact 4 tours dont une référence « les valeurs précédentes » →
      le résumé progressif contient les valeurs du tour 1
  T5  non-régression : tests/test_acquisition.py reste 35/35 et
      tests/sondes_c4.py reste ≥ 5/7 (sous-processus réels)

Mode moteur : si le moteur 135M est chargable (torch/transformers + HF), le
chemin court complet est testé ; sinon les voies déterministes seules sont
testées et le mode « dégrade » est signalé (comme dans sondes_c4.py)."""
import os
import re
import shutil
import subprocess
import sys
import time

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, RACINE)

from pipeline.acquisition import verify
from pipeline.unifie import react
from pipeline.unifie.session import SessionReact

MODE = "degrade"          # mis à « complet » si le moteur 135M se charge
SEUIL_CHEMIN_COURT = 6.0  # s (voie déterministe seule)
RESULTATS = []


def check(nom, cond, info=""):
    RESULTATS.append((nom, bool(cond)))
    print(f"{'PASS' if cond else 'FAIL'} — {nom}"
          + (f"  [{info}]" if info and not cond else ""))


def prechauffer_moteur():
    """Charge le moteur 135M si possible (mode complet) — sinon mode
    dégradé assumé : seules les voies déterministes sont testées."""
    global MODE, SEUIL_CHEMIN_COURT
    try:
        from pipeline.adc import engine
        t0 = time.time()
        engine._load()
        MODE = "complet"
        SEUIL_CHEMIN_COURT = 15.0  # référence ~11,6 s + marge
        print(f"[mode {MODE}] moteur 135M chargé en {time.time() - t0:.1f} s")
    except Exception as e:
        print(f"[mode {MODE}] moteur 135M indisponible "
              f"({type(e).__name__}) → voies déterministes seules")


def t1_plan_multi_etapes():
    demande = ("Calcule 12×18 puis trace un graphe avec les valeurs 3 7 11 "
               "et prépare un tableau CSV des mêmes valeurs")
    plan = react.planifier(demande)
    check("T1 plan détecté : ≥ 3 étapes", len(plan) >= 3,
          f"{len(plan)} étapes : {[(e['id'], e['type']) for e in plan]}")
    types = [e["type"] for e in plan]
    check("T1 étapes attendues (calcul + graphe + tableau)",
          {"calcul", "graphe", "tableau"} <= set(types), str(types))
    res = react.executer_plan(plan, {"online": False})
    check("T1 tous verdicts PASS", res["verdict_global"] == "PASS"
          and res["nb_echecs"] == 0, res["verdict_global"])
    check("T1 contre-épreuve arithmétique 12×18 = 216",
          "216" in react.synthese(res))
    fichiers = res["fichiers"]
    check("T1 fichiers réels produits (≥ 2)", len(fichiers) >= 2,
          str(fichiers))
    # re-vérification INDÉPENDANTE par le test lui-même (contrôle du contrôle)
    png = next((f for f in fichiers if f.endswith(".png")), "")
    csv = next((f for f in fichiers if f.endswith(".csv")), "")
    ok_png, info_png = verify.verifier_production(png, "png") if png \
        else (False, {})
    check("T1 PNG re-vérifié indépendamment", ok_png, str(info_png))
    ok_csv, info_csv = verify.verifier_production(csv, "csv", attendu=3) \
        if csv else (False, {})
    check("T1 CSV re-vérifié indépendamment (3 valeurs)", ok_csv, str(info_csv))
    if csv and os.path.exists(csv):
        contenu = open(csv, encoding="utf-8").read()
        check("T1 CSV porte les valeurs 3 7 11",
              all(x in contenu for x in ("3", "7", "11")), contenu[:60])
    return res


def t2_echec_simule():
    demande = ("Trace un graphe du revenu avec les valeurs 5 10 15 et "
               "prépare un tableau CSV des mêmes valeurs")
    plan = react.planifier(demande)
    orig = verify.verifier_production

    def verification_ko(chemin, type, attendu=None):
        if type == "png":  # échec FORCÉ sur les productions PNG seulement
            return False, {"statut": "ÉCHEC",
                           "motif": "vérification forcée KO (simulation T2)",
                           "contrôle": "simulation d'échec"}
        return orig(chemin, type, attendu)

    verify.verifier_production = verification_ko
    try:
        res = react.executer_plan(plan, {"online": False})
    finally:
        verify.verifier_production = orig
    graphe = next((e for e in res["etapes"] if e["type"] == "graphe"), {})
    tableau = next((e for e in res["etapes"] if e["type"] == "tableau"), {})
    check("T2 étape en échec après EXACTEMENT 2 boucles de révision",
          graphe.get("verdict") == "ÉCHEC" and graphe.get("revisions") == 2,
          f"verdict={graphe.get('verdict')} révisions={graphe.get('revisions')}")
    check("T2 aveu explicite sur l'étape défaillante",
          bool(graphe.get("aveu")) and "échec" in graphe["aveu"]
          and "aucun résultat non vérifié" in graphe["aveu"],
          str(graphe.get("aveu"))[:120])
    check("T2 aucune production invalide annoncée (fichier jeté)",
          not any(f.endswith(".png") for f in res["fichiers"]),
          str(res["fichiers"]))
    check("T2 les étapes suivantes CONTINUENT (tableau exécuté)",
          tableau.get("verdict") in ("PASS", "ÉCHEC")
          and len(res["etapes"]) == 2, str(tableau.get("verdict")))
    synthese = react.synthese(res)
    check("T2 synthèse : échecs assumés listés + verdicts cités",
          "Échecs assumés" in synthese and "ÉCHEC" in synthese
          and "PASS" in synthese, synthese[-160:])


def t3_chemin_court():
    demande = "quel temps fait-il à Paris ?"
    t0 = time.time()
    plan = react.planifier(demande)
    planif_s = time.time() - t0
    check("T3 plan VIDE sur demande simple", plan == [], str(plan))
    check("T3 planification négligeable (< 10 ms)",
          planif_s < 0.01, f"{planif_s * 1000:.2f} ms")
    session = SessionReact(online=False)
    t1 = time.time()
    reponse = session.traiter(demande)
    latence = time.time() - t1
    mode_tour = session.dernier_resultat["mode"]
    check("T3 chemin court emprunté (pas de ReAct)",
          mode_tour != "react", mode_tour)
    check("T3 réponse non vide", bool(reponse.strip()))
    check(f"T3 latence chemin court < {SEUIL_CHEMIN_COURT} s "
          f"(mode {MODE}) — mesuré {latence:.1f} s",
          latence < SEUIL_CHEMIN_COURT, f"{latence:.2f} s")
    # référence directe du chemin court historique (latence avant/après)
    try:
        from pipeline.unifie import orchestrator
        t2 = time.time()
        orchestrator.repondre(demande, online=False)
        print(f"[T3] latence orchestrator.repondre (chemin court, mode "
              f"{MODE}) : {time.time() - t2:.1f} s — référence mission "
              f"~11,6 s")
    except Exception as e:
        print(f"[T3] orchestrator indisponible ({type(e).__name__}) — voie "
              f"déterministe seule mesurée ci-dessus")


def t4_session_4_tours():
    session = SessionReact(online=False)
    r1 = session.traiter("Calcule 9×7 puis prépare un tableau CSV avec les "
                         "valeurs 4 8 15")
    check("T4 tour 1 : plan ReAct multi-étapes",
          session.dernier_resultat["mode"] == "react",
          session.dernier_resultat["mode"])
    check("T4 tour 1 : fichiers produits et vérifiés",
          len(session.dernier_resultat["fichiers"]) >= 1
          and "63" in r1, str(session.dernier_resultat["fichiers"]))
    session.traiter("Quel temps fait-il à Paris ?")
    session.traiter("Convertis 2 km en mètres")
    check("T4 4 tours attendus (3 à ce stade)", len(session.echanges) == 3,
          str(len(session.echanges)))
    resume = session.resume_progressif()
    check("T4 résumé contient les VALEURS DU TOUR 1 (4, 8, 15)",
          "4, 8, 15" in resume["resume"], resume["resume"][:220])
    check("T4 résumé contient le résultat clé du tour 1 (63)",
          "63" in resume["resume"], resume["resume"][:220])
    check("T4 dernier échange conservé complet",
          resume["dernier"] is not None
          and resume["dernier"]["tour"] == 3, str(resume["dernier"])[:80])
    check("T4 historique de messages tenu",
          len(session.historique) == 6, str(len(session.historique)))
    r4 = session.traiter("Trace un graphe avec les valeurs précédentes")
    check("T4 tour 4 : 4 échanges enchaînés", len(session.echanges) == 4,
          str(len(session.echanges)))
    graphe = next((o for o in session.dernier_resultat["outils"]
                   if o.get("id") == "graphe"), None)
    check("T4 anaphore « valeurs précédentes » résolue → graphe 3 valeurs",
          graphe is not None and graphe.get("valeurs") == [4.0, 8.0, 15.0],
          str(graphe.get("valeurs") if graphe else None))
    check("T4 fichier graphe du tour 4 réel",
          graphe and os.path.exists(graphe.get("chemin", "x"))
          and verify.verifier_production(graphe["chemin"], "png")[0],
          str(graphe.get("chemin") if graphe else None))


def t5_non_regression():
    # --- tests d'acquisition (35 attendus) ---
    p1 = subprocess.run([sys.executable, os.path.join(RACINE, "tests",
                                                      "test_acquisition.py")],
                        capture_output=True, text=True, timeout=480,
                        cwd=RACINE)
    m1 = re.search(r"(\d+)/(\d+)\s*\n?tests PASS", p1.stdout) or \
        re.search(r"(\d+)/(\d+) tests PASS", p1.stdout)
    check("T5 tests/test_acquisition.py reste 35/35",
          p1.returncode == 0 and m1 and (m1.group(1), m1.group(2))
          == ("35", "35"),
          (p1.stdout[-200:] if p1.returncode else str(m1)))
    # --- sondes c4 (≥ 5/7 attendu, mode réel) ---
    p2 = subprocess.run([sys.executable, os.path.join(RACINE, "tests",
                                                      "sondes_c4.py")],
                        capture_output=True, text=True, timeout=570,
                        cwd=RACINE)
    m2 = re.search(r"(\d+)/7 exigences PASS", p2.stdout)
    check("T5 tests/sondes_c4.py reste ≥ 5/7 (matrice inchangée)",
          p2.returncode == 0 and m2 and int(m2.group(1)) >= 5,
          (m2.group(0) if m2 else p2.stdout[-300:]))
    mode_sondes = re.search(r"mode (\w+)", p2.stdout)
    print(f"[T5] sondes : {m2.group(0) if m2 else '?'} (mode "
          f"{mode_sondes.group(1) if mode_sondes else '?'})")


def main():
    prechauffer_moteur()
    t1_plan_multi_etapes()
    t2_echec_simule()
    t3_chemin_court()
    t4_session_4_tours()
    t5_non_regression()
    echecs = [n for n, ok in RESULTATS if not ok]
    print(f"\n{'=' * 60}\n{len(RESULTATS) - len(echecs)}/{len(RESULTATS)} "
          f"tests PASS — mode moteur : {MODE}")
    if echecs:
        print("ÉCHECS : " + ", ".join(echecs))
        sys.exit(1)


if __name__ == "__main__":
    main()
