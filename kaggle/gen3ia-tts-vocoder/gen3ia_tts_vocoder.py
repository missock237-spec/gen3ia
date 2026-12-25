#!/usr/bin/env python3
"""gen3ia — kernel GPU Kaggle : entraînement du vocodeur HiFi-GAN v1 de
gen3-tts (étape 2) sur mels GT de LJSpeech-1.1 (dataset Kaggle mathurinache/the-lj-speech-dataset —
confirmé : wavs/ + metadata.csv). 100 % from scratch, pur PyTorch :
générateur (ups ×8,×8,×2,×2 + MRF 3/7/11) + discriminateurs MPD (2,3,5,7,11)
et MSD. Pertes : mel L1 + hinge + feature matching. Honnêteté : aucune API
d'IA distante. Sorties : /kaggle/working/gen3ia-tts-hifi.pt (checkpoint,
reprise via env RESUME_DIR), samples/ (wav d'écoute), train_log.json.
Budget : TIME_MINUTES (défaut 480 min). AdamW 2e-4 (gen) / 1e-6 (disc),
segment 8192 échantillons, batch 16."""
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

BATCH = 16
SEGMENT = 8192          # échantillons audio par exemple (≈ 0,37 s à 22 kHz)
LR_G, LR_D = 2e-4, 1e-6
TIME_MINUTES = float(os.environ.get("TIME_MINUTES", "480"))
SAVE_EVERY = 2000       # checkpoint périodique
LISTEN_EVERY = 10000    # vocodisation d'écoute de 2 mels GT
LOG_EVERY = 100         # log pertes + débit + ETA
OUT = "/kaggle/working"
SAMPLES = os.path.join(OUT, "samples")
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"


def log(msg):
    print(f"[{int(time.time())}] {msg}", flush=True)


# ====================== audio déterministe (mel / WAV) =======================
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

# ====================== HiFi-GAN from scratch (+ pertes) =====================
import torch
import torch.nn as nn
import torch.nn.functional as F

LEAKY = 0.1          # pente LeakyReLU partout
N_MELS = 80          # bins mel d'entrée (convention gen3-tts)
# Version COMPACTE assumée du v1 : 128 canaux initiaux (la consigne gen3-tts
# ; le v1 officiel utilise 512 → ~14 M de params, trop lourd pour 8 h de
# kernel T4). Le reste suit le v1 : ups ×8,×8,×2,×2, MRF 3/7/11, dil 1/3/5.
CH = 128
UPS_RATES = (8, 8, 2, 2)      # facteurs d'upsampling (produit = 256 = hop)
UPS_KERNELS = (16, 16, 4, 4)  # kernels des ConvTranspose1d
MRF_KERNELS = (3, 7, 11)      # kernels des ResBlocks du MRF
MRF_DILATIONS = (1, 3, 5)     # dilations des ResBlocks
MPD_PERIODS = (2, 3, 5, 7, 11)  # périodes du discriminateur multi-période


class ResBloc(nn.Module):
    """ResBlock type I : 2 convs dilatées (kernel k, dilation d) + LReLU."""

    def __init__(self, ch, k, d):
        super().__init__()
        pad = (k * d - d) // 2
        self.c1 = nn.Conv1d(ch, ch, k, 1, pad, dilation=d)
        self.c2 = nn.Conv1d(ch, ch, k, 1, pad, dilation=d)

    def forward(self, x):
        y = F.leaky_relu(self.c1(x), LEAKY)
        y = self.c2(y)
        return x + y


class MRF(nn.Module):
    """Multi-Receptive-Field Fusion : somme des sorties des ResBlocks."""

    def __init__(self, ch, kernels=MRF_KERNELS, dilations=MRF_DILATIONS):
        super().__init__()
        self.blocs = nn.ModuleList(
            [nn.Sequential(*[ResBloc(ch, k, d) for d in dilations])
             for k in kernels])

    def forward(self, x):
        ys = [b(x) for b in self.blocs]
        return sum(ys) / len(ys)


class GenerateurHiFi(nn.Module):
    """Générateur : conv initiale 80→128, 4 upsamplers transposés + MRF,
    sortie tanh mono (1 canal). Mel (B, 80, T) → audio (B, 1, T*256)."""

    def __init__(self, n_mels=N_MELS, ch=CH, up_rates=UPS_RATES,
                 up_kernels=UPS_KERNELS):
        super().__init__()
        self.conv_pre = nn.Conv1d(n_mels, ch, 7, 1, 3)
        self.ups = nn.ModuleList()
        self.mrfs = nn.ModuleList()
        c = ch
        for r, k in zip(up_rates, up_kernels):
            self.ups.append(nn.ConvTranspose1d(
                c, c // 2, k, r, padding=(k - r) // 2))
            self.mrfs.append(MRF(c // 2))
            c //= 2
        self.conv_post = nn.Conv1d(c, 1, 7, 1, 3)

    def forward(self, mel):
        x = self.conv_pre(mel)
        for up, mrf in zip(self.ups, self.mrfs):
            x = F.leaky_relu(x, LEAKY)
            x = mrf(up(x))
        return torch.tanh(self.conv_post(x))


class DiscPeriode(nn.Module):
    """Sous-discriminateur d'une période : reshape (B, 1, T/p, p) → convs 2D.
    Retourne (logits, cartes de caractéristiques) pour le feature matching."""

    def __init__(self, p):
        super().__init__()
        self.p = p
        dims = [1, 32, 128, 512, 1024]
        self.convs = nn.ModuleList([
            nn.Conv2d(dims[i], dims[i + 1], (5, 1), (3, 1),
                      padding=(2, 0))
            for i in range(len(dims) - 1)])
        self.conv_fin = nn.Conv2d(1024, 1024, (3, 1), 1, padding=(1, 0))
        self.sortie = nn.Linear(1024, 1)

    def forward(self, x):
        # x (B, T) → (B, 1, T//p, p)
        b, t = x.shape
        if t % self.p:
            x = F.pad(x, (0, self.p - t % self.p))
            t = x.shape[1]
        x = x.view(b, 1, t // self.p, self.p)
        feats = []
        for c in self.convs:
            x = F.leaky_relu(c(x), LEAKY)
            feats.append(x)
        x = F.leaky_relu(self.conv_fin(x), LEAKY)
        feats.append(x)
        logits = self.sortie(x.flatten(2).mean(-1))   # (B, 1024) → verdict
        return logits.flatten(1), feats


class MultiPeriodDiscriminator(nn.Module):
    """MPD v1 : un sous-discriminateur par période (2, 3, 5, 7, 11)."""

    def __init__(self, periods=MPD_PERIODS):
        super().__init__()
        self.discriminateurs = nn.ModuleList(
            [DiscPeriode(p) for p in periods])

    def forward(self, audio):
        outs, feats = [], []
        for d in self.discriminateurs:
            o, f = d(audio.squeeze(1))
            outs.append(o)
            feats.append(f)
        return outs, feats


class DiscEchelle(nn.Module):
    """Sous-discriminateur mono-échelle (convs 1D type v1, sortie conv)."""

    def __init__(self):
        super().__init__()
        g = [1, 4, 8, 16, 16]   # groupes par conv (v1 : la 5e a groups=16)
        dims = [(1, 16, 15, 1), (16, 64, 41, 4), (64, 128, 41, 4),
                (128, 512, 41, 4), (512, 1024, 41, 1)]
        self.convs = nn.ModuleList([
            nn.Conv1d(i, o, k, s, k // 2, groups=g[i0] if i0 < len(g) else 1)
            for i0, (i, o, k, s) in enumerate(dims)])
        self.c6 = nn.Conv1d(1024, 1024, 5, 1, 2)
        self.c7 = nn.Conv1d(1024, 1, 3, 1, 1)

    def forward(self, x):
        feats = []
        for c in self.convs:
            x = F.leaky_relu(c(x), LEAKY)
            feats.append(x)
        x = F.leaky_relu(self.c6(x), LEAKY)
        feats.append(x)
        logits = self.c7(x)
        return logits, feats


class MultiScaleDiscriminator(nn.Module):
    """MSD : 3 échelles (audio brut, moyenné /2, moyenné /4)."""

    def __init__(self):
        super().__init__()
        self.d0 = DiscEchelle()
        self.d1 = DiscEchelle()
        self.d2 = DiscEchelle()
        self.pool1 = nn.AvgPool1d(4, 2, padding=2)
        self.pool2 = nn.AvgPool1d(4, 2, padding=2)

    def forward(self, audio):
        # (B, 1, L) requis par les Conv1d ; on tolère une entrée (B, L)
        x = audio if audio.dim() == 3 else audio.unsqueeze(1)
        outs, feats = [], []
        for d, p in ((self.d0, None), (self.d1, self.pool1),
                     (self.d2, self.pool2)):
            if p is not None:
                x = p(x)
            o, f = d(x)
            outs.append(o)
            feats.append(f)
        return outs, feats


# ---- fonctions de perte (séparées, prêtes pour le kernel) ----------------------
def perte_hinge(logits_reels, logits_faux):
    """Perte adversaire hinge (discriminateur) : relu(1 - réel) +
    relu(1 + faux)."""
    p = 0.0
    for r in logits_reels:
        p += F.relu(1.0 - r).mean()
    for f in logits_faux:
        p += F.relu(1.0 + f).mean()
    return p


def perte_hinge_gen(logits_faux):
    """Perte adversaire du GÉNÉRATEUR seul : relu(1 + faux) — veut que les
    sorties soient jugées réelles."""
    p = 0.0
    for f in logits_faux:
        p += F.relu(1.0 + f).mean()
    return p


def perte_feature_matching(feats_reels, feats_faux):
    """Feature matching : L1 moyen couche à couche entre cartes réelles et
    générées (stabilise l'entraînement GAN)."""
    p = 0.0
    n = 0
    for fr, ff in zip(feats_reels, feats_faux):
        for a, b in zip(fr, ff):
            p = p + F.l1_loss(a, b)
            n += 1
    return p / max(n, 1)


def perte_mel(mel_gen, mel_gt):
    """Reconstruction mel : L1 entre le mel calculé sur l'audio généré et le
    mel ground-truth (les deux déjà normalisés [0, 1])."""
    return F.l1_loss(mel_gen, mel_gt)

# ====================== pipeline d'entraînement du kernel ====================

def trouver_dataset():
    """Dataset LJSpeech attaché : chemin confirmé (slug mathurinache/the-lj-speech-dataset), sinon
    recherche d'un répertoire wavs/ contenant des .wav dans /kaggle/input."""
    connu = "/kaggle/input/the-lj-speech-dataset/LJSpeech-1.1"
    if os.path.isdir(os.path.join(connu, "wavs")):
        return connu
    for rac, reps, _ in os.walk("/kaggle/input"):
        if "wavs" in reps and any(
                f.endswith(".wav")
                for f in os.listdir(os.path.join(rac, "wavs"))):
            return rac
    return None


def charger_wavs(base):
    """Liste des chemins wavs (lecture/resampling 22050 à la volée)."""
    rep = os.path.join(base, "wavs")
    wavs = sorted(os.path.join(rep, f) for f in os.listdir(rep)
                  if f.endswith(".wav"))
    log(f"dataset : {len(wavs)} wavs")
    return wavs


def segment_mel(wavs, rng, n=BATCH):
    """Batch (audio 8192, mel GT 80×T) tirés aléatoirement (t = T frames
    commune au batch, center=True → 8192/256 + 1 = 33)."""
    audios = np.zeros((n, SEGMENT), dtype=np.float32)
    liste = []
    for i in range(n):
        wav = wavs[rng.randrange(len(wavs))]
        audio, _ = lire_wav(wav)
        if len(audio) < SEGMENT + HOP:
            audio = np.pad(audio, (0, SEGMENT + HOP - len(audio)))
        d = rng.randrange(0, max(len(audio) - SEGMENT, 1))
        seg = audio[d:d + SEGMENT]
        audios[i] = seg
        liste.append(extraire_mel(seg))
    t = min(m.shape[1] for m in liste)
    mels = np.zeros((n, N_MELS, t), dtype=np.float32)
    for i, m in enumerate(liste):
        mels[i] = m[:, :t]
    return torch.from_numpy(audios).unsqueeze(1), torch.from_numpy(mels)


def ecouter(gen, wavs, rng, step):
    """Vocodise 2 mels GT → wav d'écoute (+ le wav GT à côté, comparaison)."""
    os.makedirs(SAMPLES, exist_ok=True)
    gen.eval()
    with torch.no_grad():
        for i in range(2):
            audios, mels = segment_mel(wavs, rng, n=1)
            y = gen(mels.to(DEVICE))[:, :, :SEGMENT].squeeze().cpu().numpy()
            gt = audios.squeeze().numpy()
            ecrire_wav(os.path.join(SAMPLES, f"step{step}_{i}_gen.wav"), y)
            ecrire_wav(os.path.join(SAMPLES, f"step{step}_{i}_gt.wav"), gt)
    gen.train()
    log(f"écoute step {step} : 2 mels GT vocodisés → {SAMPLES}")


def sauver(gen, mpd, msd, opt_g, opt_d, step, courbe):
    """Checkpoint complet (gen + 2 discriminateurs + optimiseurs + step)."""
    ck = {"gen": gen.state_dict(), "mpd": mpd.state_dict(),
          "msd": msd.state_dict(), "opt_g": opt_g.state_dict(),
          "opt_d": opt_d.state_dict(), "step": step, "courbe": courbe[-500:]}
    cible = os.path.join(OUT, "gen3ia-tts-hifi.pt")
    torch.save(ck, cible)
    with open(os.path.join(OUT, "train_log.json"), "w",
              encoding="utf-8") as f:
        json.dump({"dataset": "mathurinache/the-lj-speech-dataset", "step": step,
                   "gen_millions": round(sum(
                       p.numel() for p in gen.parameters()) / 1e6, 1),
                   "courbe": courbe[-500:]}, f, ensure_ascii=False)
    log(f"checkpoint sauvegardé : {cible} (step {step})")


def main():
    log("=== GEN3IA TTS — vocodeur HiFi-GAN (étape 2) — démarrage ===")
    base = trouver_dataset()
    if base is None:
        log("ABANDON : aucun dataset LJSpeech (wavs/) attaché")
        return
    log(f"dataset LJSpeech : {base}")
    gen = GenerateurHiFi().to(DEVICE)
    mpd = MultiPeriodDiscriminator().to(DEVICE)
    msd = MultiScaleDiscriminator().to(DEVICE)
    par_g = sum(p.numel() for p in gen.parameters())
    par_d = sum(p.numel() for d in (mpd, msd) for p in d.parameters())
    log(f"paramètres : générateur {par_g / 1e6:.1f} M, "
        f"discriminateurs {par_d / 1e6:.1f} M")
    opt_g = torch.optim.AdamW(gen.parameters(), LR_G, betas=(0.8, 0.99))
    opt_d = torch.optim.AdamW(
        [p for d in (mpd, msd) for p in d.parameters()],
        LR_D, betas=(0.8, 0.99))
    step, courbe = 0, []

    rep = os.environ.get("RESUME_DIR")
    if rep:
        p = os.path.join(rep, "gen3ia-tts-hifi.pt")
        if os.path.exists(p):
            ck = torch.load(p, map_location=DEVICE, weights_only=False)
            gen.load_state_dict(ck["gen"])
            mpd.load_state_dict(ck["mpd"])
            msd.load_state_dict(ck["msd"])
            opt_g.load_state_dict(ck["opt_g"])
            opt_d.load_state_dict(ck["opt_d"])
            step = ck.get("step", 0)
            courbe = ck.get("courbe", [])
            log(f"REPRISE depuis {p} (step {step})")
        else:
            log(f"RESUME_DIR={rep} sans checkpoint — départ à zéro")

    wavs = charger_wavs(base)
    rng = random.Random(SEED)
    gen.train()
    t0 = time.time()
    budget = TIME_MINUTES * 60
    cum_d, cum_g, cum_mel, n_los, t_ref = 0.0, 0.0, 0.0, 0, time.time()
    n_oome = 0
    while time.time() - t0 < budget:
        audios, mels = segment_mel(wavs, rng)
        audios, mels = audios.to(DEVICE), mels.to(DEVICE)
        y_g = gen(mels)[:, :, :SEGMENT]

        try:
            # ---- pas discriminateur ----
            opt_d.zero_grad(set_to_none=True)
            out_r, feats_r = mpd(audios)
            out_r2, feats_r2 = msd(audios)
            out_f, _ = mpd(y_g.detach())
            out_f2, _ = msd(y_g.detach())
            loss_d = perte_hinge(out_r + out_r2, out_f + out_f2)
            loss_d.backward()
            opt_d.step()

            # ---- pas générateur ----
            opt_g.zero_grad(set_to_none=True)
            # features réelles recalculées sans gradient (le graphe du pas D est
            # libéré après son backward — comportement du code officiel HiFi-GAN)
            with torch.no_grad():
                _, feats_r = mpd(audios)
                _, feats_r2 = msd(audios)
            out_fg, feats_fg = mpd(y_g)
            out_fg2, feats_fg2 = msd(y_g)
            l_adv = perte_hinge_gen(out_fg + out_fg2)
            l_fm = perte_feature_matching(feats_r + feats_r2,
                                          feats_fg + feats_fg2)
            # mel L1 : mel calculé sur l'audio généré vs mel GT (frames communes)
            mels_gen = np.stack([extraire_mel(a) for a in
                                 y_g.squeeze(1).detach().cpu().numpy()])
            t_gt = mels.shape[2]
            l_mel = perte_mel(
                torch.from_numpy(mels_gen[..., :t_gt]).to(DEVICE), mels)
            loss_g = l_adv + l_fm + l_mel
            loss_g.backward()
            opt_g.step()
        except torch.cuda.OutOfMemoryError:
            # résilience (leçon Tacotron v4) : batch sauté, mémoire purgée,
            # la boucle survit au pic workspace cuDNN
            n_oome += 1
            opt_d.zero_grad(set_to_none=True)
            opt_g.zero_grad(set_to_none=True)
            del y_g, audios, mels
            torch.cuda.empty_cache()
            log(f"OOM pas {step} — batch sauté (sauts cumulés {n_oome})")
            if time.time() - t0 >= budget:
                break
            continue

        step += 1
        cum_d += loss_d.item()
        cum_g += loss_g.item()
        cum_mel += l_mel.item()
        n_los += 1
        if step % LOG_EVERY == 0:
            dt = max(time.time() - t_ref, 1e-6)
            reste = budget - (time.time() - t0)
            log(f"step {step} loss_d={cum_d / n_los:.4f} "
                f"loss_g={cum_g / n_los:.4f} mel={cum_mel / n_los:.4f} "
                f"{LOG_EVERY / dt:.2f} it/s ETA {max(reste, 0) / 60:.0f} min")
            courbe.append({"step": step,
                           "loss_g": round(cum_g / n_los, 4),
                           "loss_d": round(cum_d / n_los, 4)})
            cum_d = cum_g = cum_mel = 0.0
            n_los = 0
            t_ref = time.time()
        if step % LISTEN_EVERY == 0:
            ecouter(gen, wavs, rng, step)
            t_ref = time.time()
        if step % SAVE_EVERY == 0:
            sauver(gen, mpd, msd, opt_g, opt_d, step, courbe)
        if time.time() - t0 >= budget:
            break
    sauver(gen, mpd, msd, opt_g, opt_d, step, courbe)
    log(f"=== terminé : {step} steps en "
        f"{(time.time() - t0) / 60:.0f} min ===")


if __name__ == "__main__":
    main()

