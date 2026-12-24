"""Physique du processus de diffusion gen3-diff (DDPM).

Contenu :
- ordonnance cosinus (Nichol & Dhariwal 2021), T = 1000, alphas_cumprod
  précalculés une fois pour toutes ;
- perte d'entraînement MSE sur la prédiction du bruit epsilon ;
- échantillonnage DDIM (eta = 0 par défaut -> déterministe, nombre de pas
  configurable, 50 par défaut) et option DDPM ancestral complet (T pas) ;
- EMA du modèle (décroissance 0,999 par défaut), copie utilisée pour
  l'échantillonnage ;
- save_checkpoint / load_checkpoint : poids, EMA, optimiseur, scaler AMP,
  pas et courbe de perte — pour la reprise d'un kernel Kaggle.

Implémentation 100 % PyTorch, aucune lib de diffusion.
"""
import math

import torch
import torch.nn.functional as F


def ordonnance_cosinus(T=1000, s=0.008):
    """Ordonnance cosinus : renvoie (betas, alphas_cumprod) de longueur T.

    fbar(t) = cos^2((t/T + s) / (1 + s) * pi / 2), normalisée par fbar(0) ;
    beta_t = 1 - fbar(t)/fbar(t-1), borné supérieurement à 0,999.
    """
    t = torch.arange(T + 1, dtype=torch.float64) / T
    f = torch.cos((t + s) / (1.0 + s) * math.pi / 2.0) ** 2
    fbar = f / f[0]
    betas = (1.0 - fbar[1:] / fbar[:-1]).clamp(0.0, 0.999)
    return betas.float(), torch.cumprod(1.0 - betas, dim=0).float()


class GaussianDiffusion:
    """DDPM : diffusion avant q(x_t|x_0), perte epsilon-MSE, DDIM et DDPM.

    Args:
        model: U-Net (signature forward(x, t, cond=None)).
        T: nombre de pas de diffusion (1000).
        device: tenseurs déplacés sur ce device (par défaut celui du modèle).
    """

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
        """Perte d'entraînement : MSE entre epsilon et epsilon prédit.

        Tire t uniformément dans [0, T), bruite x0 puis régresse le bruit.
        """
        b = x0.shape[0]
        t = torch.randint(0, self.T, (b,), device=x0.device)
        x_t, eps = self.q_sample(x0, t)
        eps_hat = self.model(x_t, t, cond=cond)
        return F.mse_loss(eps_hat, eps)

    @torch.no_grad()
    def ddim_sample(self, forme, steps=50, eta=0.0, graine=None, cond=None):
        """Échantillonnage DDIM en `steps` pas (au lieu de T).

        eta = 0 -> déterministe (pas de bruit ajouté) ; eta > 0 réintroduit
        le bruit à la DDPM. `graine` fixe le bruit initial (reproductibilité).
        """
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
            # Estimation de x0 à partir de la prédiction du bruit.
            x0 = (x - math.sqrt(1.0 - ac_t) * eps_hat) / math.sqrt(ac_t)
            # Écart-type DDIM (0 si eta = 0 ou au dernier pas).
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
                x = x0                                # dernier pas -> x0
        return x.clamp(-1.0, 1.0)

    @torch.no_grad()
    def ddpm_sample(self, forme, graine=None, cond=None):
        """Chaîne de Markov inverse DDPM complète (T pas, stochastique)."""
        gen = torch.Generator(device=self.device)
        if graine is not None:
            gen.manual_seed(int(graine))
        x = torch.randn(forme, device=self.device, generator=gen)
        for t in range(self.T - 1, -1, -1):
            tb = torch.full((forme[0],), t, device=self.device,
                            dtype=torch.long)
            eps_hat = self.model(x, tb, cond=cond)
            a_t = 1.0 - float(self.betas[t])
            ac_t = float(self.alphas_cumprod[t])
            b_t = float(self.betas[t])
            moyenne = (x - b_t / math.sqrt(1.0 - ac_t) * eps_hat) \
                / math.sqrt(a_t)
            if t > 0:
                x = moyenne + math.sqrt(b_t) * torch.randn(
                    x.shape, device=self.device, generator=gen)
            else:
                x = moyenne
        return x.clamp(-1.0, 1.0)


class EMA:
    """Moyenne mobile exponentielle des poids, utilisée pour l'échantillonnage.

    `ombre` garde une copie lissée des poids ; après l'entraînement,
    `copier_vers` injecte cette copie dans le modèle pour générer.
    """

    def __init__(self, model, decay=0.999):
        self.decay = decay
        self.ombre = {k: v.detach().clone()
                      for k, v in model.state_dict().items()}
        self._sauvegarde = None

    @torch.no_grad()
    def update(self, model):
        """Lisse les poids après chaque pas d'optimiseur."""
        for k, v in model.state_dict().items():
            o = self.ombre[k]
            if v.dtype.is_floating_point:
                o.mul_(self.decay).add_(v.detach(), alpha=1.0 - self.decay)
            else:
                o.copy_(v)

    @torch.no_grad()
    def copier_vers(self, model):
        """Injecte les poids EMA dans le modèle (appeler sauver() avant)."""
        model.load_state_dict(self.ombre)

    @torch.no_grad()
    def sauver(self, model):
        """Mémorise les poids courants pour pouvoir les restaurer."""
        self._sauvegarde = {k: v.detach().clone()
                            for k, v in model.state_dict().items()}

    @torch.no_grad()
    def restaurer(self, model):
        """Restaure les poids mémorisés par sauver()."""
        if self._sauvegarde is not None:
            model.load_state_dict(self._sauvegarde)
            self._sauvegarde = None


def save_checkpoint(chemin, model, ema=None, opt=None, pas=0, courbe=None,
                    scaler=None, config=None):
    """Point de reprise : poids, EMA, opt, scaler AMP, pas, courbe, config."""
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
    """Reprise : restaure model/EMA/opt/scaler ; renvoie pas, courbe, config."""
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
