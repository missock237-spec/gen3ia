#!/usr/bin/env python3
"""gen3ia — kernel GPU Kaggle : gen3-diff, DDPM U-Net 64x64 sur CelebA (T4).

Objectif : VISAGES PHOTORÉALISTES 64x64 RGB, entraînés DE ZÉRO (pur PyTorch,
aucun modèle pré-entraîné, aucune lib de diffusion : torchvision / diffusers
/ HF hub exclus — torch + PIL + numpy uniquement).
Architecture : U-Net largeur 128, multipliers (1,2,3,4) -> 64->32->16->8,
2 ResBlocks par niveau avec FiLM temps (dim 256), attention 4 têtes à la
résolution 16 uniquement, skips concaténés ; ordonnance cosinus T=1000,
perte epsilon-MSE, EMA 0,999, échantillonnage final DDIM 50 pas.
Dataset : jessicali9530/celeba-dataset (202 599 jpg img_align_celeba) attaché
sous /kaggle/input — détection par scan récursif du dossier contenant le plus
de jpg.
Budget : TIME_MINUTES minutes (défaut 480 = 8 h de T4).
Checkpoint : /kaggle/working/gen3ia-diff-64.pt toutes les 2000 pas + à la
fin ; reprise depuis /kaggle/input/<qqch>/gen3ia-diff-64.pt (env RESUME_DIR
ou --resume-dir).
Sorties : gen3ia-diff-64.pt, samples_grid.png (grille 4x4 EMA DDIM),
samples/sample_XX.png, train_log.json.
"""
import argparse
import json
import math
import os
import random
import sys
import time


def _ensure_deps():
    """Torch est préinstallé sur Kaggle ; pillow/numpy installés silencieusement."""
    manquants = []
    for module in ("numpy", "PIL"):
        try:
            __import__(module)
        except ImportError:
            manquants.append(module)
    if manquants:
        os.system(f"{sys.executable} -m pip install -q pillow numpy")


_ensure_deps()

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

try:
    import torch  # noqa: E402
    import torch.nn as nn  # noqa: E402
    import torch.nn.functional as F  # noqa: E402
    from torch.utils.data import DataLoader, Dataset  # noqa: E402
except ImportError:
    print("ERREUR : torch est introuvable (doit être préinstallé sur Kaggle)",
          flush=True)
    sys.exit(1)

# ------------------------------- configuration -------------------------
OUT = "/kaggle/working"
CKPT = os.path.join(OUT, "gen3ia-diff-64.pt")
IMG = 64
BATCH = 32
LR = 2e-4
WEIGHT_DECAY = 0.01
T = 1000
DDIM_STEPS = 50
EMA_DECAY = 0.999
CKPT_EVERY = 2000
LOG_EVERY = 100
NUM_WORKERS = 2
TIME_MINUTES = float(os.environ.get("TIME_MINUTES", "480"))
SEED = 42
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
torch.cuda.manual_seed_all(SEED)

CONFIG = {
    "image_size": IMG, "base_channels": 128, "channel_mult": [1, 2, 3, 4],
    "num_res_blocks": 2, "attention_resolutions": [16], "heads": 4,
    "time_emb_dim": 256, "cond_dim": None, "T": T, "batch": BATCH,
    "lr": LR, "weight_decay": WEIGHT_DECAY, "ema_decay": EMA_DECAY,
    "dataset": "jessicali9530/celeba-dataset", "seed": SEED,
}


def log(msg):
    print(f"[{int(time.time())}] {msg}", flush=True)


def have_internet():
    import urllib.request
    try:
        urllib.request.urlopen("https://huggingface.co", timeout=8)
        return True
    except Exception:
        return False


# ======================================================================
# Modèle gen3-diff — copie autonome de models/diffusion (Kaggle = 1 fichier)
# ======================================================================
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
    """GroupNorm + SiLU + conv 3x3, FiLM temps (échelle + décalage) entre convs."""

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
    """Self-attention multi-tête résiduelle (4 têtes, résolution 16)."""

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
    """Résolution /2 par conv 3x3 à pas 2."""

    def __init__(self, ch):
        super().__init__()
        self.conv = nn.Conv2d(ch, ch, 3, stride=2, padding=1)

    def forward(self, x):
        return self.conv(x)


class Upsample(nn.Module):
    """Résolution x2 par interpolation nearest + conv 3x3."""

    def __init__(self, ch):
        super().__init__()
        self.conv = nn.Conv2d(ch, ch, 3, padding=1)

    def forward(self, x):
        return self.conv(F.interpolate(x, scale_factor=2.0, mode="nearest"))


class UNet(nn.Module):
    """U-Net DDPM : prédit epsilon ; V1 inconditionnel (cond=None)."""

    def __init__(self, in_ch=3, out_ch=3, image_size=64, base_channels=128,
                 channel_mult=(1, 2, 3, 4), num_res_blocks=2,
                 attention_resolutions=(16,), heads=4, time_emb_dim=256,
                 cond_dim=None):
        super().__init__()
        self.image_size = image_size
        self.cond_dim = cond_dim
        chs = [base_channels * m for m in channel_mult]
        n_niveaux = len(chs)
        niveaux_attn = set()
        for r in attention_resolutions:
            niv = round(math.log2(image_size / r))
            if 0 <= niv < n_niveaux:
                niveaux_attn.add(niv)

        self.time_embedding = TimeEmbedding(time_emb_dim)
        self.time_mlp = nn.Sequential(
            nn.Linear(time_emb_dim, time_emb_dim), nn.SiLU(),
            nn.Linear(time_emb_dim, time_emb_dim))
        self.cond_proj = (nn.Linear(cond_dim, time_emb_dim)
                          if cond_dim else None)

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
            if niv < n_niveaux - 1:
                self.downs.append(Downsample(ch))

        ch_fond = chs[-1]
        self.mid = nn.ModuleList([ResBlock(ch_fond, ch_fond, time_emb_dim),
                                  ResBlock(ch_fond, ch_fond, time_emb_dim)])

        self.dec_niveaux = nn.ModuleList()
        self.dec_attn = nn.ModuleList()
        self.ups = nn.ModuleList()
        for niv in reversed(range(n_niveaux)):
            ch = chs[niv]
            entree = ch_fond if niv == n_niveaux - 1 else chs[niv + 1]
            blocs = nn.ModuleList()
            for j in range(num_res_blocks):
                e = entree if j == 0 else ch
                blocs.append(ResBlock(e + ch, ch, time_emb_dim))
            self.dec_niveaux.append(blocs)
            self.dec_attn.append(AttentionBlock(ch, heads)
                                 if niv in niveaux_attn else None)
            if niv > 0:
                self.ups.append(Upsample(ch))

        self.out = nn.Sequential(
            nn.GroupNorm(32, base_channels), nn.SiLU(),
            nn.Conv2d(base_channels, out_ch, 3, padding=1))

    def forward(self, x, t, cond=None):
        temb = self.time_mlp(self.time_embedding(t))
        if cond is not None:
            if self.cond_proj is None:
                raise ValueError("cond_dim non configuré (V1 inconditionnel)")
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
    """Nombre total de paramètres du modèle."""
    return sum(p.numel() for p in model.parameters())


def ordonnance_cosinus(T=1000, s=0.008):
    """Cosinus Nichol-Dhariwal : renvoie (betas, alphas_cumprod) de taille T."""
    t = torch.arange(T + 1, dtype=torch.float64) / T
    f = torch.cos((t + s) / (1.0 + s) * math.pi / 2.0) ** 2
    fbar = f / f[0]
    betas = (1.0 - fbar[1:] / fbar[:-1]).clamp(0.0, 0.999)
    return betas.float(), torch.cumprod(1.0 - betas, dim=0).float()


class GaussianDiffusion:
    """q(x_t|x_0), perte epsilon-MSE, DDIM (eta 0, 50 pas) et DDPM complet."""

    def __init__(self, model, T=1000, device=None):
        self.model = model
        self.T = T
        d = device or next(model.parameters()).device
        self.device = d
        betas, ac = ordonnance_cosinus(T)
        self.betas = betas.to(d)
        self.alphas_cumprod = ac.to(d)
        self.sqrt_ac = self.alphas_cumprod.sqrt()
        self.sqrt_omac = (1.0 - self.alphas_cumprod).sqrt()

    def q_sample(self, x0, t, bruit=None):
        """Diffusion avant : x_t = sqrt(ac_t)*x0 + sqrt(1-ac_t)*eps."""
        if bruit is None:
            bruit = torch.randn_like(x0)
        sa = self.sqrt_ac[t][:, None, None, None]
        sb = self.sqrt_omac[t][:, None, None, None]
        return sa * x0 + sb * bruit, bruit

    def perte(self, x0, cond=None):
        """MSE entre le bruit ajouté et le bruit prédit par le U-Net."""
        b = x0.shape[0]
        t = torch.randint(0, self.T, (b,), device=x0.device)
        x_t, eps = self.q_sample(x0, t)
        eps_hat = self.model(x_t, t, cond=cond)
        return F.mse_loss(eps_hat, eps)

    @torch.no_grad()
    def ddim_sample(self, forme, steps=50, eta=0.0, graine=None, cond=None):
        """DDIM en `steps` pas ; eta=0 -> déterministe ; graine fixe le bruit."""
        gen = torch.Generator(device=self.device)
        if graine is not None:
            gen.manual_seed(int(graine))
        x = torch.randn(forme, device=self.device, generator=gen)
        pas_grille = max(1, self.T // steps)
        temps = list(range(self.T - 1, -1, -pas_grille))
        for i, t in enumerate(temps):
            t_prev = temps[i + 1] - 1 if i + 1 < len(temps) else -1
            tb = torch.full((forme[0],), t, device=self.device,
                            dtype=torch.long)
            eps_hat = self.model(x, tb, cond=cond)
            ac_t = float(self.alphas_cumprod[t])
            ac_prev = 1.0 if t_prev < 0 else float(self.alphas_cumprod[t_prev])
            x0 = (x - math.sqrt(1.0 - ac_t) * eps_hat) / math.sqrt(ac_t)
            sigma = 0.0
            if eta > 0.0 and t_prev >= 0:
                sigma = (eta * math.sqrt((1.0 - ac_prev) / (1.0 - ac_t))
                         * math.sqrt(1.0 - ac_t / ac_prev))
            coef = math.sqrt(max(0.0, 1.0 - ac_prev - sigma * sigma))
            x = math.sqrt(ac_prev) * x0 + coef * eps_hat
            if sigma > 0.0:
                x = x + sigma * torch.randn(x.shape, device=self.device,
                                            generator=gen)
            if t_prev < 0:
                x = x0
        return x.clamp(-1.0, 1.0)


class EMA:
    """Moyenne mobile exponentielle des poids (utilisée pour l'échantillonnage)."""

    def __init__(self, model, decay=0.999):
        self.decay = decay
        self.ombre = {k: v.detach().clone()
                      for k, v in model.state_dict().items()}
        self._sauvegarde = None

    @torch.no_grad()
    def update(self, model):
        for k, v in model.state_dict().items():
            o = self.ombre[k]
            if v.dtype.is_floating_point:
                o.mul_(self.decay).add_(v.detach(), alpha=1.0 - self.decay)
            else:
                o.copy_(v)

    @torch.no_grad()
    def copier_vers(self, model):
        model.load_state_dict(self.ombre)

    @torch.no_grad()
    def sauver(self, model):
        self._sauvegarde = {k: v.detach().clone()
                            for k, v in model.state_dict().items()}

    @torch.no_grad()
    def restaurer(self, model):
        if self._sauvegarde is not None:
            model.load_state_dict(self._sauvegarde)
            self._sauvegarde = None


def save_checkpoint(chemin, model, ema=None, opt=None, pas=0, courbe=None,
                    scaler=None, config=None):
    """Checkpoint de reprise : poids, EMA, opt, scaler AMP, pas, courbe."""
    torch.save({
        "model": model.state_dict(),
        "ema": {k: v for k, v in ema.ombre.items()} if ema else None,
        "opt": opt.state_dict() if opt else None,
        "scaler": scaler.state_dict() if scaler else None,
        "pas": int(pas),
        "courbe": courbe or [],
        "config": config or {},
    }, chemin)


def load_checkpoint(chemin, model, ema=None, opt=None, scaler=None,
                    device=None):
    """Restaure model/EMA/opt/scaler ; renvoie {pas, courbe, config}."""
    dest = device or next(model.parameters()).device
    ck = torch.load(chemin, map_location=dest)
    model.load_state_dict(ck["model"])
    if ema is not None and ck.get("ema"):
        ema.ombre = {k: v.to(dest) for k, v in ck["ema"].items()}
    if opt is not None and ck.get("opt"):
        opt.load_state_dict(ck["opt"])
    if scaler is not None and ck.get("scaler"):
        scaler.load_state_dict(ck["scaler"])
    return {"pas": int(ck.get("pas", 0)), "courbe": ck.get("courbe", []),
            "config": ck.get("config", {})}


# ------------------------------- données --------------------------------
EXTENSIONS = {".jpg", ".jpeg", ".png"}
RESAMPLE = getattr(getattr(Image, "Resampling", Image), "LANCZOS")


def scanner_images(racine, recursive=True):
    """Scan récursif : liste triée des jpg/jpeg/png sous `racine`."""
    chemins = []
    for dossier, _, fichiers in os.walk(racine):
        for f in sorted(fichiers):
            if os.path.splitext(f)[1].lower() in EXTENSIONS:
                chemins.append(os.path.join(dossier, f))
    return sorted(chemins)


class CelebADataset(Dataset):
    """Dossier d'images -> tenseurs (3, 64, 64) dans [-1,1] via PIL (crop centré)."""

    def __init__(self, racine, taille=64, recursive=True):
        self.taille = taille
        racines = racine if isinstance(racine, (list, tuple)) else [racine]
        self.chemins = []
        for r in racines:
            self.chemins.extend(scanner_images(r, recursive=recursive))
        self.chemins = sorted(set(self.chemins))
        if not self.chemins:
            raise RuntimeError(f"aucune image trouvée sous {racine}")

    def __len__(self):
        return len(self.chemins)

    def charger(self, chemin):
        img = Image.open(chemin).convert("RGB")
        w, h = img.size
        c = min(w, h)
        img = img.crop(((w - c) // 2, (h - c) // 2,
                        (w + c) // 2, (h + c) // 2))
        img = img.resize((self.taille, self.taille), RESAMPLE)
        arr = np.asarray(img, dtype=np.float32) / 255.0
        return torch.from_numpy(arr * 2.0 - 1.0).permute(2, 0, 1).contiguous()

    def __getitem__(self, i):
        return self.charger(self.chemins[i])


def trouver_dataset():
    """Sous /kaggle/input, renvoie TOUTES les racines à ≥10k images
    (visages : CelebA + FFHQ fusionnés — scènes et petits dossiers exclus)
    triées par taille décroissante, + le total d'images."""
    compte = {}
    for dossier, _, fichiers in os.walk("/kaggle/input"):
        n = sum(1 for f in fichiers
                if os.path.splitext(f)[1].lower() in EXTENSIONS)
        if n:
            compte[dossier] = n
    if not compte:
        raise RuntimeError("aucune image sous /kaggle/input : attachez le "
                           "dataset jessicali9530/celeba-dataset")
    # garde les racines substantielles uniquement (≥10k images)
    gardes = {d: n for d, n in compte.items() if n >= 10_000}
    if not gardes:
        racine = max(compte, key=compte.get)
        log("une seule racine substantielle trouvée : " + racine)
        return [racine], compte[racine]
    racines = [d for d, _ in sorted(gardes.items(), key=lambda kv: -kv[1])]
    top = sorted(compte.items(), key=lambda kv: -kv[1])[:3]
    log("racines fusionnées : " + ", ".join(
        f"{d}={gardes.get(d, n)}" for d, n in top))
    return racines, sum(gardes.values())


def trouver_checkpoint_reprise(resume_dir=""):
    """Cherche gen3ia-diff-64.pt dans RESUME_DIR/--resume-dir puis /kaggle/input."""
    bases = []
    if resume_dir:
        bases.append(resume_dir)
    bases.append("/kaggle/input")
    for base in bases:
        if base and os.path.isdir(base):
            for dossier, _, fichiers in os.walk(base):
                if "gen3ia-diff-64.pt" in fichiers:
                    return os.path.join(dossier, "gen3ia-diff-64.pt")
    return None


# ------------------------------- sorties --------------------------------
def vers_pil(img):
    """Tenseur [-1,1] (3,H,W) -> Image PIL RGB."""
    a = img.clamp(-1, 1).add(1).div(2).mul(255).round().byte().cpu().numpy()
    return Image.fromarray(a.transpose(1, 2, 0))


def sauver_grille(imgs, out, cotes=4):
    """Grille cotes x cotes en PNG via PIL + images individuelles dans samples/."""
    pad = 2
    cell = int(imgs.shape[-1])
    taille = cotes * (cell + pad) + pad
    grille = Image.new("RGB", (taille, taille), (0, 0, 0))
    dossier = os.path.join(out, "samples")
    os.makedirs(dossier, exist_ok=True)
    for i in range(min(imgs.shape[0], cotes * cotes)):
        im = vers_pil(imgs[i])
        im.save(os.path.join(dossier, f"sample_{i:02d}.png"))
        y, x = divmod(i, cotes)
        grille.paste(im, (pad + x * (cell + pad), pad + y * (cell + pad)))
    chemin = os.path.join(out, "samples_grid.png")
    grille.save(chemin)
    return chemin


def parse_args():
    p = argparse.ArgumentParser(description="kernel gen3-diff 64px (T4)")
    p.add_argument("--resume-dir",
                   default=os.environ.get("RESUME_DIR", ""),
                   help="dossier contenant gen3ia-diff-64.pt pour la reprise")
    return p.parse_args()


# ------------------------------- entraînement ---------------------------
def main():
    args = parse_args()
    log("=== GEN3-DIFF 64px — démarrage (DDPM CelebA, T4) ===")
    log(f"internet côté kernel : {have_internet()}")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type == "cuda":
        log(f"device : {torch.cuda.get_device_name(0)}")
        torch.backends.cudnn.benchmark = True
    else:
        log("ATTENTION : aucun GPU visible — entraînement CPU (test only)")
    log(f"budget : {TIME_MINUTES:.0f} min ; batch {BATCH} ; AMP fp16 ; "
        f"T={T} ; EMA={EMA_DECAY} ; DDIM final {DDIM_STEPS} pas")

    racines, n_racine = trouver_dataset()
    log(f"datasets visages : {len(racines)} racine(s), {n_racine} images "
        f"(>= 10k chacune) — CelebA + FFHQ fusionnés si les deux sont montés")
    ds = CelebADataset(racines, taille=IMG)
    log(f"images totale : {len(ds)}")
    gen = torch.Generator()
    gen.manual_seed(SEED)
    loader = DataLoader(ds, batch_size=BATCH, shuffle=True,
                        num_workers=NUM_WORKERS, pin_memory=True,
                        drop_last=True, generator=gen,
                        persistent_workers=NUM_WORKERS > 0)

    model = UNet(image_size=IMG).to(device)
    log(f"paramètres gen3-diff : {nombre_parametres(model) / 1e6:.1f} millions")
    diff = GaussianDiffusion(model, T=T, device=device)
    ema = EMA(model, decay=EMA_DECAY)
    opt = torch.optim.AdamW(model.parameters(), lr=LR,
                            weight_decay=WEIGHT_DECAY)
    scaler = torch.amp.GradScaler("cuda", enabled=(device.type == "cuda"))

    pas, courbe, vu = 0, [], 0
    path_reprise = trouver_checkpoint_reprise(args.resume_dir)
    if path_reprise:
        st = load_checkpoint(path_reprise, model, ema=ema, opt=opt,
                             scaler=scaler, device=device)
        pas, courbe = st["pas"], st["courbe"]
        log(f"reprise depuis {path_reprise} : pas {pas}, "
            f"{len(courbe)} points de courbe")
    else:
        log("aucun checkpoint de reprise : entraînement depuis zéro")

    budget = TIME_MINUTES * 60
    t0 = time.time()
    cum, cum_n = 0.0, 0
    fen = [(t0, pas)]          # fenêtre glissante pour le débit (it/s)
    arret_budget = False
    epoque = 0
    model.train()

    while not arret_budget:
        epoque += 1
        for x0 in loader:
            x0 = x0.to(device, non_blocking=True)
            t = torch.randint(0, T, (x0.shape[0],), device=device)
            with torch.autocast("cuda", dtype=torch.float16,
                                enabled=(device.type == "cuda")):
                x_t, eps = diff.q_sample(x0, t)
                eps_hat = model(x_t, t)
                loss = F.mse_loss(eps_hat, eps)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt)
            scaler.update()
            ema.update(model)

            pas += 1
            vu += x0.shape[0]
            cum += loss.item()
            cum_n += 1
            fen.append((time.time(), pas))
            while fen[-1][0] - fen[0][0] > 120 and len(fen) > 2:
                fen.pop(0)

            if pas % LOG_EVERY == 0:
                maintenant = time.time()
                taux = ((fen[-1][1] - fen[0][1])
                        / max(1e-9, fen[-1][0] - fen[0][0]))
                reste = max(0.0, budget - (maintenant - t0))
                eta_pas = int(reste * taux) if taux > 0 else -1
                log(f"pas {pas} loss={cum / max(1, cum_n):.4f} "
                    f"débit={taux:.2f} it/s ETA~{eta_pas} pas "
                    f"reste={reste / 60:.0f} min vu={vu}")
                courbe.append({"pas": pas, "loss": round(cum / max(1, cum_n), 4)})
                cum, cum_n = 0.0, 0

            if pas % CKPT_EVERY == 0:
                save_checkpoint(CKPT, model, ema, opt, pas, courbe, scaler,
                                config=CONFIG)
                log(f"checkpoint périodique : {CKPT} (pas {pas})")

            if time.time() - t0 > budget:
                arret_budget = True
                break
        if arret_budget:
            break
        log(f"époque {epoque} terminée ({vu} images vues cumulées)")

    motif_arret = ("budget épuisé — checkpoint de reprise sauvegardé quand même"
                   if arret_budget else "fin normale")
    log(f"boucle terminée : {pas} pas d'optimiseur, {vu} images vues "
        f"({motif_arret})")

    # Checkpoint final TOUJOURS (reprise prévue même si le budget est épuisé).
    save_checkpoint(CKPT, model, ema, opt, pas, courbe, scaler, config=CONFIG)
    log(f"checkpoint final : {CKPT}")

    # ---------- échantillonnage final : 16 images DDIM 50 pas depuis l'EMA --
    log(f"échantillonnage DDIM {DDIM_STEPS} pas (EMA, 16 images)...")
    ema.sauver(model)
    ema.copier_vers(model)
    model.eval()
    imgs = diff.ddim_sample((16, 3, IMG, IMG), steps=DDIM_STEPS, eta=0.0,
                            graine=SEED + 1)
    ema.restaurer(model)
    chemin_grille = sauver_grille(imgs, OUT)
    log(f"grille 4x4 sauvegardée : {chemin_grille}")

    with open(os.path.join(OUT, "train_log.json"), "w") as f:
        json.dump({"config": CONFIG, "pas": pas, "images_vues": vu,
                   "courbe": courbe,
                   "params_millions": round(nombre_parametres(model) / 1e6, 1),
                   "dataset": ", ".join(racines), "n_images": len(ds),
                   "budget_min": TIME_MINUTES, "arret_budget": arret_budget,
                   "checkpoint": CKPT, "grille": chemin_grille},
                  f, indent=2)
    log("=== GEN3-DIFF — TERMINÉ ===")


if __name__ == "__main__":
    main()
