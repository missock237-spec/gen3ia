"""U-Net de débruitage gen3-diff pour images 64x64 RGB (DDPM).

Spécification gen3 :
- entrée 3 canaux dans [-1, 1], sortie 3 canaux = prédiction du bruit epsilon ;
- embedding temps sinusoidal de dimension 256, injecté dans chaque ResBlock
  par FiLM (échelle + décalage, « scale + shift ») ;
- largeur de base 128, multipliers (1, 2, 3, 4) -> résolutions 64->32->16->8 ;
- 2 ResBlocks (GroupNorm + SiLU + conv 3x3) par niveau ; les sorties des
  ResBlocks de l'encodeur (2 par niveau) sont les skips, concaténés dans le
  décodeur symétrique (schéma à résolutions toujours appariées, valable
  pour toute entrée multiple de 2**n_niveaux) ;
- attention multi-tête (4 têtes) à la résolution 16 uniquement (encodeur et
  décodeur, symétriques ; le bloc central reste sans attention, conformément
  à la spécification) ;
- emplacement pour conditionnement texte : argument cond_dim optionnel,
  projection ajoutée à l'embedding temps puis injection FiLM ;
  V1 inconditionnel : appeler avec cond=None ;
- initialisation standard PyTorch (aucune initialisation exotique).

Implémentation 100 % PyTorch : aucun modèle pré-entraîné, aucune lib de
diffusion. Le réseau accepte aussi 32 px : les downsamplings s'adaptent
(n'importe quelle résolution multiple de 2**n_niveaux fonctionne).
"""
import math

import torch
import torch.nn as nn
import torch.nn.functional as F


class TimeEmbedding(nn.Module):
    """Encodage sinusoidal du pas de temps : t (B,) -> (B, dim)."""

    def __init__(self, dim=256):
        super().__init__()
        self.dim = dim

    def forward(self, t):
        demi = self.dim // 2
        freqs = torch.exp(
            -math.log(10000.0)
            * torch.arange(demi, device=t.device, dtype=torch.float32) / demi)
        ang = t.float()[:, None] * freqs[None, :]
        return torch.cat([torch.sin(ang), torch.cos(ang)], dim=-1)


class ResBlock(nn.Module):
    """Bloc résiduel GroupNorm + SiLU + conv 3x3 avec conditionnement FiLM.

    L'embedding temps (dim 256) est projeté en (échelle, décalage) appliqués
    entre les deux convolutions : h <- h * (1 + échelle) + décalage.
    """

    def __init__(self, in_ch, out_ch, emb_dim=256):
        super().__init__()
        self.norm1 = nn.GroupNorm(32, in_ch)
        self.conv1 = nn.Conv2d(in_ch, out_ch, 3, padding=1)
        self.film = nn.Linear(emb_dim, 2 * out_ch)
        self.norm2 = nn.GroupNorm(32, out_ch)
        self.conv2 = nn.Conv2d(out_ch, out_ch, 3, padding=1)
        self.skip = (nn.Conv2d(in_ch, out_ch, 1)
                     if in_ch != out_ch else nn.Identity())

    def forward(self, x, temb):
        h = self.conv1(F.silu(self.norm1(x)))
        echelle, decalage = self.film(temb).chunk(2, dim=-1)
        h = h * (1.0 + echelle[:, :, None, None]) + decalage[:, :, None, None]
        h = self.conv2(F.silu(self.norm2(h)))
        return self.skip(x) + h


class AttentionBlock(nn.Module):
    """Self-attention multi-tête résiduelle (bloque les têtes en 4 morceaux)."""

    def __init__(self, ch, heads=4):
        super().__init__()
        self.heads = heads
        self.norm = nn.GroupNorm(32, ch)
        self.qkv = nn.Conv2d(ch, 3 * ch, 1)
        self.proj = nn.Conv2d(ch, ch, 1)

    def forward(self, x, temb=None):
        b, c, hh, ww = x.shape

        def tetes(v):
            return v.reshape(b, self.heads, c // self.heads,
                             hh * ww).transpose(2, 3)

        q, k, v = self.qkv(self.norm(x)).chunk(3, dim=1)
        sortie = F.scaled_dot_product_attention(tetes(q), tetes(k), tetes(v))
        sortie = sortie.transpose(2, 3).reshape(b, c, hh, ww)
        return x + self.proj(sortie)


class Downsample(nn.Module):
    """Résolution divisée par 2 via conv 3x3 à pas 2."""

    def __init__(self, ch):
        super().__init__()
        self.conv = nn.Conv2d(ch, ch, 3, stride=2, padding=1)

    def forward(self, x):
        return self.conv(x)


class Upsample(nn.Module):
    """Résolution doublée via interpolation nearest + conv 3x3."""

    def __init__(self, ch):
        super().__init__()
        self.conv = nn.Conv2d(ch, ch, 3, padding=1)

    def forward(self, x):
        return self.conv(F.interpolate(x, scale_factor=2.0, mode="nearest"))


class UNet(nn.Module):
    """U-Net DDPM gen3-diff : prédit le bruit epsilon d'une image bruitée.

    Args:
        in_ch: canaux d'entrée (3 = RGB).
        out_ch: canaux de sortie (3 = epsilon).
        image_size: résolution nominale d'entraînement (64) ; sert uniquement
            à localiser les niveaux d'attention.
        base_channels: largeur de base (128).
        channel_mult: multipliers par niveau (1, 2, 3, 4).
        num_res_blocks: ResBlocks par niveau (2).
        attention_resolutions: résolutions avec attention (16 uniquement).
        heads: têtes d'attention (4).
        time_emb_dim: dimension de l'embedding temps sinusoidal (256).
        cond_dim: dimension d'un éventuel conditionnement texte (None = V1
            inconditionnel).
    """

    def __init__(self, in_ch=3, out_ch=3, image_size=64, base_channels=128,
                 channel_mult=(1, 2, 3, 4), num_res_blocks=2,
                 attention_resolutions=(16,), heads=4, time_emb_dim=256,
                 cond_dim=None):
        super().__init__()
        self.image_size = image_size
        self.cond_dim = cond_dim
        chs = [base_channels * m for m in channel_mult]
        n_niveaux = len(chs)
        # Niveaux (indices) recevant de l'attention : résolution -> profondeur.
        niveaux_attn = set()
        for r in attention_resolutions:
            niv = round(math.log2(image_size / r))
            if 0 <= niv < n_niveaux:
                niveaux_attn.add(niv)

        # Embedding temps : sinusoidal 256 puis MLP 256->256.
        self.time_embedding = TimeEmbedding(time_emb_dim)
        self.time_mlp = nn.Sequential(
            nn.Linear(time_emb_dim, time_emb_dim), nn.SiLU(),
            nn.Linear(time_emb_dim, time_emb_dim))
        # Conditionnement texte optionnel : projeté à la dimension du temps.
        self.cond_proj = (nn.Linear(cond_dim, time_emb_dim)
                          if cond_dim else None)

        # ----- Encodeur : les sorties des ResBlocks publient les skips ;
        # l'attention (si niveau concerné) s'applique après les ResBlocks
        # et avant le downsample, sans publier de skip.
        self.conv_in = nn.Conv2d(in_ch, base_channels, 3, padding=1)
        self.enc_niveaux = nn.ModuleList()
        self.enc_attn = nn.ModuleList()
        self.downs = nn.ModuleList()
        for niv, ch in enumerate(chs):
            entree = base_channels if niv == 0 else chs[niv - 1]
            blocs = nn.ModuleList()
            for j in range(num_res_blocks):
                blocs.append(ResBlock(entree if j == 0 else ch, ch,
                                      time_emb_dim))
            self.enc_niveaux.append(blocs)
            self.enc_attn.append(AttentionBlock(ch, heads)
                                 if niv in niveaux_attn else None)
            if niv < n_niveaux - 1:          # pas de downsample après le fond
                self.downs.append(Downsample(ch))

        # ----- Bloc central (bouteille 8x8) : 2 ResBlocks, sans attention.
        ch_fond = chs[-1]
        self.mid = nn.ModuleList([ResBlock(ch_fond, ch_fond, time_emb_dim),
                                  ResBlock(ch_fond, ch_fond, time_emb_dim)])

        # ----- Décodeur miroir : skips concaténés avant chaque ResBlock,
        # attention (si niveau concerné) appliquée APRÈS les ResBlocks.
        self.dec_niveaux = nn.ModuleList()
        self.dec_attn = nn.ModuleList()
        self.ups = nn.ModuleList()
        for niv in reversed(range(n_niveaux)):
            ch = chs[niv]
            entree = ch_fond if niv == n_niveaux - 1 else chs[niv + 1]
            blocs = nn.ModuleList()
            for j in range(num_res_blocks):
                e = entree if j == 0 else ch
                blocs.append(ResBlock(e + ch, ch, time_emb_dim))  # +ch = skip
            self.dec_niveaux.append(blocs)
            self.dec_attn.append(AttentionBlock(ch, heads)
                                 if niv in niveaux_attn else None)
            if niv > 0:
                self.ups.append(Upsample(ch))

        # ----- Tête de sortie : GroupNorm + SiLU + conv 3x3 -> epsilon.
        self.out = nn.Sequential(
            nn.GroupNorm(32, base_channels), nn.SiLU(),
            nn.Conv2d(base_channels, out_ch, 3, padding=1))

    def forward(self, x, t, cond=None):
        """Prédit epsilon pour x (B,3,H,W) dans [-1,1] au pas t (B,).

        cond : (B, cond_dim) optionnel ; V1 inconditionnel -> cond=None.
        """
        temb = self.time_mlp(self.time_embedding(t))
        if cond is not None:
            if self.cond_proj is None:
                raise ValueError("cond_dim non configuré : modèle "
                                 "inconditionnel (V1), cond doit être None")
            temb = temb + self.cond_proj(cond)

        skips = []
        h = self.conv_in(x)
        for niv, blocs in enumerate(self.enc_niveaux):
            for blk in blocs:
                h = blk(h, temb)
                skips.append(h)
            if self.enc_attn[niv] is not None:
                h = self.enc_attn[niv](h, temb)
            if niv < len(self.downs):
                h = self.downs[niv](h)

        for blk in self.mid:
            h = blk(h, temb)

        for niv, blocs in enumerate(self.dec_niveaux):
            for blk in blocs:
                h = torch.cat([h, skips.pop()], dim=1)
                h = blk(h, temb)
            if self.dec_attn[niv] is not None:
                h = self.dec_attn[niv](h, temb)
            if niv < len(self.ups):
                h = self.ups[niv](h)
        return self.out(h)


def nombre_parametres(model):
    """Nombre total de paramètres du modèle (entraînables ici : tous)."""
    return sum(p.numel() for p in model.parameters())
