#!/usr/bin/env python3
"""gen3ia — kernel GPU Kaggle : entraînement Tacotron2 de gen3-tts (étape 1)
sur LJSpeech-1.1 (dataset Kaggle mathurinache/the-lj-speech-dataset — confirmé : wavs/ + metadata.csv,
13 100 clips). 100 % from scratch, pur PyTorch : g2p DÉTERMINISTE par règles
(inlined), mel 80 bins convention Tacotron2, Griffin-Lim (60 it.) pour les
échantillons d'écoute. Honnêteté : aucune API d'IA distante.
Sorties : /kaggle/working/gen3ia-tts-taco.pt (checkpoint, reprise via env
RESUME_DIR), samples/ (2 phrases EN synthétisées en wav), train_log.json.
Budget : TIME_MINUTES (défaut 480 min). fp16/AMP, AdamW 1e-4, batch 16."""
import json
import os
import random
import subprocess
import sys
import time


def _ensure_audio_libs():
    """librosa/soundfile sont normalement préinstallés sur Kaggle."""
    try:
        import librosa  # noqa: F401
        import soundfile  # noqa: F401
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q",
                        "numpy librosa soundfile"], check=False)


_ensure_audio_libs()

import numpy as np  # noqa: E402
import torch  # noqa: E402

# ---- configuration (style kernel gen3ia-15b-qlora) ----
SEED = 42
random.seed(SEED)
torch.manual_seed(SEED)
np.random.seed(SEED)

BATCH = 2               # v5-diagnostic: alloué stable 10,79 GiB (palier, pas
                        # de fuite) + pic batch 4 ≈ 6 GiB > 15 GiB T4 → OOM
                        # en boucle dès le pas 76; batch 2 (pic add ~3 GiB)
                        # passe sous la limite. x2 sur les itérations.
                        # 1er forward — workspace cuDNN + fragmentation ;
                        # v4 logue la mémoire GPU et saute les batchs OOM
MAX_TRAIN_FRAMES = 700  # plafond d'entraînement ~9,9 s : la longue queue de
                        # LJSpeech fait exploser t_max du premier batch
LR = 1e-4
TIME_MINUTES = float(os.environ.get("TIME_MINUTES", "480"))
SAVE_EVERY = 2000       # checkpoint périodique
SAMPLE_EVERY = 5000     # synthèse d'écoute
LOG_EVERY = 100         # log pertes + débit + ETA
OUT = "/kaggle/working"
SAMPLES = os.path.join(OUT, "samples")
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
AMP = torch.cuda.is_available()
PHRASES_TEST = ["Hello world.",
                "The quick brown fox jumps over the lazy dog."]


def log(msg):
    print(f"[{int(time.time())}] {msg}", flush=True)


# ============================ g2p déterministe ===============================
import re

# ---- vocabulaire fixé --------------------------------------------------------
SPECIAUX = ["<pad>", "<unk>", "<sos>", "<eos>"]
VOYELLES_FR = ["a", "e", "i", "o", "u", "y", "ɔ", "ɛ", "ø", "ə"]
NASALES_FR = ["ɑ̃", "ɛ̃", "ɔ̃", "œ̃"]
VOYELLES_EN = ["æ", "ʌ", "ʊ"]
CONSONNES_FR = ["p", "t", "k", "b", "d", "g", "f", "v", "s", "z",
                "ʃ", "ʒ", "m", "n", "ɲ", "l", "r", "w", "j"]
CONSONNES_EN = ["θ", "ð", "ŋ", "dʒ", "h"]
SILENCES = [" ", ",", "."]

VOCAB = (SPECIAUX + VOYELLES_FR + NASALES_FR + VOYELLES_EN
         + CONSONNES_FR + CONSONNES_EN + SILENCES)
SYM2ID = {s: i for i, s in enumerate(VOCAB)}
N_SYM = len(VOCAB)   # 48
PAD_ID, UNK_ID, SOS_ID, EOS_ID = (SYM2ID[s] for s in SPECIAUX)

_VOY = set("aeiouy\x01\x02\x04")          # voyelles orales (chaîne interne)
_CONS = set("bcdfghjklmnpqrstvwxz")       # consonnes (chaîne interne)

# Marqueurs privés pour conserver l'info phonétique à travers les règles :
#   \x01 = é (e fermé), \x02 = ɛ (è/ê), \x03 = ç (s), \x04 = œ (ø)
_MARQUES = {"\x01": "e", "\x02": "ɛ", "\x03": "s", "\x04": "ø"}


def _a_z(mot):
    """Minuscules + lettres accentuées → base ou marqueur privé. Sortie en
    [a-z\\x01-\\x04] uniquement (les autres caractères sont ignorés)."""
    base = {"à": "a", "â": "a", "ä": "a", "î": "i", "ï": "i", "ô": "o",
            "ö": "o", "û": "u", "ù": "u", "ü": "y", "ÿ": "y", "ë": "e",
            "é": "\x01", "è": "\x02", "ê": "\x02", "ç": "\x03",
            "œ": "\x04", "æ": "e"}
    out = []
    for ch in mot.lower():
        if ch in base:
            out.append(base[ch])
        elif "a" <= ch <= "z" or ch in "\x01\x02\x03\x04":
            out.append(ch)
    return "".join(out)


def _doubles(t):
    """Consonnes doubles → simples (« annee »→« ane », « elle »→« ele »)."""
    out = []
    for ch in t:
        if out and ch == out[-1] and ch in _CONS:
            continue
        out.append(ch)
    return "".join(out)


def _semi(t, i):
    """La lettre à i est suivie d'une voyelle (diphtongue possible)."""
    return i + 1 < len(t) and t[i + 1] in _VOY


def _nasal(t, i, motif):
    """Groupe nasale vraiment nasal : PAS suivi d'une voyelle du mot
    (« an » de « annee » se dénasalise en a+n)."""
    j = i + len(motif)
    return not (j < len(t) and t[j] in _VOY)


# ---- français -----------------------------------------------------------------
LEXIQUE_FR = {
    "femme": ["f", "a", "m"], "femmes": ["f", "a", "m"],
    "monsieur": ["m", "ə", "s", "j", "ø"],
    "madame": ["m", "a", "d", "a", "m"],
    "mademoiselle": ["m", "a", "d", "m", "w", "a", "z", "ɛ", "l"],
    "ville": ["v", "i", "l"], "mille": ["m", "i", "l"],
    "tranquille": ["t", "ʁ", "ɑ̃", "k", "i", "l"],
    "elle": ["ɛ", "l"], "elles": ["ɛ", "l"],
    "second": ["s", "ə", "g", "ɔ̃"], "sept": ["s", "ɛ", "t"],
    "est": ["ɛ", "s", "t"], "mais": ["m", "ɛ"],
    "merci": ["m", "ɛ", "r", "s", "i"],
    "gen": ["ʒ", "ɛ", "n"],
}


def fr_mot(mot):
    """Mot français → liste de symboles, par règles uniquement."""
    mot = mot.strip().lower()
    if not mot:
        return []
    if mot in LEXIQUE_FR:
        return list(LEXIQUE_FR[mot])
    t = _doubles(_a_z(mot))
    out, i, n = [], 0, len(t)
    while i < n:
        ch, deux, trois = t[i], t[i:i + 2], t[i:i + 3]
        # --- trigrammes ---
        if trois == "eau":
            out.append("o"); i += 3; continue
        if trois in ("ain", "aim", "ein") and _nasal(t, i, trois):
            out.append("ɛ̃"); i += 3; continue
        if trois == "oin":
            out.extend(["w", "ɛ̃"]); i += 3; continue
        if trois == "ill":
            out.append("j"); i += 3; continue
        # --- nasales (2 lettres, dénasalisées devant voyelle) ---
        if deux in ("an", "am", "en", "em"):
            if _nasal(t, i, deux):
                out.append("ɑ̃"); i += 2; continue
            out.extend(["a" if deux[0] == "a" else "ə",
                        "m" if deux[1] == "m" else "n"])
            i += 2; continue
        if deux in ("in", "im", "yn", "ym") and _nasal(t, i, deux):
            out.append("ɛ̃"); i += 2; continue
        if deux in ("on", "om") and _nasal(t, i, deux):
            out.append("ɔ̃"); i += 2; continue
        if deux in ("un", "um"):
            if _nasal(t, i, deux):
                out.append("œ̃"); i += 2; continue
            out.extend(["y", "m" if deux[1] == "m" else "n"])
            i += 2; continue
        # --- digrammes ---
        if deux == "ou":
            if i == 0 and _semi(t, i + 1):
                out.append("w"); i += 2; continue   # « oui/ouest » → w
            out.append("u"); i += 2; continue
        if deux == "oi":
            out.extend(["w", "a"]); i += 2; continue
        if deux == "au":
            out.append("o"); i += 2; continue
        if deux in ("ai", "ei"):
            out.append("ɛ"); i += 2; continue
        if deux in ("eu", "œu"):
            out.append("ø"); i += 2; continue
        if deux == "ch":
            out.append("ʃ"); i += 2; continue
        if deux == "ph":
            out.append("f"); i += 2; continue
        if deux == "gn":
            out.append("ɲ"); i += 2; continue
        if deux == "qu":
            out.append("k"); i += 2; continue
        if deux == "gu" and _semi(t, i + 1) and t[i + 2] in "eiy":
            out.append("g"); i += 2; continue
        if deux == "ss":
            out.append("s"); i += 2; continue
        if deux == "sc" and i + 2 < n and t[i + 2] in "eiy":
            out.append("s"); i += 2; continue
        if deux == "th":
            out.append("t"); i += 2; continue
        # --- lettres simples ---
        if ch == "c":
            out.append("s" if _semi(t, i) and t[i + 1] in "eiy" else "k")
            i += 1; continue
        if ch == "g":
            out.append("ʒ" if _semi(t, i) and t[i + 1] in "eiy" else "g")
            i += 1; continue
        if ch == "s":
            entre = 0 < i < n - 1 and t[i - 1] in _VOY and t[i + 1] in _VOY
            out.append("z" if entre else "s"); i += 1; continue
        if ch == "h":
            i += 1; continue                                  # h muet
        if ch == "x":
            out.extend(["k", "s"]); i += 1; continue
        if ch == "j":
            out.append("ʒ"); i += 1; continue
        if ch == "y":
            out.append("i"); i += 1; continue
        if ch == "i" and _semi(t, i):
            out.append("j"); i += 1; continue                 # « bien » → bjɛ̃
        if ch == "u" and _semi(t, i):
            out.append("w"); i += 1; continue                 # « huit » → wit
        if ch == "e":
            out.append("\x05"); i += 1; continue              # e à trancher
        if ch in "aiou":
            out.append(ch); i += 1; continue
        if ch in _MARQUES:
            out.append(_MARQUES[ch]); i += 1; continue
        if ch in _CONS:
            out.append(ch); i += 1; continue                  # p t k b d … r
        i += 1                                                # sécurité
    # --- e final : après voyelle orale → e, sinon (consonne+e) → ə ---
    if out and out[-1] == "\x05":
        avant = {"\x01": "e", "\x02": "ɛ", "\x04": "ø"}.get(
            out[-2] if len(out) >= 2 else "", out[-2] if len(out) >= 2 else "")
        out[-1] = "e" if avant in set("aeiouyɛø") else "ə"
    # e caduc non final → ə
    out = ["ə" if s == "\x05" else s for s in out]
    return out


# ---- anglais (minimal, pour LJSpeech) ------------------------------------------
LEXIQUE_EN = {
    "the": ["ð", "ə"], "a": ["ə"], "of": ["ʌ", "v"], "to": ["t", "ʊ"],
    "and": ["æ", "n", "d"], "is": ["i", "z"], "was": ["w", "ʌ", "z"],
    "he": ["h", "i"], "she": ["ʃ", "i"], "we": ["w", "i"],
    "you": ["j", "ʊ"], "i": ["a", "i"], "this": ["ð", "i", "s"],
    "that": ["ð", "æ", "t"], "these": ["ð", "i", "z"],
    "those": ["ð", "o", "z"], "there": ["ð", "ɛ", "r"],
    "then": ["ð", "ɛ", "n"], "than": ["ð", "æ", "n"],
    "them": ["ð", "ɛ", "m"], "they": ["ð", "e"],
    "be": ["b", "i"], "me": ["m", "i"], "are": ["a", "r"], "or": ["ɔ", "r"],
    "one": ["w", "ʌ", "n"], "once": ["w", "ʌ", "n", "s"],
    "some": ["s", "ʌ", "m"], "come": ["k", "ʌ", "m"],
    "done": ["d", "ʌ", "n"], "love": ["l", "ʌ", "v"],
    "have": ["h", "æ", "v"], "said": ["s", "ɛ", "d"],
    "over": ["o", "v", "ə", "r"], "here": ["h", "i", "r"],
    "were": ["w", "ə", "r"], "hello": ["h", "ə", "l", "o"],
    "world": ["w", "ə", "r", "l", "d"],
}


def en_mot(mot):
    """Mot anglais → liste de symboles (règles minimales + petit lexique
    des mots très fréquents et irréguliers)."""
    mot = mot.strip().lower()
    if not mot:
        return []
    if mot in LEXIQUE_EN:
        return list(LEXIQUE_EN[mot])
    t = _doubles(_a_z(mot))
    out, i, n = [], 0, len(t)
    while i < n:
        ch, deux, trois = t[i], t[i:i + 2], t[i:i + 3]
        # --- trigrammes ---
        if trois == "igh":
            out.extend(["a", "i"]); i += 3; continue          # « high » → hai
        if trois == "tch":
            out.extend(["t", "ʃ"]); i += 3; continue
        if trois == "dge":
            out.append("dʒ"); i += 3; continue
        if trois in ("air", "are"):
            out.extend(["ɛ", "r"]); i += 3; continue
        if trois == "ere":
            out.extend(["i", "r"]); i += 3; continue
        if trois == "ire":
            out.extend(["a", "i", "r"]); i += 3; continue
        if trois == "ore":
            out.extend(["ɔ", "r"]); i += 3; continue
        if trois == "ure":
            out.extend(["j", "ʊ", "r"]); i += 3; continue
        # --- digrammes vocaliques ---
        if deux in ("ea", "ee", "ei"):
            out.append("i"); i += 2; continue
        if deux in ("ai", "ay"):
            out.append("e"); i += 2; continue
        if deux == "ey":
            out.append("i"); i += 2; continue
        if deux in ("au", "aw"):
            out.append("ɔ"); i += 2; continue
        if deux == "ou":
            if i == 0 and mot.startswith("you"):
                out.append("ʊ"); i += 2; continue
            out.extend(["a", "u"]); i += 2; continue          # « out » → aut
        if deux == "ow":
            out.append("o"); i += 2; continue
        if deux in ("oi", "oy"):
            out.extend(["ɔ", "i"]); i += 2; continue
        if deux in ("oo", "oa"):
            out.append("u" if deux == "oo" else "o"); i += 2; continue
        if deux == "ar":
            out.extend(["a", "r"]); i += 2; continue
        if deux == "or":
            out.extend(["ɔ", "r"]); i += 2; continue
        if deux in ("ir", "ur", "yr"):
            out.extend(["ə", "r"]); i += 2; continue
        if deux == "er":
            if i + 2 == n:
                out.append("ə")                               # « over » final
            else:
                out.extend(["ə", "r"])
            i += 2; continue
        # --- digrammes consonantiques ---
        if deux == "sh":
            out.append("ʃ"); i += 2; continue
        if deux == "th":
            out.append("θ"); i += 2; continue
        if deux == "ch":
            out.extend(["t", "ʃ"]); i += 2; continue
        if deux == "ph":
            out.append("f"); i += 2; continue
        if deux == "wh":
            out.append("w"); i += 2; continue
        if deux == "ck":
            out.append("k"); i += 2; continue
        if deux == "kn" and i == 0:
            out.append("n"); i += 2; continue
        if deux == "wr" and i == 0:
            out.append("r"); i += 2; continue
        if deux == "qu":
            out.extend(["k", "w"]); i += 2; continue
        if deux == "ng":
            out.append("ŋ"); i += 2; continue
        if deux == "nk":
            out.extend(["ŋ", "k"]); i += 2; continue
        if deux == "dg":
            out.append("dʒ"); i += 2; continue
        if deux == "gh":
            if i == 0:
                out.append("g")
            i += 2; continue
        # --- lettres simples ---
        if ch == "c":
            out.append("s" if _semi(t, i) and t[i + 1] in "eiy" else "k")
            i += 1; continue
        if ch == "g":
            out.append("dʒ" if _semi(t, i) and t[i + 1] in "eiy" else "g")
            i += 1; continue
        if ch == "s":
            entre = 0 < i < n - 1 and t[i - 1] in _VOY and t[i + 1] in _VOY
            out.append("z" if entre else "s"); i += 1; continue
        if ch == "x":
            out.extend(["k", "s"]); i += 1; continue
        if ch == "j":
            out.append("dʒ"); i += 1; continue
        if ch == "y":
            if i == 0 or _semi(t, i):
                out.append("j")
            else:
                out.append("i")
            i += 1; continue
        if ch == "i" and _semi(t, i):
            out.extend(["a", "i"]); i += 1; continue          # « radio » → ædi
        if ch == "e" and i == n - 1:
            if out and out[-1] in set("aeiouyæɛɔʌə"):
                out.append("i")                               # « movie » → i
            elif out and out[-1] == "l":
                out.append("ə")                               # « little » → lə
            elif out:
                pass                                          # consonne+e : muet
            else:
                out.append("ə")
            i += 1; continue
        if ch == "i":
            out.append("i"); i += 1; continue                 # i simple
        if ch in "aeou":
            out.append({"a": "æ", "e": "ɛ", "o": "ɔ", "u": "ʌ"}[ch])
            i += 1; continue
        if ch in _MARQUES:
            out.append(_MARQUES[ch]); i += 1; continue
        if ch in _CONS:
            out.append(ch); i += 1; continue
        i += 1                                                # sécurité
    return out


# ---- API publique -------------------------------------------------------------
_RE_MOTS = re.compile(r"([A-Za-zÀ-ÿ']+)|([,;:.!?]+)")
_FORCE_SIL = {" ": 0, ",": 1, ".": 2}


def g2p(texte, langue="fr"):
    """Texte → liste de symboles avec silences («  » = pause mot, « , » =
    pause courte, « . » = fin de phrase). Fonction pure, déterministe.
    Les chiffres sont ignorés (LJSpeech fournit le texte normalisé)."""
    fn = fr_mot if langue == "fr" else en_mot
    brut = []
    for m in _RE_MOTS.finditer(texte):
        if m.group(1):
            brut.extend(fn(m.group(1)))
            brut.append(" ")
        else:
            for c in m.group(2):
                brut.append("," if c in ",;:" else ".")
    # fusion des silences (le plus fort gagne), suppression en bordure
    syms = []
    for s in brut:
        if s in _FORCE_SIL:
            if not syms:
                continue
            if syms[-1] in _FORCE_SIL:
                if _FORCE_SIL[s] > _FORCE_SIL[syms[-1]]:
                    syms[-1] = s
                continue
        syms.append(s)
    while syms and syms[-1] in _FORCE_SIL:
        syms.pop()
    return syms


def symboles_vers_ids(syms, sos_eos=False):
    """Liste de symboles → ids (vocab fixé ; inconnu → <unk>)."""
    ids = [SYM2ID.get(s, UNK_ID) for s in syms]
    return ([SOS_ID] + ids + [EOS_ID]) if sos_eos else ids


def texte_vers_ids(texte, langue="fr", sos_eos=True):
    """Texte brut → ids pour Tacotron2 (<sos> ... <eos> par défaut)."""
    return symboles_vers_ids(g2p(texte, langue), sos_eos)


def ids_vers_symboles(ids):
    """Réciproque (diagnostic) : ids → symboles."""
    return [VOCAB[i] if 0 <= i < N_SYM else "<unk>" for i in ids]

# ====================== audio déterministe (mel / Griffin-Lim) ===============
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

# ============================== Tacotron2 ====================================
import torch
import torch.nn as nn
import torch.nn.functional as F


E = 512            # dimension encodeur / mémoire d'attention
DEC = 1024         # dimension des LSTM de décodeur (standard Tacotron2)
N_MELS = 80        # bins mel
R = 2              # frames mel prédites par pas de décodeur
PRENET = 256       # dimension du prenet
ATT_CACHE = 128    # dimension des projections d'attention
ATT_FILTRES = 32   # filtres de la conv location
ATT_KERNEL = 31    # kernel de la conv location
MAX_FRAMES = 1000  # plafond de frames en inférence (~23 s)


class Encodeur(nn.Module):
    """3 convs k=5 (512, padding 2) + BLSTM 256 (sortie 512)."""

    def __init__(self, n_sym=N_SYM, dim=E):
        super().__init__()
        self.convs = nn.ModuleList()
        for _ in range(3):
            self.convs.append(nn.Sequential(
                nn.Conv1d(dim, dim, 5, 1, 2), nn.BatchNorm1d(dim),
                nn.ReLU(inplace=True), nn.Dropout(0.5)))
        self.blstm = nn.LSTM(dim, dim // 2, batch_first=True,
                             bidirectional=True)

    def forward(self, emb, in_lens=None):
        # emb : (B, T, E) → mémoire (B, T, E)
        h = emb.transpose(1, 2)
        for c in self.convs:
            h = c(h)
        h = h.transpose(1, 2)
        if in_lens is not None:
            emp = nn.utils.rnn.pack_padded_sequence(
                h, in_lens.cpu(), batch_first=True, enforce_sorted=False)
            out, _ = self.blstm(emp)
            out, _ = nn.utils.rnn.pad_packed_sequence(
                out, batch_first=True, total_length=h.shape[1])
        else:
            out, _ = self.blstm(h)
        return out


class Prenet(nn.Module):
    """2 couches linéaires 256 + ReLU + dropout 0,5 (dropout volontairement
    maintenu à l'inférence — robustesse, convention Tacotron2)."""

    def __init__(self, entree=N_MELS * R, dim=PRENET, p=0.5):
        super().__init__()
        self.l1 = nn.Linear(entree, dim)
        self.l2 = nn.Linear(dim, dim)
        self.drop = nn.Dropout(p)

    def forward(self, x):
        x = self.drop(F.relu(self.l1(x)))
        return self.drop(F.relu(self.l2(x)))


class AttentionLocation(nn.Module):
    """Location-sensitive : e = v^T tanh(Wq·q + Wk·k + Wl·conv(aligns))."""

    def __init__(self, dim_mem=E, dim_q=DEC, cache=ATT_CACHE):
        super().__init__()
        self.conv = nn.Conv1d(2, ATT_FILTRES, ATT_KERNEL, 1,
                              padding=ATT_KERNEL // 2)
        self.lin_loc = nn.Linear(ATT_FILTRES, cache, bias=False)
        self.lin_q = nn.Linear(dim_q, cache, bias=False)
        self.lin_mem = nn.Linear(dim_mem, cache, bias=False)
        self.v = nn.Linear(cache, 1, bias=False)

    def forward(self, query, memoire, prev_align, cum_align, mask=None):
        loc = torch.stack([prev_align, cum_align], dim=1)      # (B, 2, T)
        trait = self.lin_loc(self.conv(loc).transpose(1, 2))    # (B, T, C)
        e = self.v(torch.tanh(self.lin_q(query).unsqueeze(1)
                              + self.lin_mem(memoire) + trait)).squeeze(-1)
        if mask is not None:
            # finof du dtype courant : -1e9 déborde en Half (max 65504) —
            # crash c10::Half constaté sur T4 sous AMP (kernel v1)
            e = e.masked_fill(mask, torch.finfo(e.dtype).min)
        align = torch.softmax(e, dim=-1)
        contexte = torch.bmm(align.unsqueeze(1), memoire).squeeze(1)
        return contexte, align


class Postnet(nn.Module):
    """5 convs k=5 (512) + BN + tanh + dropout, résiduel : retourne le
    delta à ajouter au mel brut."""

    def __init__(self, n_mels=N_MELS, dim=512):
        super().__init__()
        dims = [n_mels] + [dim] * 4 + [n_mels]
        self.convs = nn.ModuleList()
        for i in range(5):
            self.convs.append(nn.Sequential(
                nn.Conv1d(dims[i], dims[i + 1], 5, 1, 2),
                nn.BatchNorm1d(dims[i + 1]),
                nn.Tanh() if i < 4 else nn.Identity(),
                nn.Dropout(0.5)))

    def forward(self, x):
        y = x
        for c in self.convs:
            y = c(y)
        return y


class Tacotron2(nn.Module):
    """Tacotron2 complet : ids de phonèmes (g2p gen3) → mel normalisé [0,1]."""

    def __init__(self, n_sym=N_SYM, n_mels=N_MELS, r=R, dim=E):
        super().__init__()
        self.r = r
        self.n_mels = n_mels
        self.embed = nn.Embedding(n_sym, dim, padding_idx=PAD_ID)
        self.encodeur = Encodeur(n_sym, dim)
        self.prenet = Prenet(n_mels * r)
        self.att = AttentionLocation(dim, DEC)
        # nn.LSTM seq_len=1 (pas à pas) : LSTMCell batched est cassée sous
        # torch 2.16 (hidden retournés en 1D / c manquant)
        self.lstm1 = nn.LSTM(PRENET + dim, DEC, batch_first=True)
        self.lstm2 = nn.LSTM(DEC + dim, DEC, batch_first=True)
        self.mel_proj = nn.Linear(DEC, n_mels * r)
        self.stop_proj = nn.Linear(DEC, 1)
        self.postnet = Postnet(n_mels)
        self._init_poids()

    def _init_poids(self):
        """Init déterministe : xavier uniform (convs/linears), normal sur
        l'embedding (padding forcé à zéro)."""
        for m in self.modules():
            if isinstance(m, (nn.Conv1d, nn.Conv2d, nn.Linear)):
                nn.init.xavier_uniform_(m.weight)
                if m.bias is not None:
                    nn.init.zeros_(m.bias)
        nn.init.normal_(self.embed.weight, 0.0, 0.3)
        with torch.no_grad():
            self.embed.weight[PAD_ID].fill_(0.0)

    def _etats(self, memoire):
        """États du décodeur pour une utterance du batch (h/c de shape
        (1, B, DEC) — nn.LSTM à une couche)."""
        b = memoire.shape[0]
        z = memoire.new_zeros
        return {"memoire": memoire,
                "l1": (z(1, b, DEC), z(1, b, DEC)),
                "l2": (z(1, b, DEC), z(1, b, DEC)),
                "ctx": z(b, E),
                "align": z(b, memoire.shape[1]),
                "cum": z(b, memoire.shape[1])}

    def decode_pas(self, mel_r, s, mask):
        """Un pas : prenet → LSTM1 → attention → LSTM2 → (mel r frames,
        stop-logit). Met à jour les états in-place (align, cum, ctx)."""
        pre = self.prenet(mel_r)
        x1, s["l1"] = self.lstm1(
            torch.cat([pre, s["ctx"]], dim=1).unsqueeze(1), s["l1"])
        x1 = x1.squeeze(1)
        ctx, align = self.att(x1, s["memoire"], s["align"], s["cum"], mask)
        s["align"] = align
        s["cum"] = s["cum"] + align
        s["ctx"] = ctx
        x2, s["l2"] = self.lstm2(
            torch.cat([x1, ctx], dim=1).unsqueeze(1), s["l2"])
        x2 = x2.squeeze(1)
        return self.mel_proj(x2), self.stop_proj(x2)

    def forward(self, ids, mels, in_lens=None, out_lens=None):
        """Teacher forcing. ids (B, T_in), mels (B, 80, T_mel) →
        (mel_lin (B,80,T), mel_post, stop_logits (B, T_dec), out_lens)."""
        b = ids.shape[0]
        t_mel = (mels.shape[2] // self.r) * self.r
        mels = mels[:, :, :t_mel]
        memoire = self.encodeur(self.embed(ids), in_lens)
        mask = None
        if in_lens is not None:
            mask = (torch.arange(memoire.shape[1], device=ids.device)
                    .unsqueeze(0) >= in_lens.to(ids.device).unsqueeze(1))
        s = self._etats(memoire)
        t_dec = t_mel // self.r
        # cibles découpées en chunks de r frames : (B, T_dec, 80*r)
        cibles_r = mels.view(b, self.n_mels * self.r, t_dec).transpose(1, 2)
        preds, stops = [], []
        for t in range(t_dec):
            mel_p, stop = self.decode_pas(cibles_r[:, t], s, mask)
            preds.append(mel_p)
            stops.append(stop)
        mel_lin = torch.stack(preds, dim=1)              # (B, T_dec, 80*r)
        mel_lin = mel_lin.reshape(b, t_dec * self.r, self.n_mels).transpose(1, 2)
        stop_logits = torch.cat(stops, dim=1)            # (B, T_dec)
        mel_post = mel_lin + self.postnet(mel_lin)
        if out_lens is None:
            out_lens = torch.full((b,), t_dec, dtype=torch.long)
        else:
            out_lens = (out_lens // self.r).clamp(max=t_dec)
        return mel_lin, mel_post, stop_logits, out_lens

    @torch.no_grad()
    def inference(self, ids, seuil=0.5, max_frames=MAX_FRAMES):
        """Génération pas à pas : arrêt quand sigmoid(stop) > seuil, plafond
        max_frames. Retourne (mel postnet (80, T), scores stop (T,))."""
        precedent = self.training
        self.eval()
        self.prenet.train()   # dropout du prenet maintenu (robustesse)
        assert ids.shape[0] == 1, "inférence mono-utterance (batch 1)"
        device = ids.device
        memoire = self.encodeur(self.embed(ids))
        s = self._etats(memoire)
        go = memoire.new_zeros(1, self.n_mels * self.r)
        mels, stops = [], []
        for _ in range(max_frames // self.r):
            mel_p, stop = self.decode_pas(go, s, None)
            mels.append(mel_p)
            stops.append(torch.sigmoid(stop))
            go = mel_p
            if stops[-1].item() > seuil:
                break
        self.train(precedent)
        mel = torch.cat(mels, dim=1).reshape(-1, self.n_mels).t()  # (80, T)
        return mel, torch.cat(stops, dim=1).squeeze(-1)


def perte_tacotron(mel_lin, mel_post, stop_logits, mels, out_lens):
    """Perte : L1 mel (brut + postnet) masquée sur les frames valides +
    BCE stop-token (0 partout, 1 sur la dernière frame valide de chaque
    utterance). Retourne (perte totale, détails par terme)."""
    b, _, t_mel = mels.shape
    device = mels.device
    t_dec = stop_logits.shape[1]
    t_valid = min(mel_lin.shape[2], t_mel)
    masque = (torch.arange(t_valid, device=device).unsqueeze(0)
              < out_lens.to(device).unsqueeze(1)).float()
    l_mel = (F.l1_loss(mel_lin[:, :, :t_valid], mels[:, :, :t_valid],
                       reduction="none")
             * masque.unsqueeze(1)).sum() / (masque.sum() * N_MELS + 1e-8)
    l_post = (F.l1_loss(mel_post[:, :, :t_valid], mels[:, :, :t_valid],
                        reduction="none")
              * masque.unsqueeze(1)).sum() / (masque.sum() * N_MELS + 1e-8)
    cibles = torch.zeros_like(stop_logits)
    idx = (out_lens.to(device) - 1).clamp(min=0, max=t_dec - 1)
    cibles[torch.arange(b, device=device), idx] = 1.0
    l_stop = F.binary_cross_entropy_with_logits(stop_logits, cibles)
    total = l_mel + l_post + l_stop
    return total, {"mel": l_mel.item(), "post": l_post.item(),
                   "stop": l_stop.item()}

# ====================== pipeline d'entraînement du kernel ====================

def trouver_dataset():
    """Dataset LJSpeech attaché : chemin confirmé (slug mathurinache/the-lj-speech-dataset), sinon
    recherche d'un metadata.csv + wavs/ dans /kaggle/input."""
    connu = "/kaggle/input/the-lj-speech-dataset/LJSpeech-1.1"
    if os.path.exists(os.path.join(connu, "metadata.csv")):
        return connu
    for rac, _, files in os.walk("/kaggle/input"):
        if "metadata.csv" in files and os.path.isdir(
                os.path.join(rac, "wavs")):
            return rac
    return None


def charger_donnees(base, max_ids=200, min_ids=4):
    """metadata.csv (id|texte|texte NORMALISÉ col. 2) → [(wav, ids)] triée
    par longueur (batches homogènes). g2p EN minimal : sans prétention."""
    recs, n_total = [], 0
    with open(os.path.join(base, "metadata.csv"), encoding="utf-8") as f:
        for ligne in f:
            morceaux = ligne.strip().split("|")
            if len(morceaux) < 3:
                continue
            n_total += 1
            wav = os.path.join(base, "wavs", morceaux[0].strip() + ".wav")
            if not os.path.exists(wav):
                continue
            ids = texte_vers_ids(morceaux[2], "en")
            if not (min_ids <= len(ids) <= max_ids):
                continue
            recs.append((wav, ids))
    recs.sort(key=lambda r: len(r[1]))
    log(f"dataset : {len(recs)}/{n_total} utterances utilisables")
    return recs


def preparer_batch(batch):
    """(wav, ids)×B → tenseurs paddés (mel précalculé à la volée)."""
    mels, idss, out_lens = [], [], []
    for wav, ids in batch:
        audio, _ = lire_wav(wav)
        mel = extraire_mel(audio)[:, :MAX_TRAIN_FRAMES]
        mels.append(mel)
        out_lens.append(mels[-1].shape[1])
        idss.append(ids)
    t_max = ((max(out_lens) + R - 1) // R) * R
    mel_t = np.zeros((len(batch), N_MELS, t_max), dtype=np.float32)
    for i, m in enumerate(mels):
        mel_t[i, :, :m.shape[1]] = m
    l_max = max(len(x) for x in idss)
    ids_t = np.full((len(batch), l_max), PAD_ID, dtype=np.int64)
    in_lens = []
    for i, x in enumerate(idss):
        ids_t[i, :len(x)] = x
        in_lens.append(len(x))
    return (torch.from_numpy(ids_t), torch.from_numpy(mel_t),
            torch.tensor(in_lens), torch.tensor(out_lens))


def synthetiser_echantillons(model, step):
    """2 phrases de test → ids → inference → Griffin-Lim → samples/ (wav)."""
    os.makedirs(SAMPLES, exist_ok=True)
    model.eval()
    for i, phrase in enumerate(PHRASES_TEST):
        ids = torch.tensor(texte_vers_ids(phrase, "en"), dtype=torch.long,
                           device=DEVICE).unsqueeze(0)
        mel, _ = model.inference(ids)
        audio = griffin_lim(mel.cpu().numpy())
        cible = os.path.join(SAMPLES, f"step{step}_{i}.wav")
        ecrire_wav(cible, audio)
        log(f"échantillon step {step} n°{i} : «{phrase[:38]}» → "
            f"{mel.shape[1]} frames, {len(audio) / SR:.1f} s → {cible}")
    model.train()


def sauver(model, opt, scaler, step, courbe):
    """Checkpoint (modèle + opt + scaler + step) et train_log.json."""
    ck = {"model": model.state_dict(), "opt": opt.state_dict(),
          "scaler": scaler.state_dict(), "step": step,
          "courbe": courbe[-500:],
          "params": sum(p.numel() for p in model.parameters())}
    cible = os.path.join(OUT, "gen3ia-tts-taco.pt")
    torch.save(ck, cible)
    with open(os.path.join(OUT, "train_log.json"), "w",
              encoding="utf-8") as f:
        json.dump({"dataset": "mathurinache/the-lj-speech-dataset", "step": step,
                   "params_millions": round(ck["params"] / 1e6, 1),
                   "courbe": courbe[-500:]}, f, ensure_ascii=False)
    log(f"checkpoint sauvegardé : {cible} (step {step})")


# ------------------------- sonde mémoire (v5) -------------------------
def sonde_memoire():
    """Diagnostique l'OOM permanent du T4 constaté au kernel v4 (10,79 GiB
    alloués bloqués dès le pas 76) : mémoire GPU après CHAQUE sous-module
    du forward train, avec/sans autocast, batch réduit."""
    m = Tacotron2().to(DEVICE)
    m.train()
    rng = np.random.default_rng(7)
    audio = 0.2 * rng.standard_normal(700 * 256 + 1024).astype(np.float32)
    mel = extraire_mel(audio)[:, :MAX_TRAIN_FRAMES]
    ids = texte_vers_ids("the quick brown fox jumps over the lazy dog.", "en")

    def mem(libelle):
        torch.cuda.synchronize()
        log(f"SONDE {libelle} : alloué "
            f"{torch.cuda.memory_allocated() / 2**30:.2f} GiB "
            f"(pic {torch.cuda.max_memory_allocated() / 2**30:.2f})")

    hooks = {}
    mods = {"encodeur": m.encodeur, "prenet": m.prenet, "lstm1": m.lstm1,
            "att": m.att, "lstm2": m.lstm2, "mel_proj": m.mel_proj,
            "stop_proj": m.stop_proj, "postnet": m.postnet}

    def fabrique(nom):
        def h(mod, ent, sor):
            tens = [t for t in (sor if isinstance(sor, tuple) else (sor,))
                    if torch.is_tensor(t)]
            if tens:
                n = sum(t.numel() * t.element_size() for t in tens) / 2**20
                hooks[nom] = hooks.get(nom, 0.0) + n
                mem(f"après {nom} (+{n:.1f} MiB)")
        return h
    for nom, mod in mods.items():
        mod.register_forward_hook(fabrique(nom))

    mem("modèle sur GPU (poids)")
    for autocast_actif, batch in ((True, BATCH), (False, BATCH), (True, 2)):
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()
        ids_t = torch.from_numpy(np.stack(
            [np.array(ids, dtype=np.int64)] * batch)).to(DEVICE)
        mels_t = torch.from_numpy(np.stack([mel] * batch)).to(DEVICE)
        il = torch.full((batch,), len(ids), dtype=torch.long).to(DEVICE)
        ol = torch.full((batch,), mels_t.shape[2], dtype=torch.long).to(DEVICE)
        mem(f"-- essai batch={batch} autocast={autocast_actif} : avant")
        with torch.amp.autocast("cuda", dtype=torch.float16,
                                enabled=autocast_actif):
            a, b, c, d = m(ids_t, mels_t, il, ol)
        mem(f"-- essai batch={batch} autocast={autocast_actif} : après forward")
        (a.sum() + b.sum() + c.sum()).backward()
        mem(f"-- essai batch={batch} autocast={autocast_actif} : après backward")
        m.zero_grad(set_to_none=True)
        del a, b, c, d, ids_t, mels_t, il, ol
        torch.cuda.empty_cache()
    log("SONDE fin — total MiB par module : "
        + ", ".join(f"{k}={v:.0f}" for k, v in hooks.items()))


def main():
    log("=== GEN3IA TTS — Tacotron2 sur LJSpeech — démarrage ===")
    if os.environ.get("MEMPROBE") == "1":
        sonde_memoire()
        return
    base = trouver_dataset()
    if base is None:
        log("ABANDON : aucun dataset LJSpeech (metadata.csv + wavs) attaché")
        return
    log(f"dataset LJSpeech : {base}")
    model = Tacotron2().to(DEVICE)
    n_par = sum(p.numel() for p in model.parameters())
    log(f"paramètres Tacotron2 : {n_par / 1e6:.1f} M")
    opt = torch.optim.AdamW(model.parameters(), lr=LR)
    scaler = torch.amp.GradScaler(DEVICE)
    step, courbe = 0, []

    rep = os.environ.get("RESUME_DIR")
    if rep:
        p = os.path.join(rep, "gen3ia-tts-taco.pt")
        if os.path.exists(p):
            ck = torch.load(p, map_location=DEVICE, weights_only=False)
            model.load_state_dict(ck["model"])
            opt.load_state_dict(ck["opt"])
            scaler.load_state_dict(ck["scaler"])
            step = ck.get("step", 0)
            courbe = ck.get("courbe", [])
            log(f"REPRISE depuis {p} (step {step})")
        else:
            log(f"RESUME_DIR={rep} sans checkpoint — départ à zéro")

    recs = charger_donnees(base)
    rng = random.Random(SEED)
    model.train()
    t0 = time.time()
    budget = TIME_MINUTES * 60
    cum, n_los, t_ref = 0.0, 0, time.time()
    while time.time() - t0 < budget:
        batches = [recs[i:i + BATCH]
                   for i in range(0, len(recs) - BATCH + 1, BATCH)]
        rng.shuffle(batches)
        for batch in batches:
            # v4 : résilience OOM — on logue la mémoire GPU et on SAUTE le
            # batch au lieu de crasher le kernel entier.
            try:
                ids, mels, in_lens, out_lens = preparer_batch(batch)
                ids, mels = ids.to(DEVICE), mels.to(DEVICE)
                in_lens, out_lens = in_lens.to(DEVICE), out_lens.to(DEVICE)
                with torch.amp.autocast("cuda", dtype=torch.float16,
                                        enabled=AMP):
                    mel_lin, mel_post, stops, ol = model(
                        ids, mels, in_lens, out_lens)
                    loss, det = perte_tacotron(mel_lin, mel_post, stops,
                                               mels, ol)
                if step == 0:
                    log(f"mem après 1er forward : "
                        f"{torch.cuda.memory_allocated() / 2**30:.2f} GiB "
                        f"(pic {torch.cuda.max_memory_allocated() / 2**30:.2f})")
                opt.zero_grad(set_to_none=True)
                scaler.scale(loss).backward()
                if step == 0:
                    log(f"mem après 1er backward : "
                        f"{torch.cuda.memory_allocated() / 2**30:.2f} GiB "
                        f"(pic {torch.cuda.max_memory_allocated() / 2**30:.2f})")
                scaler.unscale_(opt)
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                scaler.step(opt)
                scaler.update()
            except torch.OutOfMemoryError:
                torch.cuda.empty_cache()
                opt.zero_grad(set_to_none=True)
                log(f"OOM pas {step} — batch sauté (alloué "
                    f"{torch.cuda.memory_allocated() / 2**30:.2f} GiB, "
                    f"pic {torch.cuda.max_memory_allocated() / 2**30:.2f})")
                continue
            step += 1
            cum += loss.item()
            n_los += 1
            if step % LOG_EVERY == 0:
                dt = max(time.time() - t_ref, 1e-6)
                reste = budget - (time.time() - t0)
                moy = cum / n_los
                courbe.append({"step": step, "loss": round(moy, 4)})
                log(f"step {step} loss={moy:.4f} (mel {det['mel']:.4f} "
                    f"post {det['post']:.4f} stop {det['stop']:.4f}) "
                    f"{LOG_EVERY / dt:.2f} it/s "
                    f"ETA {max(reste, 0) / 60:.0f} min")
                cum, n_los = 0.0, 0
                t_ref = time.time()
            if step % SAMPLE_EVERY == 0:
                synthetiser_echantillons(model, step)
                t_ref = time.time()
            if step % SAVE_EVERY == 0:
                sauver(model, opt, scaler, step, courbe)
            if time.time() - t0 >= budget:
                break
    sauver(model, opt, scaler, step, courbe)
    log(f"=== terminé : {step} steps en "
        f"{(time.time() - t0) / 60:.0f} min ===")


if __name__ == "__main__":
    main()

