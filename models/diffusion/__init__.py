"""gen3-diff : modèle de diffusion DDPM U-Net 64x64 (pur PyTorch).

Construit DE ZÉRO : aucun modèle pré-entraîné, aucune lib de diffusion
(torchvision / diffusers / HF hub exclus). Entraînement prévu sur GPU
Kaggle T4, datasets publics (CelebA), échantillonnage DDIM.
"""

from .unet import (AttentionBlock, Downsample, ResBlock, TimeEmbedding,
                   UNet, Upsample, nombre_parametres)
from .ddpm import (EMA, GaussianDiffusion, load_checkpoint, ordonnance_cosinus,
                   save_checkpoint)
from .data import CelebADataset, scanner_images

__all__ = [
    "UNet", "ResBlock", "AttentionBlock", "TimeEmbedding",
    "Downsample", "Upsample", "nombre_parametres",
    "GaussianDiffusion", "ordonnance_cosinus", "EMA",
    "save_checkpoint", "load_checkpoint",
    "CelebADataset", "scanner_images",
]
