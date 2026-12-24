"""gen3-tts — audio déterministe : extraction mel 80 bins (convention
Tacotron2) + Griffin-Lim + lecture/écriture WAV.

Chaîne complète et réversible au sens Tacotron2 :
    wav → mel log normalisé [0,1]  (le modèle prédit CETTE quantité)
    mel normalisé → mel linéaire → Griffin-Lim (60 itérations) → wav
Config fixée : sr 22050, hop 256, win 1024, fmin 0, fmax 8000,
normalisation log dynamique bornée [-4, +4] → [0, 1].
"""
import numpy as np
import librosa
import soundfile as sf

SR = 22050          # fréquence d'échantillonnage (LJSpeech)
N_FFT = 1024        # taille FFT
HOP = 256           # pas entre trames (~11,6 ms)
WIN = 1024          # taille de fenêtre
N_MELS = 80         # bins mel (convention Tacotron2)
FMIN = 0.0          # fréquence minimale
FMAX = 8000.0       # fréquence maximale
MIN_MEL = -4.0      # borne basse du log-mel (dynamique)
MAX_MEL = 4.0       # borne haute
EPS = 1e-5          # plancher avant log

_FILTRE_MEL = None  # cache du filtre mel (pseudo-inverse pour Griffin-Lim)


def lire_wav(chemin):
    """WAV → (np.float32 mono 22050 Hz, sr). Resampling si nécessaire."""
    audio, sr = sf.read(chemin, dtype="float32", always_2d=False)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if sr != SR:
        audio = librosa.resample(audio, orig_sr=sr, target_sr=SR)
        sr = SR
    return audio.astype(np.float32), sr


def extraire_mel(audio, sr=SR):
    """Audio → mel log normalisé (80, T) dans [0, 1] (convention Tacotron2)."""
    audio = np.asarray(audio, dtype=np.float32)
    mel = librosa.feature.melspectrogram(
        y=audio, sr=sr, n_fft=N_FFT, hop_length=HOP, win_length=WIN,
        fmin=FMIN, fmax=FMAX, n_mels=N_MELS)
    logmel = np.log(np.maximum(mel, EPS))
    logmel = np.clip(logmel, MIN_MEL, MAX_MEL)
    return ((logmel - MIN_MEL) / (MAX_MEL - MIN_MEL)).astype(np.float32)


def denormaliser_mel(mel_norm):
    """Mel normalisé [0,1] → mel en puissance (80, T)."""
    logmel = np.clip(np.asarray(mel_norm, dtype=np.float32),
                     0.0, 1.0) * (MAX_MEL - MIN_MEL) + MIN_MEL
    return np.exp(logmel)


def griffin_lim(mel_norm, n_iter=60):
    """Mel normalisé → audio via pseudo-inverse du filtre mel + Griffin-Lim
    (60 itérations par défaut). Approximation assumée : la phase est
    reconstruite, pas prédite."""
    global _FILTRE_MEL
    if _FILTRE_MEL is None:
        _FILTRE_MEL = librosa.filters.mel(
            sr=SR, n_fft=N_FFT, n_mels=N_MELS, fmin=FMIN, fmax=FMAX)
    mel_puiss = denormaliser_mel(mel_norm)
    mag = np.sqrt(np.clip(np.linalg.pinv(_FILTRE_MEL) @ mel_puiss, 0.0, None))
    return librosa.griffinlim(
        mag, n_iter=n_iter, hop_length=HOP, win_length=WIN, n_fft=N_FFT,
        window="hann").astype(np.float32)


def ecrire_wav(chemin, audio, sr=SR):
    """Audio np → fichier WAV 16 bits (soundfile)."""
    sf.write(chemin, np.clip(np.asarray(audio, dtype=np.float32),
                             -1.0, 1.0), sr, subtype="PCM_16")
    return chemin
