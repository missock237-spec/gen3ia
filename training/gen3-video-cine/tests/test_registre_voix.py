"""Tests registre de voix gen3 vidéo-ciné — genre × espèce."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from gen3_video_cine.registre_voix import chaine_filtres, profil_voix, ESPECES, GENRES


def test_matrice_complete_genre_espece_produit_un_profil():
    for genre in GENRES:
        for espece in ESPECES:
            profil = profil_voix("P", genre, espece)
            assert profil.pitch > 0
            assert profil.tempo > 0


def test_homme_plus_grave_que_femme_meme_espece():
    homme = profil_voix("Marc", "homme", "humain")
    femme = profil_voix("Lena", "femme", "humain")
    assert homme.pitch < 1.0 < femme.pitch


def test_especes_distinctes_par_pitch():
    pitches = {espece: profil_voix("P", "femme", espece).pitch for espece in ESPECES}
    assert len(set(pitches.values())) == len(ESPECES)  # chaque espèce une voix distincte


def test_oiseau_a_un_vibrato_et_dragon_un_echo():
    assert "vibrato" in chaine_filtres(profil_voix("Piou", "femme", "oiseau"))
    assert "aecho" in chaine_filtres(profil_voix("Drako", "homme", "dragon"))
    assert "aecho" in chaine_filtres(profil_voix("R2", "homme", "robot"))


def test_chaine_filtres_ordonnee_pitch_vitesse_effets_limiteur():
    chaine = chaine_filtres(profil_voix("Kito", "homme", "felin"))
    morceaux = chaine.split(",")
    assert morceaux[0].startswith("asetrate=")
    assert morceaux[1].startswith("aresample=")
    assert morceaux[2].startswith("atempo=")
    assert morceaux[-1].startswith("alimiter=")


def test_genre_ou_espece_inconnu_refus_propre():
    with pytest.raises(ValueError, match="Genre"):
        profil_voix("X", "neutre", "humain")
    with pytest.raises(ValueError, match="Espèce"):
        profil_voix("X", "homme", "licorne")
