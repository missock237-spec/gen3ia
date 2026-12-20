"""Personnages gen3 vidéo-ciné.

Exigence propriétaire : « créer des scènes en utilisant des personnages sur
les images qu'il crée ». Deux mécanismes :
  1. GROS PLANS : chaque personnage a une seed FIGÉE (hash de son nom) et une
     description verrouillée dans le prompt → le même visage d'un plan à
     l'autre (cohérence de personnage) ;
  2. COMPOSITION : pendant qu'un personnage parle, son gros plan est composé
     dans le coin du cadre (picture-in-picture, fenêtre active sur la plage
     de temps de son dialogue) — montage visible façon « réaction » cinéma.
"""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path

from .gouverneur_energie import GouverneurEnergie, ModeEnergie
from .keyframes import generer_keyframe
from .storyboard import Personnage, STYLE_PHOTOREALISTE


def prompt_gros_plan(personnage: Personnage, style: str) -> str:
    """Prompt de portrait cohérent (même seed + même description = même visage)."""
    return (
        f"{style}, cinematic character portrait, {personnage.description}, "
        f"close-up on face, expressive eyes, {STYLE_PHOTOREALISTE}"
    )


def gros_plan_personnage(
    personnage: Personnage,
    style: str,
    mode: ModeEnergie,
    sortie: Path,
    gouverneur: GouverneurEnergie,
    generateur=None,
) -> Path:
    """Portrait photoréaliste du personnage (seed figée = cohérence)."""
    faire = generateur or generer_keyframe
    return faire(
        prompt_gros_plan(personnage, style),
        personnage.graine,
        mode,
        Path(sortie),
        gouverneur,
    )


@dataclass(frozen=True)
class Superposition:
    """Un gros plan posé sur une scène : chemin, plage de temps, position."""
    chemin: Path
    debut: float
    fin: float
    coin: str = "bas-gauche"     # bas-gauche | bas-droite | haut-gauche | haut-droite
    largeur_pct: float = 0.28    # fraction de la largeur du cadre


def _sonder_scene(clip: Path) -> tuple[int, int, float]:
    resultat = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height:format=duration",
         "-of", "json", str(clip)],
        capture_output=True, text=True, check=True,
    )
    import json as _json

    donnees = _json.loads(resultat.stdout)
    flux = donnees.get("streams", [{}])[0]
    return (
        int(flux.get("width", 0)),
        int(flux.get("height", 0)),
        float(donnees.get("format", {}).get("duration", 1) or 1),
    )


def _position(coin: str, w: int, h: int, ow: int, oh: int) -> tuple[int, int]:
    marge = max(12, w // 24)
    x = marge if "gauche" in coin else w - ow - marge
    y = h - oh - marge if "bas" in coin else marge
    return max(x, 0), max(y, 0)


def composer_scene(clip_scene: Path, superpositions: list[Superposition], sortie: Path) -> Path:
    """Compose les gros plans de personnages DANS la scène (fenêtres actives).

    Exigence d'énergie : UNE seule passe ffmpeg d'encodage ; chaque gros plan
    est une image fixe bouclée sur la durée de la scène (aucun flux infini),
    composée uniquement pendant la fenêtre `enable` du dialogue.
    """
    if not superpositions:
        return Path(clip_scene)

    w, h, duree_scene = _sonder_scene(Path(clip_scene))
    entrees: list[str] = ["-i", str(clip_scene)]
    filtres: list[str] = []
    dernier = "0:v"
    for i, sup in enumerate(superpositions, start=1):
        entrees += ["-loop", "1", "-t", f"{duree_scene:.2f}", "-i", str(sup.chemin)]
        ow = max(64, int(w * sup.largeur_pct))
        oh = max(36, int(ow * h / max(w, 1)))
        x, y = _position(sup.coin, w, h, ow, oh)
        filtres.append(f"[{i}:v]scale={ow}:{oh}[ov{i}];")
        filtres.append(
            f"[{dernier}][ov{i}]overlay=x={x}:y={y}:"
            f"enable='between(t,{sup.debut:.2f},{sup.fin:.2f})'[c{i}];"
        )
        dernier = f"c{i}"

    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)
    chaine = "".join(filtres).rstrip(";")
    resultat = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *entrees,
         "-filter_complex", chaine, "-map", f"[{dernier}]",
         "-t", f"{duree_scene:.2f}",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
         "-pix_fmt", "yuv420p", str(sortie)],
        capture_output=True, text=True,
    )
    if resultat.returncode != 0:
        raise RuntimeError(f"composition de scène échouée : {resultat.stderr[-800:]}")
    return sortie
