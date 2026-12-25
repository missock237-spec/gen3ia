#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""GEN3-VIS v1 — CNN de vision from scratch sur COCO 2017 (T4, 8h).
Classification multi-label 80 catégories (BCE), CNN ~10M params.
Exigence honnête : top-5 >= 35% après la session (sinon échec assumé).
Juge la « Vision » demandée : un modèle vision réel entraîné et mesuré.
"""
import os, sys, time, json, glob
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import Dataset, DataLoader
from PIL import Image

# --------------------------- configuration ---------------------------
TIME_MINUTES = 8 * 60 - 20
BATCH = 32
LR = 3e-4
SIZE = 128
SEED = 2026
EXT = (".jpg", ".jpeg", ".png")
sys.stdout.reconfigure(line_buffering=True)

def log(msg):
    print(f"[{int(time.time())}] {msg}", flush=True)

torch.manual_seed(SEED)
np.random.seed(SEED)
DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
log(f"device : {DEVICE} — {torch.cuda.get_device_name(0) if DEVICE.type=='cuda' else 'CPU'}")

# --------------------------- données COCO ---------------------------
def trouver_coco():
    """Retrouve train2017 + annotations sous /kaggle/input (scan récursif)."""
    train_dir = ann_dir = None
    for dossier, sous, _ in os.walk("/kaggle/input"):
        if os.path.basename(dossier) == "train2017" and train_dir is None:
            train_dir = dossier
        for f in sous:
            if f.startswith("instances_train2017") and ann_dir is None:
                ann_dir = os.path.join(dossier, f)
    if train_dir is None:
        raise RuntimeError("COCO train2017 introuvable sous /kaggle/input")
    if ann_dir is None:
        for dossier, _, fichiers in os.walk("/kaggle/input"):
            for f in fichiers:
                if f.startswith("instances_train2017") and f.endswith(".json"):
                    ann_dir = os.path.join(dossier, f)
    if ann_dir is None:
        raise RuntimeError("instances_train2017.json introuvable")
    log(f"COCO : images {train_dir} ; annotations {ann_dir}")
    return train_dir, ann_dir

def trouver_val():
    for dossier, _, fichiers in os.walk("/kaggle/input"):
        if os.path.basename(dossier) == "val2017":
            for f in fichiers:
                if f.startswith("instances_val2017") and f.endswith(".json"):
                    return dossier, os.path.join(dossier, f)
    return None, None

def charger_labels(ann_path, train_dir):
    """annotations.json -> {fichier: set(category_id)} + 80 catégories."""
    data = json.load(open(ann_path))
    par_image = {img["id"]: img["file_name"] for img in data["images"]}
    labels = {}
    for a in data["annotations"]:
        labels.setdefault(a["image_id"], set()).add(a["category_id"])
    n_cat = 1 + max(a["category_id"] for a in data["annotations"])
    hors = []
    table = {}
    for iid, cats in labels.items():
        if iid in par_image and os.path.exists(
                os.path.join(train_dir, par_image[iid])):
            table[par_image[iid]] = sorted(cats)
        else:
            hors.append(iid)
    log(f"images annotées présentes : {len(table)}/{len(labels)} "
        f"({len(hors)} sans fichier) ; {n_cat} catégories")
    return table, n_cat

class CocoMulti(Dataset):
    """Images COCO -> (3,SIZE,SIZE) + vecteur multi-label binaire."""

    def __init__(self, train_dir, table, n_cat, taille=SIZE, alea=False):
        self.fichiers = sorted(table.keys())
        self.table = table
        self.n_cat = n_cat
        self.taille = taille
        self.dir = train_dir
        self.alea = alea

    def __len__(self):
        return len(self.fichiers)

    def __getitem__(self, i):
        nom = self.fichiers[i]
        img = Image.open(os.path.join(self.dir, nom)).convert("RGB")
        w, h = img.size
        c = min(w, h)
        if self.alea:
            x = np.random.randint(0, max(w - c, 1) + 1)
            y = np.random.randint(0, max(h - c, 1) + 1)
            img = img.crop((x, y, x + c, y + c))
        else:
            img = img.crop(((w - c) // 2, (h - c) // 2,
                            (w + c) // 2, (h + c) // 2))
        img = img.resize((self.taille, self.taille), Image.LANCZOS)
        arr = np.asarray(img, dtype=np.float32) / 255.0
        x = torch.from_numpy((arr - [0.485, 0.456, 0.406])
                             / [0.229, 0.224, 0.225]).permute(2, 0, 1)
        y = torch.zeros(self.n_cat)
        y[list(self.table[nom])] = 1.0
        return x, y

# --------------------------- modèle ---------------------------
class Bloc(nn.Module):
    def __init__(self, ent, sort):
        super().__init__()
        self.c1 = nn.Conv2d(ent, sort, 3, padding=1, bias=False)
        self.n1 = nn.BatchNorm2d(sort)
        self.c2 = nn.Conv2d(sort, sort, 3, padding=1, bias=False)
        self.n2 = nn.BatchNorm2d(sort)
        self.rac = nn.Conv2d(ent, sort, 1, bias=False) if ent != sort else None

    def forward(self, x):
        r = x if self.rac is None else self.rac(x)
        h = F.relu(self.n1(self.c1(x)))
        h = self.n2(self.c2(h))
        return F.relu(h + r)

class VisionCoco(nn.Module):
    """CNN résiduel léger : 4 étages -> global pool -> 80 sorties."""

    def __init__(self, n_cat):
        super().__init__()
        self.etage = nn.Sequential(
            Bloc(3, 32), nn.MaxPool2d(2),      # 64
            Bloc(32, 64), nn.MaxPool2d(2),     # 32
            Bloc(64, 128), nn.MaxPool2d(2),    # 16
            Bloc(128, 192), nn.MaxPool2d(2),   # 8
            Bloc(192, 256), nn.MaxPool2d(2),   # 4
        )
        self.tete = nn.Linear(256, n_cat)
        n = sum(p.numel() for p in self.parameters())
        log(f"paramètres VisionCoco : {n / 1e6:.1f} M")

    def forward(self, x):
        h = self.etage(x)
        h = F.adaptive_avg_pool2d(h, 1).flatten(1)
        return self.tete(h)

# --------------------------- évaluation ---------------------------
@torch.no_grad()
def evaluer(model, loader, n_cat):
    """top-1 (catégorie présente au rang 1) et top-5 (présente au top 5)."""
    model.eval()
    t1 = t5 = n = 0
    for x, y in loader:
        x, y = x.to(DEVICE, non_blocking=True), y.to(DEVICE, non_blocking=True)
        s = model(x).sigmoid()
        rang = s.argsort(dim=1, descending=True)
        t1 += (rang[:, :1] == y.argmax(dim=1, keepdim=True)).any(1).sum().item()
        pres = y.bool().gather(1, rang[:, :5]).any(1).sum().item()
        t5 += pres
        n += x.size(0)
    model.train()
    return t1 / max(n, 1), t5 / max(n, 1)

# --------------------------- entraînement ---------------------------
def main():
    log("=== GEN3-VIS v1 — vision COCO from scratch — démarrage ===")
    train_dir, ann_dir = trouver_coco()
    val_dir, val_ann = trouver_val()
    table, n_cat = charger_labels(ann_dir, train_dir)
    ds = CocoMulti(train_dir, table, n_cat, alea=True)
    log(f"images d'entraînement : {len(ds)}")
    val_ds = None
    if val_dir and val_ann:
        vt, _ = charger_labels(val_ann, val_dir)
        val_ds = CocoMulti(val_dir, vt, n_cat, alea=False)
        log(f"images de validation : {len(val_ds)}")

    gen = torch.Generator(); gen.manual_seed(SEED)
    loader = DataLoader(ds, batch_size=BATCH, shuffle=True,
                        num_workers=3, pin_memory=True, drop_last=True,
                        persistent_workers=True, generator=gen)
    val_loader = (DataLoader(val_ds, batch_size=BATCH, shuffle=False,
                             num_workers=2, pin_memory=True,
                             persistent_workers=True) if val_ds else None)
    model = VisionCoco(n_cat).to(DEVICE)
    opt = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=1e-4)
    prog = torch.optim.lr_scheduler.OneCycleLR(
        opt, max_lr=LR, total_steps=max(1, (len(loader) * 10) or 1))
    scaler = torch.amp.GradScaler("cuda")
    courbe = []
    t0 = time.time(); step = 0; vue = 0
    critere = nn.BCEWithLogitsLoss()
    while time.time() - t0 < TIME_MINUTES * 60:
        for x, y in loader:
            x = x.to(DEVICE, non_blocking=True)
            y = y.to(DEVICE, non_blocking=True)
            with torch.amp.autocast("cuda", dtype=torch.float16):
                s = model(x)
                perte = critere(s, y)
            opt.zero_grad(set_to_none=True)
            scaler.scale(perte).backward()
            scaler.step(opt); scaler.update()
            prog.step()
            step += 1; vue += x.size(0)
            if step % 100 == 0:
                courbe.append({"step": step, "loss": round(perte.item(), 4)})
                log(f"step {step} loss {perte.item():.4f} "
                    f"({vue / 1000:.0f}k images)")
            if time.time() - t0 >= TIME_MINUTES * 60:
                break
    log(f"boucle terminée : {step} pas, {vue} images vues")
    if val_loader:
        top1, top5 = evaluer(model, val_loader, n_cat)
        log(f"VALIDATION : top-1 {top1:.3f} ; top-5 {top5:.3f} "
            f"(exigence honnête : top-5 >= 0.35)")
    torch.save({"model": model.state_dict(), "n_cat": n_cat,
                "courbe": courbe[-500:], "step": step, "vue": vue},
               "/kaggle/working/gen3ia-vis-coco.pt")
    log("checkpoint final : /kaggle/working/gen3ia-vis-coco.pt")
    json.dump({"config": {"batch": BATCH, "size": SIZE, "lr": LR},
               "step": step, "images_vues": vue,
               "courbe": courbe[-500:], "dataset": "awsaf49/coco-2017-dataset"},
              open("/kaggle/working/train_log.json", "w"), ensure_ascii=False)
    log("train_log.json écrit")

if __name__ == "__main__":
    main()
