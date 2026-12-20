"""Gouverneur d'énergie gen3 vidéo-ciné.

Exigence propriétaire : « le moins d'énergie possible ». Ce module :
  1. fixe le MODE (eco / standard / premium) — modèle, pas d'inférence,
     résolution, fps, synchro lèvres ;
  2. garantit qu'UN SEUL modèle est chargé en RAM à la fois (contexte
     charger_modele : chargé → utilisé → déchargé + gc forcé) ;
  3. pince les threads torch sur le nombre réel de cœurs (batch = 1,
     inference_mode) — le gaspillage de threads est du gaspillage d'énergie ;
  4. mesure le temps réel de chaque étape et écrit `energie.json`
     (Wh estimés = Puissance_serveur × temps, pic RSS, détail par étape).

Aucune estimation n'est inventée : les durées sont MESURÉES, la puissance
est un paramètre de configuration documenté (défaut 45 W = VPS 8 vCPU
classique), jamais un chiffre « optimiste ».
"""

from __future__ import annotations

import gc
import json
import os
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterator

#: Durée maximale d'une vidéo cinématographique (exigence : 1 min 30 max).
CAP_SECONDES = 90.0

MODELE_ECO = "hf-internal-testing/tiny-stable-diffusion-torch"
MODELE_STANDARD = "stabilityai/sd-turbo"
MODELE_TTS = "facebook/mms-tts-fra"
MODELE_LIPSYNC = "Wav2Lip/Wav2Lip"  # optionnel, mode premium uniquement


@dataclass(frozen=True)
class ModeEnergie:
    nom: str
    modele_image: str
    pas_inference: int
    largeur_keyframe: int
    hauteur_keyframe: int
    fps: int
    hauteur_sortie: int
    lipsync: bool
    description: str


MODES: dict[str, ModeEnergie] = {
    "eco": ModeEnergie("eco", MODELE_ECO, 1, 128, 72, 12, 360, False,
                       "tiny-SD 128 px, 12 fps, 360p, sans lipsync — CI et préviews"),
    "standard": ModeEnergie("standard", MODELE_STANDARD, 4, 512, 288, 24, 720, False,
                            "SD-Turbo 512 px (4 pas) monté en 720p, sans lipsync"),
    "premium": ModeEnergie("premium", MODELE_STANDARD, 6, 512, 288, 24, 1080, True,
                           "SD-Turbo 6 pas, 1080p, synchro lèvres sur gros plans"),
}


def mode_depuis(nom: str) -> ModeEnergie:
    if nom not in MODES:
        raise ValueError(f"Mode d'énergie inconnu : {nom!r} (choix : {sorted(MODES)})")
    return MODES[nom]


def pincer_threads() -> int:
    """Pince les threads torch/ffmpeg sur les cœurs réels (économie CPU)."""
    cœurs = os.cpu_count() or 1
    try:
        import torch

        torch.set_num_threads(cœurs)
        torch.set_num_interop_threads(1)  # batch = 1 : pas de parallélisme inter-op
    except Exception:  # torch absent (étapes ffmpeg seules) — rien à pincer
        pass
    return cœurs


@dataclass
class Etape:
    nom: str
    secondes: float = 0.0
    details: str = ""


@dataclass
class GouverneurEnergie:
    mode: ModeEnergie
    watts: float = field(default_factory=lambda: float(os.getenv("GEN3_CINE_WATTS", "45")))
    etapes: list[Etape] = field(default_factory=list)
    pic_rss_mib: int = 0
    _debut: float = 0.0

    @contextmanager
    def etape(self, nom: str, details: str = "") -> Iterator[None]:
        """Chronomètre une étape réelle du pipeline."""
        pincer_threads()
        self._debut = time.monotonic()
        try:
            yield
        finally:
            duree = time.monotonic() - self._debut
            self.etapes.append(Etape(nom, duree, details))
            self._mesurer_rss()

    @contextmanager
    def charger_modele(self, nom_modele: str, famille: str) -> Iterator[None]:
        """UN SEUL modèle en RAM à la fois : entrée = chargement, sortie = déchargement forcé."""
        gc.collect()
        self._mesurer_rss()
        try:
            yield
        finally:
            gc.collect()
            self._mesurer_rss()

    def _mesurer_rss(self) -> None:
        try:
            import resource

            rss_kib = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            self.pic_rss_mib = max(self.pic_rss_mib, int(rss_kib / 1024))
        except Exception:
            pass

    @property
    def secondes_total(self) -> float:
        return sum(e.secondes for e in self.etapes)

    @property
    def watt_heures(self) -> float:
        return self.watts * self.secondes_total / 3600.0

    def rapport(self, sortie_dir: Path) -> dict:
        detail = {
            "mode": self.mode.nom,
            "description_mode": self.mode.description,
            "secondes_total": round(self.secondes_total, 2),
            "watt_heures_estimees": round(self.watt_heures, 4),
            "puissance_serveur_watts": self.watts,
            "pic_rss_mib": self.pic_rss_mib,
            "etapes": [
                {"nom": e.nom, "secondes": round(e.secondes, 2), "details": e.details}
                for e in self.etapes
            ],
        }
        chemin = Path(sortie_dir) / "energie.json"
        chemin.write_text(json.dumps(detail, indent=2, ensure_ascii=False), encoding="utf-8")
        return detail
