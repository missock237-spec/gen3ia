"""Tests gouverneur d'énergie gen3 vidéo-ciné."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from gen3_video_cine.gouverneur_energie import GouverneurEnergie, MODES, mode_depuis


def test_trois_modes_energie_definis():
    assert set(MODES) == {"eco", "standard", "premium"}
    assert MODES["eco"].pas_inference <= MODES["standard"].pas_inference <= MODES["premium"].pas_inference


def test_mode_inconnu_refus_propre():
    with pytest.raises(ValueError, match="Mode d'énergie inconnu"):
        mode_depuis("ultra")


def test_etapes_mesurees_et_rapport_energie_ecrit(tmp_path):
    import time

    gouverneur = GouverneurEnergie(mode_depuis("eco"), watts=45)
    with gouverneur.etape("essai-a"):
        time.sleep(0.02)
    with gouverneur.etape("essai-b"):
        time.sleep(0.01)
    rapport = gouverneur.rapport(tmp_path)
    assert (tmp_path / "energie.json").is_file()
    assert rapport["secondes_total"] > 0
    assert rapport["watt_heures_estimees"] > 0
    assert [e["nom"] for e in rapport["etapes"]] == ["essai-a", "essai-b"]
    assert rapport["puissance_serveur_watts"] == 45


def test_charger_modele_est_un_contexte_avec_gc(tmp_path):
    gouverneur = GouverneurEnergie(mode_depuis("eco"))
    with gouverneur.charger_modele("modele-test", "famille"):
        pass  # à la sortie : gc.collect() forcé (un seul modèle en RAM à la fois)
    assert gouverneur.pic_rss_mib >= 0
