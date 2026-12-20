"""Audio gen3 vidéo-ciné : voix, transformations, synchro lèvres, mixage.

Exigences propriétaires :
  - « créer de l'audio (voix off ou voix synchronisée avec les lèvres) » ;
  - « la voix de chaque personnage doit dépendre de son genre et du type
    d'animal » → registre_voix (pitch/vitesse/effets déterministes) ;
  - énergie minimale : TTS = VITS MMS français (~145 Mo, quelques secondes
    CPU), transformations = filtres ffmpeg (~0), synchro lèvres = Wav2Lip
    OPTIONNEL (mode premium uniquement, sur gros plans dialogués).

Chaîne : texte → MMS-TTS-fra (16 kHz) → filtres ffmpeg du registre → WAV
personnage ; mixage final → amix avec décalages temporels exacts.
"""

from __future__ import annotations

import subprocess
import wave
from pathlib import Path

from .gouverneur_energie import GouverneurEnergie, MODELE_TTS
from .registre_voix import FREQ_TTS, ProfilVoix, chaine_filtres


def _ffmpeg(args: list[str]) -> None:
    resultat = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args],
        capture_output=True, text=True,
    )
    if resultat.returncode != 0:
        raise RuntimeError(f"ffmpeg a échoué : {resultat.stderr[-800:]}")


def synthetiser_voix(
    texte: str,
    profil: ProfilVoix,
    sortie: Path,
    gouverneur: GouverneurEnergie,
    modele: str = MODELE_TTS,
) -> Path:
    """Texte → WAV de la voix du personnage (TTS réel + transformée du registre).

    Renvoie aussi la durée (secondes) via (chemin, duree).
    """
    import torch
    from transformers import AutoTokenizer, VitsModel

    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)
    brut = sortie.with_suffix(".brut.wav")

    with gouverneur.etape("tts", details=modele), gouverneur.charger_modele(modele, "tts"):
        tok = AutoTokenizer.from_pretrained(modele)
        mod = VitsModel.from_pretrained(modele)
        mod.eval()
        entree = tok(texte, return_tensors="pt")
        with torch.inference_mode():
            sortie_modele = mod(entree["input_ids"], attention_mask=entree["attention_mask"])
        forme_onde = sortie_modele.waveform.squeeze(0)  # (1, N) à 16 kHz

        # Écriture WAV PCM 16 bits (aucune dépendance soundfile : stdlib wave).
        # NB : waveform est (1, N) → squeeze(0) donne (N,) : PAS de second [0].
        echantillons = (forme_onde.clamp(-1, 1).numpy() * 32767).astype("int16")
        with wave.open(str(brut), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(FREQ_TTS)
            w.writeframes(echantillons.tobytes())

    # Transformation déterministe vers la voix du personnage (registre).
    _ffmpeg(["-i", str(brut), "-af", chaine_filtres(profil), "-ar", str(FREQ_TTS), str(sortie)])
    brut.unlink(missing_ok=True)
    return sortie


def duree_wav(chemin: Path) -> float:
    with wave.open(str(chemin), "rb") as w:
        return w.getnframes() / float(w.getframerate())


def synchroniser_levres(clip: Path, voix: Path, sortie: Path) -> Path:
    """Synchro lèvres Wav2Lip sur un gros plan (mode premium UNIQUEMENT).

    Wav2Lip (Hugging Face) roule sur CPU pour de courts plans ; le gouverneur
    le réserve aux gros plans dialogués. Refus PROPRE si le modèle n'est pas
    installé — jamais de fausse synchro.
    """
    try:
        import wav2lip  # noqa: F401  (paquet optionnel du VPS)
    except ImportError as erreur:
        raise RuntimeError(
            "Synchro lèvres demandée mais Wav2Lip n'est pas installé sur ce serveur "
            "(mode premium + `preparer-video-cine-8go.sh --avec-lipsync`)."
        ) from erreur
    resultat = subprocess.run(
        ["python3", "-m", "wav2lip", "--checkpoint_path", "checkpoints/wav2lip_gan.pth",
         "--face", str(clip), "--audio", str(voix), "--outfile", str(sortie)],
        capture_output=True, text=True,
    )
    if resultat.returncode != 0:
        raise RuntimeError(f"Wav2Lip a échoué : {resultat.stderr[-600:]}")
    return Path(sortie)


def mixer(pistes: list[tuple[Path, float, float]], duree: float, sortie: Path) -> Path:
    """Mixage final : [(chemin, décalage_s, gain)] → une piste AAC-ready WAV.

    Un seul passage ffmpeg (adelay + volume + amix) : coût énergétique minimal.
    """
    if not pistes:
        raise ValueError("Aucune piste à mixer.")
    entrees: list[str] = []
    filtres = []
    etiquettes = []
    for i, (chemin, decalage, gain) in enumerate(pistes):
        entrees += ["-i", str(chemin)]
        ms = max(0, int(decalage * 1000))
        filtres.append(f"[{i}:a]adelay={ms}|{ms},volume={gain:.2f}[p{i}]")
        etiquettes.append(f"[p{i}]")
    filtres.append(
        "".join(etiquettes)
        + f"amix=inputs={len(pistes)}:duration=longest:normalize=0,alimiter=limit=0.97[a]"
    )

    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)
    _ffmpeg(entrees + [
        "-filter_complex", ";".join(filtres), "-map", "[a]",
        "-t", f"{duree:.2f}", "-ar", "44100", str(sortie),
    ])
    return sortie
