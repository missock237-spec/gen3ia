"""gen3_video_cine — génération vidéo cinématographique locale (Hugging Face).

Voir README_FR.md : pipeline 7 étages, cap 90 s, énergie minimale,
VPS 8 Go sans GPU. Un seul appel utile :
`produire_cinematique(brief, dir_sortie, mode)`.
"""

from .gouverneur_energie import CAP_SECONDES, GouverneurEnergie, MODES, mode_depuis
from .registre_voix import ESPECES, GENRES, profil_voix
from .storyboard import construire_storyboard, charger_brief, valider
from .pipeline import produire_cinematique

__all__ = [
    "CAP_SECONDES",
    "GouverneurEnergie",
    "MODES",
    "ESPECES",
    "GENRES",
    "mode_depuis",
    "profil_voix",
    "construire_storyboard",
    "charger_brief",
    "valider",
    "produire_cinematique",
]
