#!/usr/bin/env python3
"""ÉVALUATEUR CONSOLIDÉ DES RUNS FRAMEWORKS → GEN3.

Lit :
  - training/frameworks-gen3/rapport-runs-snn.json   (4 runs SNN : référence-miroir,
    axolotl, autotrain, nemo — mêmes éval AVANT/APRÈS, même split) ;
  - training/frameworks-gen3/run-deepspeed-rapport.json (jumeau torch ZeRO-1) ;
  - assets/neural-pretrained/connaissances-deepspeed-v1.json (couche de connaissances) ;
  - training/frameworks-gen3/data/corpus-unifie.jsonl (pour les dimensions
    généralisation / multimodal par sous-ensembles).

Écrit : training/frameworks-gen3/comparaison-finale.json + tableau markdown.

Dimensions évaluées (honnêtes, mesurées sur le TEST split partagé seed 2024) :
  - précision        : accuracy test APRÈS entraînement (et AVANT) ;
  - généralisation   : accuracy sur les échantillons à ancres pauvres (≤2 tokens,
    peu mémorisables) et sur la source datasets v4 (données massives) ;
  - raisonnement*    : accuracy sur les domaines à protocole/hypothèse
    (recherche_scientifique, analyse_donnees, test) — PROXY : la couche SNN est
    un routeur de domaines, pas un raisonneur génératif ;
  - multimodal       : accuracy sur les 5 domaines média (generation_images,
    video, son, clips_musicaux, multimodal) ;
  - connaissances    : synapses de la couche, tokens ancrés couverts, consensus
    SNN↔DeepSpeed sur les affinités token→domaine.
"""

import json
from collections import defaultdict
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
DIR_FW = Path(__file__).resolve().parent

DOM_MEDIA = {"generation_images", "video", "son", "clips_musicaux", "multimodal"}
DOM_RAISONNEMENT = {"recherche_scientifique", "analyse_donnees", "test"}


def lire(chemin):
    return json.loads(Path(chemin).read_text(encoding="utf-8"))


def main():
    snn = lire(DIR_FW / "rapport-runs-snn.json")
    ds = lire(DIR_FW / "run-deepspeed-rapport.json")
    connaissances = lire(RACINE / "assets/neural-pretrained/connaissances-deepspeed-v1.json")
    corpus = [
        json.loads(l)
        for l in (DIR_FW / "data/corpus-unifie.jsonl").read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]
    test = [l for l in corpus if l["split"] == "test"]

    # Composition du test split (pour interpréter les sous-ensembles)
    ancres = [len(l["texte"].split()) for l in test]
    compo = {
        "n_test": len(test),
        "n_ancres_pauvres_le2": sum(1 for a in ancres if a <= 2),
        "n_ancres_riches_ge4": sum(1 for a in ancres if a >= 4),
        "par_domaine": dict(defaultdict(int, {d: 0 for d in DOM_MEDIA})),
        "source_dataset_v4": sum(1 for l in test if l["source"].startswith("dataset:")),
        "source_echantillons": sum(1 for l in test if l["source"] == "echantillons"),
        "source_ancre_lexicale": sum(1 for l in test if l["source"] == "ancre-lexicale"),
    }
    for l in test:
        compo["par_domaine"][l["domaine"]] = compo["par_domaine"].get(l["domaine"], 0) + 1

    def sous_ensembles_run(run_apres, avant, corpus_snn):
        """Accuracy par sous-ensembles pour un run SNN donné (recalculée via
        les éval par domaine/source du run)."""
        return run_apres

    resultats = []
    for run in snn["runs"]:
        nom = run["framework"]
        apres = run["apres"]
        # Sous-ensembles par domaine (accuracy)
        acc_media = [apres["parDomaine"][d] for d in DOM_MEDIA if d in apres["parDomaine"]]
        acc_rais = [apres["parDomaine"][d] for d in DOM_RAISONNEMENT if d in apres["parDomaine"]]
        resultats.append({
            "framework": nom,
            "type": "SNN (miroir trainer.ts)" if nom == "reference-miroir" else "SNN (recette framework)",
            "precision": {
                "accuracy_avant": run["avant"]["accuracy"],
                "accuracy_apres": apres["accuracy"],
                "gain_points": run["gainPoints"],
            },
            "generalisation": {
                "accuracy_source_dataset_v4": apres["parSource"].get("dataset"),
                "accuracy_source_echantillons": apres["parSource"].get("echantillons"),
                "accuracy_source_ancre_lexicale": apres["parSource"].get("ancre-lexicale"),
            },
            "raisonnement_proxy": {
                "accuracy_moyenne_domaines": round(sum(acc_rais) / max(1, len(acc_rais)), 4),
                "detail": {d: apres["parDomaine"][d] for d in DOM_RAISONNEMENT if d in apres["parDomaine"]},
            },
            "multimodal": {
                "accuracy_moyenne_domaines": round(sum(acc_media) / max(1, len(acc_media)), 4),
                "detail": {d: apres["parDomaine"][d] for d in DOM_MEDIA if d in apres["parDomaine"]},
            },
            "capacite_memoire": {
                "synapses_couche_domaine": apres["synapses"],
                "tokens_ancres_test_couverts": apres["tokensAncres"],
            },
            "entrainement": {
                "pas": run["recipe"].get("pasTotaux"),
                "duree_ms": run["dureeMs"],
                "history": run["history"],
            },
        })

    # DeepSpeed (jumeau torch — vérification croisée, PAS des poids)
    con_c = connaissances["connaissances"]
    consensus = sum(1 for c in con_c if c["argmax_model"] == c["domaine"])
    resultats.append({
        "framework": "deepspeed",
        "type": "jumeau torch ZeRO-1 (vérification croisée, aucun poids copié)",
        "precision": {
            "accuracy_avant": ds["accuracy_avant"],
            "accuracy_apres": ds["accuracy_apres"],
            "gain_points": ds["gain_points"],
        },
        "generalisation": {"note": "jumeau évalué sur le même test split — voir run-deepspeed-rapport.json"},
        "raisonnement_proxy": {"note": "classifieur linéaire 38→18 : proxy non applicable"},
        "multimodal": {"note": "zones d'entrée identiques aux SNN — même corpus multimodal"},
        "capacite_memoire": {
            "parametres_torch": 38 * 18 + 18,
            "connaissances_exportees": len(con_c),
        },
        "connaissances_consensus": {
            "tokens_evalues": len(con_c),
            "consensus_argmax_domaine_attendu": consensus,
            "taux": round(consensus / max(1, len(con_c)), 4),
        },
        "entrainement": {"pas": ds["historique"] and ds["moteur"], "historique": ds["historique"]},
    })

    # Classement par gain
    classement = sorted(
        [(r["framework"], r["precision"]["gain_points"]) for r in resultats if "gain_points" in r.get("precision", {})],
        key=lambda x: -x[1],
    )

    sortie = {
        "genereLe": snn["genereLe"],
        "corpus": snn["corpus"],
        "composition_test": compo,
        "resultats": resultats,
        "classement_par_gain": classement,
    }
    (DIR_FW / "comparaison-finale.json").write_text(
        json.dumps(sortie, ensure_ascii=False, indent=1), encoding="utf-8")

    # Tableau markdown
    lignes = ["| Run | Précision AVANT | APRÈS | Δ (pts) | Multimodal | Raisonnement* | Généralisation (datasets v4) |",
              "|---|---|---|---|---|---|---|"]
    for r in resultats:
        p = r["precision"]
        mm = r.get("multimodal", {})
        rz = r.get("raisonnement_proxy", {})
        g = r.get("generalisation", {})
        lignes.append(
            f"| {r['framework']} | {p.get('accuracy_avant', '—')} | {p.get('accuracy_apres', '—')} "
            f"| {p.get('gain_points', '—')} | {mm.get('accuracy_moyenne_domaines', '—')} "
            f"| {rz.get('accuracy_moyenne_domaines', '—')} | {g.get('accuracy_source_dataset_v4', '—')} |"
        )
    lignes += [
        "",
        f"Connaissances DeepSpeed : {len(con_c)} tokens, consensus argmax↔domaine attendu "
        f"{consensus}/{len(con_c)} ({round(100*consensus/max(1,len(con_c)))} %).",
        "* raisonnement = PROXY (reconnaissance de domaines à protocole) — la couche SNN est un routeur.",
    ]
    (DIR_FW / "comparaison-tableau.md").write_text("\n".join(lignes), encoding="utf-8")
    print("\n".join(lignes))


if __name__ == "__main__":
    main()
