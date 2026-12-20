"""Registre de voix gen3 vidéo-ciné.

Exigence propriétaire : « la voix de chaque personnage doit dépendre de son
genre (homme/femme) et du type d'animal créé ». Le registre associe
(genre, espèce) → transformation audio DÉTERMINISTE, 100 % ffmpeg
(coût énergétique quasi nul, aucune IA supplémentaire en RAM).

Base : une voix TTS française neutre (facebook/mms-tts-fra). La
transformation l'ajuste : pitch (asetrate+aresample), vitesse (atempo),
effets (vibrato pour les oiseaux, écho pour dragon/robot).
"""

from __future__ import annotations

from dataclasses import dataclass

#: Fréquence d'échantillonnage native du moteur TTS (MMS = 16 kHz).
FREQ_TTS = 16000

GENRES = ("homme", "femme")
#: Décalage de pitch de base par genre (multiplicateur asetrate).
PITCH_GENRE = {"homme": 0.92, "femme": 1.06}

#: Espèces gérées par le registre (tout personnage gen3 doit en déclarer une).
ESPECES = ("humain", "felin", "canin", "oiseau", "dragon", "robot", "cheval", "ours")

#: Multiplicateur de pitch additionnel par espèce (appliqué AU pitch du genre).
PITCH_ESPECE = {
    "humain": 1.00, "felin": 1.15, "canin": 0.90, "oiseau": 1.30,
    "dragon": 0.80, "robot": 0.97, "cheval": 0.85, "ours": 0.75,
}

#: Vitesse de parole par espèce (atempo — borné 0.5..2.0 par ffmpeg).
TEMPO_ESPECE = {
    "humain": 1.00, "felin": 1.05, "canin": 0.95, "oiseau": 1.15,
    "dragon": 0.92, "robot": 1.00, "cheval": 1.00, "ours": 0.90,
}

#: Effets de caractérisation par espèce (chaîne ffmpeg — durée nulle si vide).
EFFETS_ESPECE = {
    "humain": "",
    "felin": "",
    "canin": "",
    "oiseau": "vibrato=f=8:d=0.3",
    "dragon": "aecho=0.8:0.85:40:0.30",
    "robot": "aecho=0.8:0.88:60:0.40",
    "cheval": "",
    "ours": "",
}


@dataclass(frozen=True)
class ProfilVoix:
    nom_personnage: str
    genre: str
    espece: str
    pitch: float      # multiplicateur de fréquence (1.0 = neutre)
    tempo: float      # multiplicateur de vitesse (1.0 = neutre)
    effets: str       # chaîne ffmpeg additionnelle ("" si aucune)

    @property
    def signature(self) -> str:
        """Empreinte lisible du profil (journal, tests)."""
        return f"{self.nom_personnage}:{self.genre}/{self.espece}@pitch{self.pitch:.2f}"


def profil_voix(nom_personnage: str, genre: str, espece: str) -> ProfilVoix:
    """(nom, genre, espèce) → profil de voix déterministe. Refus propre sinon."""
    genre_n = (genre or "").strip().lower()
    espece_n = (espece or "").strip().lower()
    if genre_n not in GENRES:
        raise ValueError(f"Genre de voix inconnu : {genre!r} (choix : {list(GENRES)})")
    if espece_n not in ESPECES:
        raise ValueError(f"Espèce de voix inconnue : {espece!r} (choix : {list(ESPECES)})")
    pitch = round(PITCH_GENRE[genre_n] * PITCH_ESPECE[espece_n], 4)
    return ProfilVoix(nom_personnage.strip(), genre_n, espece_n, pitch, TEMPO_ESPECE[espece_n], EFFETS_ESPECE[espece_n])


def chaine_filtres(profil: ProfilVoix, freq: int = FREQ_TTS) -> str:
    """Chaîne ffmpeg complète qui transforme la voix TTS en voix du personnage.

    Ordre imposé : pitch (asetrate/aresample) → vitesse (atempo) → effets.
    asetrate change le pitch ET la durée : aresample remet la fréquence puis
    atempo ramène la vitesse au tempo voulu.
    """
    maillons = [
        f"asetrate={freq}*{profil.pitch}",
        f"aresample={freq}",
        f"atempo={profil.tempo}",
    ]
    if profil.effets:
        maillons.append(profil.effets)
    maillons.append("alimiter=limit=0.95")  # jamais de saturation
    return ",".join(maillons)
