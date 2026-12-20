"""Animation gen3 vidéo-ciné.

Exigence : animer les images photoréalistes avec LE MOINS D'ÉNERGIE POSSIBLE.
Un modèle de diffusion vidéo (AnimateDiff, SVD, LTX…) coûterait des dizaines
de minutes de CPU par plan : REFUSÉ par le gouverneur.

Technique retenue (testée réellement, ffmpeg 7.1) : **Ken Burns** — mouvement
de caméra recomposé (zoom lent avant sur la keyframe de début, arrière sur
celle de fin) fusionnés par fondu enchaîné (xfade). C'est la technique du
documentaire : mouvement cinématographique visible, déterministe, quelques
secondes de CPU par plan. La variante `fondu` (xfade seul) reste disponible
pour le mode le plus sobre.

NB : `minterpolate` (flux optique) a été TESTÉ sur entrée 2 images fixes :
ffmpeg 7.1 produit un flux VIDE (261 octets, aucun flux vidéo) — écarté
après mesure, pas adopté sur la théorie.
"""

from __future__ import annotations

import subprocess
from pathlib import Path


def _ffmpeg(args: list[str]) -> None:
    resultat = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args],
        capture_output=True, text=True,
    )
    if resultat.returncode != 0:
        raise RuntimeError(f"ffmpeg a échoué : {resultat.stderr[-800:]}")


def sonder(chemin: Path) -> dict:
    """ffprobe → {durée, largeur, hauteur}. Refus propre si fichier illisible."""
    resultat = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height:format=duration",
         "-of", "json", str(chemin)],
        capture_output=True, text=True,
    )
    if resultat.returncode != 0:
        raise RuntimeError(f"ffprobe a échoué sur {chemin} : {resultat.stderr[-400:]}")
    import json as _json

    donnees = _json.loads(resultat.stdout)
    flux = donnees.get("streams", [{}])[0]
    return {
        "duree": float(donnees.get("format", {}).get("duration", 0) or 0),
        "largeur": int(flux.get("width", 0)),
        "hauteur": int(flux.get("height", 0)),
    }


def _dimensions_image(chemin: Path) -> tuple[int, int]:
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height", "-of", "csv=p=0", str(chemin)],
        capture_output=True, text=True, check=True,
    )
    w, h = (int(v) for v in probe.stdout.strip().split(","))
    return w, h


def _kenburns(image: Path, duree: float, fps: int, sortie: Path, zoom_avant: bool) -> Path:
    """Image fixe → clip avec mouvement de caméra (zoom lent, cadrage centre)."""
    w, h = _dimensions_image(image)
    d_frames = max(2, int(fps * duree))
    # Agrandir d'abord (×4) : le zoompan interpole mieux sur grande image
    # (anti-scintillement) puis redescend à la taille d'origine.
    if zoom_avant:
        z_expr = "min(zoom+0.0012,1.35)"
    else:
        z_expr = "if(lte(zoom,1.0),1.35,max(1.001,zoom-0.0012))"
    _ffmpeg([
        "-loop", "1", "-i", str(image),
        "-vf", (
            f"scale={w * 4}:{h * 4},"
            f"zoompan=z='{z_expr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
            f":d={d_frames}:s={w}x{h}:fps={fps}"
        ),
        "-frames:v", str(d_frames),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p",
        str(sortie),
    ])
    return sortie


def animer_scene(
    debut: Path,
    fin: Path,
    duree: float,
    fps: int,
    sortie: Path,
    technique: str = "kenburns",
) -> Path:
    """Deux keyframes → clip animé de `duree` secondes à `fps` images/seconde.

    technique = "kenburns" : zoom avant sur le début + zoom arrière sur la
    fin, fondus enchaînés au milieu (défaut — mouvement cinématographique) ;
    technique = "fondu"    : fondu croisé simple (mode le plus sobre).
    """
    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)
    debut, fin = Path(debut), Path(fin)

    if technique == "kenburns":
        fondu = min(0.8, duree / 4)
        demi = (duree + fondu) / 2  # (demi × 2) − fondu = duree exactement
        entree_a = _kenburns(debut, demi, fps, sortie.with_suffix(".kb-a.mp4"), zoom_avant=True)
        entree_b = _kenburns(fin, demi, fps, sortie.with_suffix(".kb-b.mp4"), zoom_avant=False)
        _ffmpeg([
            "-i", str(entree_a), "-i", str(entree_b),
            "-filter_complex",
            f"[0:v][1:v]xfade=transition=fade:duration={fondu:.2f}:offset={demi - fondu:.2f}[v]",
            "-map", "[v]", "-t", f"{duree:.2f}",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-pix_fmt", "yuv420p",
            str(sortie),
        ])
        entree_a.unlink(missing_ok=True)
        entree_b.unlink(missing_ok=True)
    elif technique == "fondu":
        _ffmpeg([
            "-loop", "1", "-t", f"{duree / 2:.2f}", "-i", str(debut),
            "-loop", "1", "-t", f"{duree / 2:.2f}", "-i", str(fin),
            "-filter_complex",
            f"[0:v]fps={fps},scale=trunc(iw/2)*2:trunc(ih/2)*2[a];"
            f"[1:v]fps={fps},scale=trunc(iw/2)*2:trunc(ih/2)*2[b];"
            f"[a][b]xfade=transition=fade:duration={min(1.0, duree / 4):.2f}:offset={max(duree / 2 - 1.0, 0.1):.2f}[v]",
            "-map", "[v]",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-pix_fmt", "yuv420p",
            str(sortie),
        ])
    else:
        raise ValueError(f"Technique d'animation inconnue : {technique!r} (kenburns | fondu)")
    return sortie
