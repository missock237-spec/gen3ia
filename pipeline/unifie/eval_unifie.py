"""GEN3-UNI — Suite d'évaluations unifiée (comble la faiblesse n°4 des deux
audits : aucune mesure standard). 3 cas : en ligne temps réel, hors-ligne,
en ligne avec héritage de la mémoire acquise. Mesure latence, citations,
couverture du domaine, verdict qualité et croissance de la mémoire."""
import json
import os
import time
from datetime import datetime

from pipeline.unifie import bus as bus_mod
from pipeline.unifie import orchestrator

CASES = [
    {"q": "Quelles sont les dernières avancées sur les batteries "
          "sodium-ion ?", "online": True,
     "label": "en ligne — temps réel + datasets"},
    {"q": "Comment lancer un entraînement SFT LoRA avec le corpus c1 ?",
     "online": False, "label": "hors-ligne — canaux locaux seulement"},
    {"q": "Quels chiffres récents peut-on citer sur les batteries "
          "sodium-ion ?", "online": True,
     "label": "en ligne — hérite de la mémoire acquise"},
]


def run(cfg=None):
    cfg = cfg or bus_mod.load_config()
    t0 = time.time()
    rows = []
    for case in CASES:
        r = orchestrator.repondre(case["q"], online=case["online"],
                                  max_new=cfg["budgets"]["max_new"], cfg=cfg)
        row = {"cas": case["label"], "requete": case["q"],
               "latence_s": r["duree_s"],
               "verdict": r["qualite"]["verdict"],
               "citations": r["qualite"]["checks"]["citations"],
               "couverture": r["qualite"]["checks"]["couverture_domaine"],
               "docs_indexes": r["stats"]["docs_indexes"]}
        rows.append(row)
        print(f"[eval] {row['cas']} | {row['latence_s']} s | "
              f"verdict={row['verdict']} | citations={row['citations']} | "
              f"couverture={row['couverture']} | "
              f"mémoire={row['docs_indexes']} docs", flush=True)

    resume = {
        "date": datetime.now().isoformat(timespec="seconds"),
        "duree_totale_s": round(time.time() - t0, 1),
        "latence_moyenne_s": round(sum(r["latence_s"] for r in rows)
                                   / len(rows), 1),
        "verdicts": {v: sum(1 for r in rows if r["verdict"] == v)
                     for v in ("ok", "repli")},
        "memoire_avant": rows[0]["docs_indexes"],
        "memoire_apres": rows[-1]["docs_indexes"],
        "cases": rows,
    }
    logd = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                        "..", "..", "data", "logs")
    os.makedirs(logd, exist_ok=True)
    path = os.path.join(
        logd, f"eval_unifie_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(resume, f, ensure_ascii=False, indent=2)
    print(f"\n[résumé] latence moyenne {resume['latence_moyenne_s']} s | "
          f"verdicts {resume['verdicts']} | mémoire "
          f"{resume['memoire_avant']}→{resume['memoire_apres']} docs | "
          f"total {resume['duree_totale_s']} s")
    print(f"rapport: {path}")
    return resume
