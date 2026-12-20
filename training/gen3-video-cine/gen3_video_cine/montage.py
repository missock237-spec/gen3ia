"""Montage et assemblage final gen3 vidéo-ciné.

Exigence propriétaire : « réaliser un montage avec ses images animées » puis
« assembler le tout pour obtenir une vidéo cinématographique de haute
qualité » — dans le cap **90 s maximum** et avec le moins d'énergie possible.

Le montage : fondus enchaînés entre les scènes (xfade), audio mixé calé sur
la timeline, encodage final H.264 (preset veryfast = le meilleur ratio
qualité/énergie) + AAC, `+faststart` pour la lecture web (R2).
La durée finale est VERIFIÉE par ffprobe : > 90 s → REFUS (jamais tronqué
silencieusement — l'erreur est renvoyée au storyboard en amont).
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from .gouverneur_energie import CAP_SECONDES
from .animation import sonder


def fondus(scenes: list[Path], fondu: float, sortie: Path, hauteur: int, fps: int) -> Path:
    """Scènes animées → un seul flux vidéo avec fondus enchaînés (xfade)."""
    if not scenes:
        raise ValueError("Aucune scène à monter.")
    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)

    entrees: list[str] = []
    for s in scenes:
        entrees += ["-i", str(s)]

    if len(scenes) == 1:
        filtre = f"[0:v]scale=-2:{hauteur},fps={fps},format=yuv420p[v]"
    else:
        maillons = []
        # Calage des offsets xfade : chaque fusion consomme `fondu` secondes.
        durees = [sonder(s)["duree"] for s in scenes]
        offset = max(durees[0] - fondu, 0.1)
        dernier = "0:v"
        for i in range(1, len(scenes)):
            maillons.append(
                f"[{dernier}][{i}:v]xfade=transition=fade:duration={fondu}:offset={offset:.2f}[x{i}]"
            )
            offset = offset + max(durees[i] - fondu, 0.1)
            dernier = f"x{i}"
        filtre = (
            ";".join(maillons)
            + f";[{dernier}]scale=-2:{hauteur},fps={fps},format=yuv420p[v]"
        )

    resultat = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *entrees,
         "-filter_complex", filtre, "-map", "[v]",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "19",
         "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(sortie)],
        capture_output=True, text=True,
    )
    if resultat.returncode != 0:
        raise RuntimeError(f"montage (fondus) a échoué : {resultat.stderr[-800:]}")
    return sortie


def greffer_audio(video: Path, audio: Path, sortie: Path, duree_max: float = CAP_SECONDES) -> Path:
    """Assemble le MP4 final : vidéo montée + piste audio mixée. Vérifie le cap."""
    sortie = Path(sortie)
    _cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(video), "-i", str(audio),
            "-map", "0:v", "-map", "1:a",
            "-c:v", "copy",                       # vidéo déjà encodée : zéro ré-encodage
            "-c:a", "aac", "-b:a", "128k",
            "-shortest", "-movflags", "+faststart", str(sortie)]
    resultat = subprocess.run(_cmd, capture_output=True, text=True)
    if resultat.returncode != 0:
        raise RuntimeError(f"assemblage final a échoué : {resultat.stderr[-800:]}")

    duree = sonder(sortie)["duree"]
    if duree > duree_max + 0.5:
        sortie.unlink(missing_ok=True)
        raise ValueError(
            f"CAP DURÉE VIOLÉ : vidéo finale {duree:.1f}s > {duree_max}s (1 min 30 maximum)."
        )
    return sortie


def verrouille_qualite(sortie: Path) -> dict:
    """Contrôle qualité final réel : durée, dimensions, pistes présentes."""
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "stream=codec_type,codec_name,width,height:format=duration",
         "-of", "json", str(sortie)],
        capture_output=True, text=True, check=True,
    )
    import json as _json

    donnees = _json.loads(probe.stdout)
    pistes = donnees.get("streams", [])
    return {
        "duree_s": round(float(donnees.get("format", {}).get("duration", 0)), 2),
        "video": next((s["codec_name"] for s in pistes if s.get("codec_type") == "video"), None),
        "audio": next((s["codec_name"] for s in pistes if s.get("codec_type") == "audio"), None),
        "largeur": next((s.get("width") for s in pistes if s.get("codec_type") == "video"), None),
        "hauteur": next((s.get("height") for s in pistes if s.get("codec_type") == "video"), None),
    }
