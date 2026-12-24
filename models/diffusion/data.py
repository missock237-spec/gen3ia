"""Dataset images pour l'entraînement gen3-diff (CelebA et tout dossier local).

Charge les jpg/jpeg/png via PIL (PAS torchvision) :
- scan récursif (ou non) du dossier local passé en paramètre — le kernel
  Kaggle pointera vers /kaggle/input/... ;
- recadrage carré centré (centre-crop) puis redimensionnement taille x taille
  (64 par défaut) ;
- normalisation dans [-1, 1] (tenseur float32, format CHW).
"""
import os

import numpy as np
import torch
from PIL import Image
from torch.utils.data import Dataset

# Filtre de redimensionnement : LANCZOS (API stable Pillow 9 et +).
RESAMPLE = getattr(getattr(Image, "Resampling", Image), "LANCZOS")

# Extensions d'images acceptées (minuscules après normalisation).
EXTENSIONS = {".jpg", ".jpeg", ".png"}


def scanner_images(racine, recursive=True):
    """Scan d'un dossier : liste triée des chemins jpg/jpeg/png trouvés.

    Args:
        racine: dossier local quelconque.
        recursive: True -> parcours de tous les sous-dossiers (os.walk),
            False -> fichiers du dossier uniquement.
    """
    chemins = []
    if recursive:
        for dossier, _, fichiers in os.walk(racine):
            for f in sorted(fichiers):
                if os.path.splitext(f)[1].lower() in EXTENSIONS:
                    chemins.append(os.path.join(dossier, f))
    else:
        for f in sorted(os.listdir(racine)):
            p = os.path.join(racine, f)
            if os.path.isfile(p) and os.path.splitext(f)[1].lower() in EXTENSIONS:
                chemins.append(p)
    return sorted(chemins)


class CelebADataset(Dataset):
    """Dataset générique « dossier d'images » -> tenseurs (3, taille, taille).

    Fonctionne sur n'importe quel dossier local (Celéba attaché sous
    /kaggle/input sur Kaggle, ou mini-dossier de test en local). L'arborescence
    img_align_celeba/img_align_celeba/*.jpg de CelebA est gérée par le scan
    récursif : pas d'hypothèse sur la profondeur des dossiers.
    """

    def __init__(self, racine, taille=64, recursive=True):
        self.taille = taille
        self.chemins = scanner_images(racine, recursive=recursive)
        if not self.chemins:
            raise RuntimeError(f"aucune image jpg/jpeg/png trouvée sous {racine}")

    def __len__(self):
        return len(self.chemins)

    def charger(self, chemin):
        """PIL -> RGB -> crop carré centré -> resize -> tenseur [-1, 1] (CHW)."""
        img = Image.open(chemin).convert("RGB")
        w, h = img.size
        c = min(w, h)                                  # côté du carré central
        img = img.crop(((w - c) // 2, (h - c) // 2,
                        (w + c) // 2, (h + c) // 2))
        img = img.resize((self.taille, self.taille), RESAMPLE)
        arr = np.asarray(img, dtype=np.float32) / 255.0
        arr = arr * 2.0 - 1.0                          # [0,1] -> [-1,1]
        return torch.from_numpy(arr).permute(2, 0, 1).contiguous()

    def __getitem__(self, i):
        return self.charger(self.chemins[i])
