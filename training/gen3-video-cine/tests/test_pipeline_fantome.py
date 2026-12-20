"""Test pipeline bout-en-bout en mode FANTÔME (ffmpeg RÉEL, HF simulé).

Ce test prouve l'ORCHESTRATION complète : storyboard → 2 keyframes →
animation minterpolate (ffmpeg RÉEL) → composition personnages (ffmpeg RÉEL)
→ voix (fantôme) → mixage (ffmpeg RÉEL) → fondus xfade (ffmpeg RÉEL) →
assemblage final + cap 90 s + énergie.json.

Les keyframes fantômes produisent de VRAIS PNG (via ffmpeg lavfi) ; la voix
fantôme produit un VRAI WAV (sine ffmpeg). Seules les inférences HF sont
remplacées — la preuve d'inférence HF réelle est faite séparément (démo
`demarrage_reel.py` + `test_mode_eco_reel` sur machine à modèles).
"""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from gen3_video_cine.pipeline import produire_cinematique
from gen3_video_cine.gouverneur_energie import mode_depuis

BRIEF = {
    "titre": "Essai orchestration",
    "theme": "un renard traverse une forêt brumeuse à l'aube",
    "duree": 5,
    "style": "forêt de pins, brume",
    "personnages": [
        {"nom": "Rusty", "genre": "homme", "espece": "canin", "description": "renard roux vif"},
    ],
    "scenes": [
        {"duree": 3.0, "action": "le renard surgit des fougères",
         "dialogue": [{"personnage": "Rusty", "texte": "Je sens une présence.", "voix_off": False}]},
        {"duree": 2.0, "action": "il s'arrête face à la lumière",
         "dialogue": [{"personnage": "narrateur", "texte": "L'aube le regarde aussi.", "voix_off": True}]},
    ],
}


def _png_fantome(prompt: str, graine: int, mode, sortie: Path, gouverneur) -> Path:
    """Keyframe fantôme : VRAI PNG coloré, teinte dépendant de la graine."""
    import colorsys
    import subprocess

    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)
    r, g, b = colorsys.hsv_to_rgb((graine % 360) / 360.0, 0.7, 0.6)
    couleur = f"0x{int(r*255):02x}{int(g*255):02x}{int(b*255):02x}"
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
         "-f", "lavfi", "-i", f"color=c={couleur}:s=320x180:d=1",
         "-frames:v", "1", str(sortie)],
        check=True, capture_output=True,
    )
    return sortie


def _wav_fantome(monkeypatch):
    """Remplace la TTS HF par un VRAI WAV (sine ffmpeg) — durée ~1 s."""
    from gen3_video_cine import audio

    def synthese_fantome(texte, profil, sortie, gouverneur, modele="faux"):
        import subprocess

        sortie = Path(sortie)
        sortie.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
             "-f", "lavfi", "-i", f"sine=frequency={220 if profil.genre == 'homme' else 440}:duration=1",
             "-ar", "16000", str(sortie)],
            check=True, capture_output=True,
        )
        return sortie

    monkeypatch.setattr(audio, "synthetiser_voix", synthese_fantome)
    return synthese_fantome


def test_pipeline_bout_en_bout_fantome(tmp_path, monkeypatch):
    _wav_fantome(monkeypatch)
    resultat = produire_cinematique(BRIEF, tmp_path / "sortie", mode="eco", generateur_keyframe=_png_fantome)

    video = Path(resultat["video"])
    assert video.is_file() and video.stat().st_size > 0
    controle = resultat["controle"]
    assert controle["video"] == "h264"
    assert controle["audio"] == "aac"
    assert controle["duree_s"] <= 90.5          # cap 1 min 30
    assert controle["duree_s"] >= 3.0           # la timeline existe
    assert (tmp_path / "sortie" / "energie.json").is_file()
    assert (tmp_path / "sortie" / "storyboard.json").is_file()
    etapes = {e["nom"] for e in resultat["energie"]["etapes"]}
    assert "assemblage-final" in etapes
    assert "mixage-audio" in etapes


def test_cap_duree_est_respecte_partout(tmp_path, monkeypatch):
    """Le gouverneur refuse un brief de 91 s AVANT toute génération."""
    from gen3_video_cine.pipeline import produire_cinematique as produire

    with pytest.raises(ValueError, match="90"):
        produire(dict(BRIEF, duree=91), tmp_path, mode="eco", generateur_keyframe=_png_fantome)
    # Aucun fichier généré (refus AVANT le travail — économie d'énergie par construction)
    assert not any(tmp_path.glob("**/*.mp4"))
