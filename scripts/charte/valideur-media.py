#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
VALIDEUR MÉDIA GEN3IA — charte qualité images / vidéo / audio.

Dérive des 4 fichiers de référence fournis par le propriétaire du projet
(2 images photoréalistes, 1 vidéo verticale réaliste, 1 voix off WAV).
Toute sortie média générée par gen3ia (moteurs de production, notebooks,
collecte) DOIT passer ce valideur avant livraison :
    python3 scripts/charte/valideur-media.py fichier1 fichier2 ...

Spécification : scripts/charte/charte-media.json (source de vérité).
Directives de style pour les moteurs : lib/media/charte-style.ts.

Les critères de style (photoréalisme, ton pédagogique…) ne sont pas
automatisables ici : ils sont encodés dans la GRILLE VISUELLE du module
charte-style.ts et dans docs/charte-qualite-media.md (acceptation humaine).

Code de sortie : 0 = tous PASS, 1 = au moins un FAIL.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
CHARTE_DEFAUT = RACINE / "scripts" / "charte" / "charte-media.json"

EXT_IMAGE = {".png", ".jpg", ".jpeg", ".webp"}
EXT_VIDEO = {".mp4", ".mov", ".mkv", ".webm"}
EXT_AUDIO = {".wav", ".mp3"}


def charger_charte(chemin: str | None) -> dict:
    p = Path(chemin) if chemin else CHARTE_DEFAUT
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def ffprobe_json(path: Path) -> dict:
    cmd = [
        "ffprobe", "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", str(path),
    ]
    out = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def volumedetect(path: Path) -> tuple[float, float]:
    """Retourne (mean_volume, max_volume) en dB."""
    cmd = ["ffmpeg", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"]
    res = subprocess.run(cmd, capture_output=True, text=True)
    mean = maxi = None
    for ligne in res.stderr.splitlines():
        if "mean_volume:" in ligne:
            mean = float(ligne.split("mean_volume:")[1].replace("dB", "").strip())
        if "max_volume:" in ligne:
            maxi = float(ligne.split("max_volume:")[1].replace("dB", "").strip())
    return (mean, maxi)


class Verdict:
    def __init__(self, fichier: str):
        self.fichier = fichier
        self.resultats: list[tuple[str, bool, str]] = []

    def add(self, critere: str, ok: bool, detail: str) -> None:
        self.resultats.append((critere, ok, detail))

    @property
    def ok(self) -> bool:
        return all(ok for _, ok, _ in self.resultats)

    def afficher(self) -> None:
        print(f"\n=== {os.path.basename(self.fichier)} ===")
        for critere, ok, detail in self.resultats:
            print(f"  [{'PASS' if ok else 'FAIL'}] {critere} — {detail}")
        print(f"  VERDICT : {'CONFORME' if self.ok else 'NON CONFORME'}")


def valider_image(path: Path, charte: dict) -> Verdict:
    from PIL import Image  # dépendance légère déjà utilisée par le projet
    regles = charte["images"]
    v = Verdict(str(path))
    im = Image.open(path)
    ext = path.suffix.lower().lstrip(".")
    v.add("format", ext in regles["formats"], f".{ext} (autorisés : {regles['formats']})")
    v.add("résolution min", min(im.size) >= regles["min_cote_px"],
          f"{im.width}x{im.height}px (min {regles['min_cote_px']}px par côté)")
    ratio = im.width / im.height
    v.add("ratio", regles["ratio_min"] <= ratio <= regles["ratio_max"],
          f"{ratio:.2f} (bornes {regles['ratio_min']}–{regles['ratio_max']})")
    v.add("mode couleur", im.mode in regles["modes_couleur"] or im.mode == "P",
          f"{im.mode}")
    return v


def valider_video(path: Path, charte: dict) -> Verdict:
    regles = charte["video"]
    v = Verdict(str(path))
    info = ffprobe_json(path)
    video = next((s for s in info["streams"] if s.get("codec_type") == "video"), None)
    audio = next((s for s in info["streams"] if s.get("codec_type") == "audio"), None)
    if video is None:
        v.add("flux vidéo", False, "aucun flux vidéo détecté")
        return v
    codec = video.get("codec_name", "")
    w, h = video.get("width", 0), video.get("height", 0)
    fps_txt = video.get("r_frame_rate", "0/1")
    num, _, den = fps_txt.partition("/")
    fps = float(num) / float(den or 1)
    duree = float(info["format"].get("duration", 0))
    vertical = h >= w
    v.add("codec vidéo", codec in regles["codecs_video"], codec)
    if vertical:
        v.add("résolution verticale", w >= regles["vertical_largeur_min_px"] and h >= regles["vertical_hauteur_min_px"],
              f"{w}x{h}px (min {regles['vertical_largeur_min_px']}x{regles['vertical_hauteur_min_px']})")
    else:
        v.add("résolution horizontale", w >= regles["horizontal_largeur_min_px"] and h >= regles["horizontal_hauteur_min_px"],
              f"{w}x{h}px (min {regles['horizontal_largeur_min_px']}x{regles['horizontal_hauteur_min_px']})")
    v.add("fps", fps >= regles["fps_min"], f"{fps:.1f} (min {regles['fps_min']})")
    v.add("durée", regles["duree_s_min"] <= duree <= regles["duree_s_max"],
          f"{duree:.1f}s (bornes {regles['duree_s_min']}–{regles['duree_s_max']}s)")
    if regles["piste_audio_obligatoire"]:
        if audio is None:
            v.add("piste audio", False, "absente (obligatoire)")
        else:
            acodec = audio.get("codec_name", "")
            ahz = int(audio.get("sample_rate", 0))
            v.add("piste audio", acodec in regles["audio_codecs"] and ahz >= regles["audio_echantillonnage_hz_min"],
                  f"{acodec} {ahz}Hz (min {regles['audio_echantillonnage_hz_min']}Hz)")
    return v


def valider_audio(path: Path, charte: dict) -> Verdict:
    regles = charte["audio"]
    v = Verdict(str(path))
    info = ffprobe_json(path)
    audio = next((s for s in info["streams"] if s.get("codec_type") == "audio"), None)
    if audio is None:
        v.add("flux audio", False, "aucun flux audio détecté")
        return v
    ext = path.suffix.lower().lstrip(".")
    codec = audio.get("codec_name", "")
    hz = int(audio.get("sample_rate", 0))
    canaux = int(audio.get("channels", 0))
    bits = int(audio.get("bits_per_sample", 0) or audio.get("bits_per_raw_sample", 0) or 0)
    duree = float(info["format"].get("duration", 0))
    nom_canaux = {1: "mono", 2: "stereo"}.get(canaux, str(canaux))
    v.add("format", ext in regles["formats"], f".{ext}")
    v.add("échantillonnage", hz >= regles["echantillonnage_hz_min"],
          f"{hz}Hz (min {regles['echantillonnage_hz_min']}Hz)")
    v.add("canaux", nom_canaux in regles["canaux"], nom_canaux)
    if bits:
        v.add("profondeur bits", bits >= regles["profondeur_bits_min"], f"{bits} bits")
    v.add("durée", regles["duree_s_min"] <= duree <= regles["duree_s_max"],
          f"{duree:.1f}s (bornes {regles['duree_s_min']}–{regles['duree_s_max']}s)")
    mean, maxi = volumedetect(path)
    if mean is not None:
        v.add("mean volume", regles["mean_volume_db_min"] <= mean <= regles["mean_volume_db_max"],
              f"{mean:.1f}dB (bornes {regles['mean_volume_db_min']}–{regles['mean_volume_db_max']}dB)")
    if maxi is not None:
        v.add("absence clipping", maxi <= regles["max_volume_db_max"],
              f"max {maxi:.1f}dB (≤ {regles['max_volume_db_max']}dB)")
    return v


def main() -> int:
    args = sys.argv[1:]
    chemin_charte = None
    if args and args[0] == "--charte":
        chemin_charte = args[1]
        args = args[2:]
    if not args:
        print(__doc__)
        return 2
    charte = charger_charte(chemin_charte)
    globaux = []
    for arg in args:
        path = Path(arg)
        if not path.exists():
            v = Verdict(arg)
            v.add("existence", False, "fichier introuvable")
            v.afficher()
            globaux.append(False)
            continue
        ext = path.suffix.lower()
        if ext in EXT_IMAGE:
            v = valider_image(path, charte)
        elif ext in EXT_VIDEO:
            v = valider_video(path, charte)
        elif ext in EXT_AUDIO:
            v = valider_audio(path, charte)
        else:
            v = Verdict(str(path))
            v.add("type reconnu", False, f"extension {ext} hors charte")
        v.afficher()
        globaux.append(v.ok)
    conformes = sum(1 for g in globaux if g)
    print(f"\nTOTAL : {conformes}/{len(globaux)} fichiers conformes à la charte")
    return 0 if all(globaux) else 1


if __name__ == "__main__":
    sys.exit(main())
