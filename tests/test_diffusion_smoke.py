#!/usr/bin/env python3
"""Smoke tests CPU de gen3-diff (aucun GPU requis).

Vérifie, composant par composant :
1. U-Net : forward (2,3,32,32) en config par défaut (spécification), forme de
   sortie identique, valeurs finies ; forward 64px ; comptage des paramètres
   (config par défaut (1,2,3,4) et variante budget (1,2,2,2)) ;
2. DDPM : une étape de perte MSE epsilon sur bruit synthétique (T réduit à
   50) + backward + un pas d'optimiseur ;
3. DDIM : 2 pas d'échantillonnage depuis bruit pur (T=50), forme/finite/
   clamp [-1,1], déterminisme par graine ;
4. EMA + checkpoint : round-trip save/load (poids, EMA, opt, pas, courbe) ;
5. data.py : mini-dossier de 2 PNG générés par PIL dans /tmp (dont un dans
   un sous-dossier), crop carré centré, tenseur (3,64,64) dans [-1,1].
Imprime un rapport final : PASS/FAIL par composant, paramètres, FLOPs,
débit estimé sur T4 (batch 32, 64px, fp16) et pas visés en 8 h.
"""
import math
import os
import sys
import tempfile
import time
import traceback

import numpy as np
import torch
import torch.nn as nn
from PIL import Image

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, RACINE)

from models.diffusion import (CelebADataset, EMA, GaussianDiffusion, UNet,
                              load_checkpoint, nombre_parametres,
                              save_checkpoint, scanner_images)

RESULTATS = []
ARTIFACTS = {}


def verifier(nom, fn):
    """Exécute un test, journalise PASS/FAIL avec la trace en cas d'échec."""
    try:
        detail = fn() or ""
        RESULTATS.append((nom, "PASS"))
        print(f"[PASS] {nom} {detail}", flush=True)
        return True
    except Exception:
        msg = traceback.format_exc(limit=4)
        RESULTATS.append((nom, "FAIL"))
        print(f"[FAIL] {nom}\n{msg}", flush=True)
        return False


# --------------------------------------------------------------------------
def test_unet_32px_defaut():
    """Forward (2,3,32,32) du U-Net par défaut (spécification (1,2,3,4))."""
    torch.manual_seed(0)
    m = UNet(image_size=64)                       # défauts = spécification
    m.eval()
    x = torch.randn(2, 3, 32, 32)
    t = torch.tensor([0, 49])
    with torch.no_grad():
        y = m(x, t)
    assert y.shape == x.shape, f"forme sortie {tuple(y.shape)} != entrée"
    assert torch.isfinite(y).all(), "sortie non finie (NaN/inf)"
    ARTIFACTS["unet_defaut"] = m
    return f"sortie {tuple(y.shape)}"


def test_unet_64px():
    """Forward 64px (batch 2) avec la variante légère (rapide sur CPU)."""
    torch.manual_seed(1)
    m = UNet(image_size=64, channel_mult=(1, 2, 2, 2))
    m.eval()
    x = torch.randn(2, 3, 64, 64)
    t = torch.tensor([5, 999])
    with torch.no_grad():
        y = m(x, t)
    assert y.shape == x.shape
    assert torch.isfinite(y).all()
    ARTIFACTS["unet_petit"] = m
    return "U-Net accepte 64px (et 32px, downsamplings adaptés)"


def test_parametres():
    """Compte les paramètres des deux configurations et les imprime."""
    m_def = ARTIFACTS["unet_defaut"]
    m_petit = ARTIFACTS["unet_petit"]
    n_def = nombre_parametres(m_def)
    n_petit = nombre_parametres(m_petit)
    ARTIFACTS["n_def"], ARTIFACTS["n_petit"] = n_def, n_petit
    print(f"    paramètres U-Net défaut (base 128, mults (1,2,3,4), "
          f"attn 16) : {n_def:,} ({n_def / 1e6:.1f} M)")
    print(f"    paramètres U-Net budget (base 128, mults (1,2,2,2)) : "
          f"{n_petit:,} ({n_petit / 1e6:.1f} M)")
    return None


def test_ddpm_perte():
    """Une étape de perte DDPM sur bruit synthétique (T réduit à 50)."""
    torch.manual_seed(2)
    m = ARTIFACTS["unet_defaut"]
    m.train()
    diff = GaussianDiffusion(m, T=50)             # T réduit pour le test
    ARTIFACTS["diff_defaut"] = diff
    x0 = torch.randn(2, 3, 32, 32)                # bruit synthétique comme x0
    perte = diff.perte(x0)
    assert torch.isfinite(perte), "perte non finie"
    perte.backward()
    somme_grads = sum(float(p.grad.abs().sum())
                      for p in m.parameters() if p.grad is not None)
    assert somme_grads > 0, "gradients nuls"
    opt = torch.optim.AdamW(m.parameters(), lr=1e-4)
    opt.step()
    opt.zero_grad(set_to_none=True)
    ARTIFACTS["opt_defaut"] = opt
    return f"perte={float(perte.detach()):.4f}, somme|grad|={somme_grads:.1f}"


def test_ddim_2_pas():
    """2 pas DDIM depuis bruit pur (T=50), déterminisme par graine."""
    m = ARTIFACTS["unet_defaut"]
    m.eval()
    diff = ARTIFACTS["diff_defaut"]
    forme = (2, 3, 32, 32)
    imgs = diff.ddim_sample(forme, steps=2, eta=0.0, graine=3)
    assert imgs.shape == forme
    assert torch.isfinite(imgs).all()
    assert float(imgs.min()) >= -1.0 and float(imgs.max()) <= 1.0
    imgs2 = diff.ddim_sample(forme, steps=2, eta=0.0, graine=3)
    assert torch.allclose(imgs, imgs2), "DDIM non déterministe (même graine)"
    return f"plage [{float(imgs.min()):.3f}; {float(imgs.max()):.3f}]"


def test_ema():
    """L'EMA lisse les poids modifiés : ombre != poids après opt.step()."""
    m = ARTIFACTS["unet_defaut"]
    m.train()
    ema = EMA(m, decay=0.9)
    x0 = torch.randn(2, 3, 32, 32)
    ARTIFACTS["diff_defaut"].perte(x0).backward()
    opt = ARTIFACTS["opt_defaut"]
    opt.step()                                    # modifie réellement les poids
    opt.zero_grad(set_to_none=True)
    avant = next(m.parameters()).detach().clone()
    ema.update(m)
    cle = next(iter(ema.ombre))
    assert cle == next(iter(m.state_dict())), "ordre ombre/paramètres incohérent"
    apres = ema.ombre[cle]
    assert not torch.equal(avant, apres), "EMA non mise à jour"
    ARTIFACTS["ema"] = ema
    return "EMA mise à jour, ombre != poids"


def test_checkpoint_roundtrip():
    """save/load : poids, EMA, opt, pas et courbe de perte restaurés."""
    torch.manual_seed(4)
    m2 = UNet(image_size=64, channel_mult=(1, 2, 2, 2))   # rapide sur CPU
    diff2 = GaussianDiffusion(m2, T=50)
    ema2 = EMA(m2, decay=0.999)
    opt2 = torch.optim.AdamW(m2.parameters(), lr=1e-4)
    perte = diff2.perte(torch.randn(2, 3, 32, 32))
    perte.backward()
    opt2.step()
    opt2.zero_grad(set_to_none=True)
    ema2.update(m2)
    chemin = os.path.join(tempfile.mkdtemp(prefix="ckpt_diff_"),
                          "gen3ia-diff-64.pt")
    courbe = [{"pas": 100, "loss": round(float(perte.detach()), 4)}]
    save_checkpoint(chemin, m2, ema2, opt2, pas=123, courbe=courbe,
                    scaler=None, config={"test": True, "T": 50})

    m3 = UNet(image_size=64, channel_mult=(1, 2, 2, 2))
    ema3 = EMA(m3, decay=0.999)
    opt3 = torch.optim.AdamW(m3.parameters(), lr=5e-3)   # lr différent -> écrasé
    st = load_checkpoint(chemin, m3, ema=ema3, opt=opt3)
    assert st["pas"] == 123, f"pas non restauré : {st['pas']}"
    assert st["courbe"] == courbe, "courbe non restaurée"
    for (k, a), (_, b) in zip(m2.state_dict().items(), m3.state_dict().items()):
        assert torch.equal(a, b), f"poids différents : {k}"
    for k in ema2.ombre:
        assert torch.equal(ema2.ombre[k], ema3.ombre[k]), f"EMA différente : {k}"
    steps2 = [s for g in opt2.state.values() for s in g.values()
              if torch.is_tensor(s) and s.numel() == 1]
    steps3 = [s for g in opt3.state.values() for s in g.values()
              if torch.is_tensor(s) and s.numel() == 1]
    assert steps3, "état optimiseur vide après reprise"
    assert all(torch.equal(a, b) for a, b in zip(steps2, steps3))
    return f"poids/EMA/opt/pas/courbe identiques ({st['pas']} pas)"


def test_dataset_mini_dossier():
    """data.py sur un mini-dossier de 2 PNG PIL (dont 1 dans un sous-dossier)."""
    tmp = tempfile.mkdtemp(prefix="mini_ds_")
    sous = os.path.join(tmp, "sous_dossier")
    os.makedirs(sous)
    for i, (x0_couleur) in enumerate([(255, 40, 40), (40, 255, 40)]):
        # 96x72 NON carré -> teste le recadrage carré centré ; dégradé léger.
        im = Image.new("RGB", (96, 72), x0_couleur)
        px = im.load()
        for yy in range(72):
            for xx in range(96):
                px[xx, yy] = (min(255, x0_couleur[0] + xx),
                              min(255, x0_couleur[1] + yy),
                              x0_couleur[2])
        chemin = sous if i == 0 else tmp
        im.save(os.path.join(chemin, f"img_{i}.png"))
    assert len(scanner_images(tmp)) == 2, "scan récursif : 2 images attendues"
    ds = CelebADataset(tmp, taille=64)
    assert len(ds) == 2
    e0, e1 = ds[0], ds[1]
    for e in (e0, e1):
        assert e.shape == (3, 64, 64), f"forme {tuple(e.shape)}"
        assert e.dtype == torch.float32
        assert float(e.min()) >= -1.0 and float(e.max()) <= 1.0
    return f"2 images, tenseurs {tuple(e0.shape)} dans [-1,1]"


# --------------------------------------------------------------------------
def flops_forward(model, taille):
    """FLOPs (multiplications-additions) d'un passage forward pour 1 image."""
    total = [0]
    poignees = []

    def crochet(mod, entree, sortie):
        if isinstance(mod, nn.Conv2d):
            k = mod.kernel_size[0] * mod.kernel_size[1]
            total[0] += 2 * sortie.numel() * (mod.in_channels // mod.groups) * k
        elif isinstance(mod, nn.Linear):
            total[0] += 2 * mod.in_features * mod.out_features

    for mod in model.modules():
        poignees.append(mod.register_forward_hook(crochet))
    model.eval()
    with torch.no_grad():
        model(torch.zeros(1, 3, taille, taille),
              torch.zeros(1, dtype=torch.long))
    for p in poignees:
        p.remove()
    return total[0]


def rapport_final():
    """Rapport final : PASS/FAIL, paramètres, estimations T4 et pas en 8 h."""
    ok = sum(1 for _, r in RESULTATS if r == "PASS")
    print("\n" + "=" * 72)
    print("RAPPORT FINAL — smoke tests gen3-diff (CPU)")
    print("=" * 72)
    for nom, r in RESULTATS:
        print(f"  {r}  {nom}")
    print(f"  -> {ok}/{len(RESULTATS)} tests PASS")

    n_def = ARTIFACTS.get("n_def", 0)
    n_petit = ARTIFACTS.get("n_petit", 0)
    print(f"\nModèle (défaut = spécification, base 128, mults (1,2,3,4), "
          f"attn 16, 4 têtes, FiLM 256) : {n_def:,} paramètres "
          f"({n_def / 1e6:.1f} M)")
    print(f"Variante budget (mults (1,2,2,2)) : {n_petit:,} paramètres "
          f"({n_petit / 1e6:.1f} M)")

    if "unet_defaut" in ARTIFACTS:
        fl64 = flops_forward(ARTIFACTS["unet_defaut"], 64)
        print(f"\nFLOPs forward / image 64px (défaut) : {fl64 / 1e9:.1f} GFLOPs")
        if "unet_petit" in ARTIFACTS:
            fl64p = flops_forward(ARTIFACTS["unet_petit"], 64)
            print(f"FLOPs forward / image 64px (budget) : {fl64p / 1e9:.1f} GFLOPs")
        print("\nDébit estimé T4 (batch 32, 64px, fp16/AMP, facteur fwd+bwd 3,3) :")
        print(f"  {'config':<10} {'TFLOPS 14':>12} {'TFLOPS 20':>12} "
              f"{'TFLOPS 25':>12}   (T4 fp16 soutenu réaliste)")
        for label, fl in (("défaut", fl64), ("budget", fl64p)):
            vitesses = [14e12 / (fl * 32 * 3.3), 20e12 / (fl * 32 * 3.3),
                        25e12 / (fl * 32 * 3.3)]
            print(f"  {label:<10} " + " ".join(f"{v:>10.2f} it/s"
                                                for v in vitesses))
        base = ARTIFACTS.get("n_def", 0)
        it_basse = 14e12 / (fl64 * 32 * 3.3)
        it_haute = 25e12 / (fl64 * 32 * 3.3)
        print(f"\nPas visés en 8 h (défaut) : {int(it_basse * 28800):,} à "
              f"{int(it_haute * 28800):,} pas d'optimiseur "
              f"(batch 32 -> {int(it_basse * 28800 * 32):,} à "
              f"{int(it_haute * 28800 * 32):,} images vues, "
              f"~{28800 * it_basse * 32 / 202599:.1f} à "
              f"{28800 * it_haute * 32 / 202599:.1f} époques CelebA)")
        print("VRAM estimée (défaut, batch 32) : ~4-6 Go sur 16 Go (T4) : ok")
    print("=" * 72)
    return ok == len(RESULTATS)


if __name__ == "__main__":
    tout_ok = (verifier("unet forward 32px (config par défaut)",
                        test_unet_32px_defaut)
               and verifier("unet forward 64px", test_unet_64px)
               and verifier("comptage paramètres", test_parametres)
               and verifier("ddpm perte + backward + step (T=50)",
                            test_ddpm_perte)
               and verifier("ddim 2 pas depuis bruit pur (T=50)",
                            test_ddim_2_pas)
               and verifier("ema update", test_ema)
               and verifier("checkpoint round-trip", test_checkpoint_roundtrip)
               and verifier("dataset mini-dossier PNG", test_dataset_mini_dossier)
               and rapport_final())
    sys.exit(0 if tout_ok else 1)
