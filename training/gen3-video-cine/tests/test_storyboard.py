"""Tests storyboard gen3 vidéo-ciné (logique pure)."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from gen3_video_cine.storyboard import construire_storyboard

from gen3_video_cine.gouverneur_energie import CAP_SECONDES


BRIEF_VALIDE = {
    "titre": "Le lionceau curieux",
    "theme": "un lionceau découvre la savane au lever du soleil",
    "duree": 12,
    "style": "savane africaine, herbes dorées",
    "mode": "standard",
    "personnages": [
        {"nom": "Kito", "genre": "homme", "espece": "felin", "description": "lionceau roux aux yeux ambrés"},
        {"nom": "Sara", "genre": "femme", "espece": "humain", "description": "photographe animalière en treillis kaki"},
    ],
}


def test_cap_90_secondes_refuse_au_dela():
    brief = dict(BRIEF_VALIDE, duree=91)
    with pytest.raises(ValueError, match="90"):
        construire_storyboard(brief)


def test_limite_exacte_90_acceptee():
    brief = dict(BRIEF_VALIDE, duree=90)
    sb = construire_storyboard(brief)
    assert sb.duree_totale <= CAP_SECONDES


def test_decoupage_automatique_respecte_10s_par_scene():
    sb = construire_storyboard(BRIEF_VALIDE)  # 12 s → 2 scènes de 6 s
    assert len(sb.scenes) == 2
    assert all(s.duree <= 10.0 for s in sb.scenes)
    assert sb.duree_totale == pytest.approx(12.0, abs=0.2)


def test_dialogue_personnage_non_declare_refuse():
    brief = dict(BRIEF_VALIDE, scenes=[
        {"duree": 6, "action": "rencontre", "dialogue": [{"personnage": "Fantome", "texte": "bonjour"}]},
        {"duree": 6, "action": "départ"},
    ])
    with pytest.raises(ValueError, match="Fantome"):
        construire_storyboard(brief)


def test_seed_personnage_stable_et_distincte():
    sb = construire_storyboard(BRIEF_VALIDE)
    kito = sb.personnage_par_nom("Kito")
    sara = sb.personnage_par_nom("Sara")
    assert kito.graine == kito.graine  # stable
    assert kito.graine != sara.graine  # distincte → visages différents


def test_prompts_photorealistes_contiennent_personnages_et_style():
    sb = construire_storyboard(BRIEF_VALIDE)
    prompt = sb.prompt_scene(sb.scenes[0], sb.scenes[0].plan_debut)
    assert "lionceau roux" in prompt
    assert "photorealistic" in prompt


def test_brief_sans_theme_ni_scenes_refuse():
    with pytest.raises(ValueError, match="rien à raconter"):
        construire_storyboard({"titre": "vide", "duree": 10})
