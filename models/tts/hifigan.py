"""gen3-tts — HiFi-GAN v1 from scratch (vocodèur neuronal, étape 2) :
générateur + discriminateurs MPD/MSD + fonctions de perte séparées
(mel L1, adversaire hinge, feature matching), prêtes pour le kernel Kaggle.

Pur PyTorch, aucun poids pré-entraîné. Config v1 officielle : canaux 128,
4 upsamplers transposés (×8, ×8, ×2, ×2), MRF kernels (3, 7, 11) dilations
(1, 3, 5), LeakyReLU 0,1, sortie tanh mono."""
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
