#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
MOTEUR-VISION GEN3 — moteur PRINCIPAL de génération photoréaliste + vision avancée.

Architecture (VPS 1 vCPU / 2 Go RAM — mémoire ajustée) :
  · BASE photoréaliste : moteur diffusion local gen3 (poids sd-turbo déjà
    installés sur le VPS), exécuté en processus enfant via
    `scripts/photoreal-lot.mts` (tsx) — hors pm2, RAM+swap libres.
  · AMÉLIORATION : Real-ESRGAN x4plus (poids téléchargés sur le VPS) —
    restauration des détails et upscalance (photoréalisme visuel).
  · VALIDATION : score photoréalisme numpy (netteté Laplacien, entropie,
    dynamique tonale, coloration) + cohérence structurelle via Depth-Anything
    V2-Small — une vraie scène 3D a une profondeur structurée.
  · BOUCLE D'AJUSTEMENT CONTINUE : si score < seuil → régénération avec
    prompt durci + pas accrus (jusqu'à GEN3_VISION_MAX_ESSAIS), le meilleur
    rendu est toujours renvoyé, traçabilité complète des essais.
  · VISION AVANCÉE (/vision) : Depth-Anything (profondeur) + SAM ViT-B
    (segmentation) chargés À LA DEMANDE, un modèle lourd à la fois,
    DÉCHARGÉS après usage (RAM 2 Go).
  · REPI : en cas d'échec du service, la cascade Node existante
    (P1 HF API → P1b HF Spaces → P2 sd-turbo → P3 structurel) prend le relais.

Honnêteté : les scores sont des HEURISTIQUES traçables, jamais un verdict
absolu ; le service lève une erreur plutôt que de livrer une image vide.
"""

import base64
import gc
import io
import json
import math
import os
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image  # Pillow est léger ; `Image.open/new/...` au niveau module.

# ─── Configuration (mémoire ajustée via variables d'environnement) ───────────

PORT = int(os.environ.get("GEN3_VISION_PORT", "8100"))
RACINE = os.environ.get("GEN3_RACINE_PROJET", "/opt/gen3ia")
DOSSIER_POIDS = os.environ.get("GEN3_VISION_POIDS", "/opt/gen3ia/modeles-vision")
POIDS_REAL_ESRGAN = os.path.join(DOSSIER_POIDS, "RealESRGAN_x4plus.pth")
SEUIL = float(os.environ.get("GEN3_VISION_SEUIL", "55"))
MAX_ESSAIS = int(os.environ.get("GEN3_VISION_MAX_ESSAIS", "2"))
OUTSCALE = float(os.environ.get("GEN3_VISION_OUTSCALE", "2"))
TUILE = int(os.environ.get("GEN3_VISION_TUILE", "256"))
PAS_BASE = int(os.environ.get("GEN3_VISION_PAS_BASE", "2"))
TIMEOUT_BASE = int(os.environ.get("GEN3_VISION_TIMEOUT_BASE", "1500"))
MEM_MIN_ENFANT = os.environ.get("GEN3_VISION_MEM_MIN_ENFANT", "650")
HF_MODELE_DEPTH = os.environ.get("GEN3_VISION_DEPTH_MODELE", "depth-anything/Depth-Anything-V2-Small-hf")
HF_MODELE_CLIP = os.environ.get("GEN3_VISION_CLIP_MODELE", "openai/clip-vit-base-patch32")
HF_MODELE_SAM = os.environ.get("GEN3_VISION_SAM_MODELE", "facebook/sam-vit-base")
POINTS_SAM = int(os.environ.get("GEN3_VISION_SAM_POINTS", "9"))  # grille 3×3

# Un seul traitement lourd à la fois (RAM 2 Go) — verrou global.
VERROU_LOURD = threading.Lock()

# Cache HF local (poids installés sur le VPS, jamais re-téléchargés à chaud).
os.environ.setdefault("HF_HOME", os.path.join(DOSSIER_POIDS, "hf-cache"))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

JOURNAL = []


def journal(niveau, message):
    """Journal stdout (pm2 logs gen3-vision) + mémoire tournante pour /sante."""
    ligne = f"[moteur-vision] {time.strftime('%H:%M:%S')} {niveau} {message}"
    print(ligne, flush=True)
    JOURNAL.append(ligne)
    if len(JOURNAL) > 120:
        del JOURNAL[:60]


def ram_disponible_mo():
    try:
        with open("/proc/meminfo", "r") as f:
            for ligne in f:
                if ligne.startswith("MemAvailable:"):
                    return int(ligne.split()[1]) // 1024
    except Exception:
        pass
    return -1


# ─── Score photoréalisme (heuristiques numpy traçables) ──────────────────────

def _gris(img):
    img = img.convert("L")
    return list(img.getdata()), img.size


def nettete_laplacien(img):
    """Variance du Laplacien (4-voisinage) sur la luminance — netteté réelle."""
    pix, (l, h) = _gris(img)
    if l < 3 or h < 3:
        return 0.0
    lap = []
    for y in range(1, h - 1):
        base = y * l
        for x in range(1, l - 1):
            i = base + x
            v = 4 * pix[i] - pix[i - 1] - pix[i + 1] - pix[i - l] - pix[i + l]
            lap.append(v)
    if not lap:
        return 0.0
    n = len(lap)
    m = sum(lap) / n
    return sum((v - m) ** 2 for v in lap) / n


def entropie(img):
    pix, _ = _gris(img)
    hist = [0] * 256
    for v in pix:
        hist[v] += 1
    n = len(pix)
    e = 0.0
    for c in hist:
        if c:
            p = c / n
            e -= p * math.log2(p)
    return e


def dynamique_tonale(img):
    pix, _ = _gris(img)
    v = sorted(pix)
    n = len(v)
    p1, p99 = v[max(0, n // 100)], v[min(n - 1, (99 * n) // 100)]
    moyenne = sum(v) / n
    variance = sum((x - moyenne) ** 2 for x in v) / n
    return (p99 - p1) / 255.0, math.sqrt(variance) / 255.0


def coloration(img):
    """Coloration (Hasler-Süsstrunk simplifié) — variété chromatique réelle."""
    img = img.convert("RGB").resize((min(160, img.width), min(160, img.height)))
    pix = list(img.getdata())
    n = len(pix)
    rg = [(r - g) for r, g, _ in pix]
    yb = [((r + g) / 2 - b) for r, g, b in pix]
    def stats(seq):
        m = sum(seq) / n
        return m, math.sqrt(sum((x - m) ** 2 for x in seq) / n)
    mrg, srg = stats(rg)
    myb, syb = stats(yb)
    return math.sqrt(srg**2 + syb**2) + 0.3 * math.sqrt(mrg**2 + myb**2)


def nettete_relative(img):
    """p99 / mediane des gradients — discriminant structurel.

    Mesure du 2026-12-14 sur les rendus SD-Turbo reels : photo correcte
    8,0-11,5 ; bruit colore 3,0-3,4 ; image delavee 3,4. Une scene
    photographiee a des bords francs ET des zones lisses (distribution a
    queue lourde). Les quatre sous-scores historiques (nettete, entropie,
    dynamique, coloration) recompensent l'energie haute frequence, donc le
    BRUIT les maximise : un rendu de diffusion casse obtenait 100/100 et
    passait le seuil de 55. Ce ratio le rejette.
    """
    pix, (l, h) = _gris(img)
    if l < 3 or h < 3:
        return 0.0
    grads = []
    for y in range(1, h - 1):
        base = y * l
        for x in range(1, l - 1):
            i = base + x
            gx = pix[i + 1] - pix[i - 1]
            gy = pix[i + l] - pix[i - l]
            grads.append(math.hypot(gx, gy))
    if len(grads) < 4:
        return 0.0
    grads.sort()
    mediane = grads[len(grads) // 2] or 1e-6
    return grads[min(len(grads) - 1, int(len(grads) * 0.99))] / mediane


def scorer_photorealisme(img, carte_profondeur=None):
    """Score 0-100. Sous-scores renvoyés pour la traçabilité honnête."""
    petite = img.resize((min(320, img.width), min(320, img.height)))
    net = nettete_laplacien(petite)
    ent = entropie(petite)
    (dynamique, contraste_std) = dynamique_tonale(petite)
    col = coloration(petite)

    ratio = nettete_relative(petite)

    s_net = max(0.0, min(1.0, net / 500.0)) * 25
    s_ent = max(0.0, min(1.0, ent / 7.0)) * 25
    s_dyn = max(0.0, min(1.0, dynamique / 0.85)) * 20
    s_col = max(0.0, min(1.0, col / 60.0)) * 10
    total = s_net + s_ent + s_dyn + s_col
    sur_100 = 80.0

    # FACTEUR DE PLAUSIBILITE STRUCTURELLE (2026-12-14) : sans lui, du bruit
    # colore atteignait 100/100 et franchissait le seuil de regeneration.
    plausibilite = max(0.02, min(1.0, (ratio - 3.0) / 5.0))
    total *= plausibilite

    s_prof = None
    if carte_profondeur is not None:
        vals = list(carte_profondeur.getdata())
        m = sum(vals) / len(vals)
        std = math.sqrt(sum((v - m) ** 2 for v in vals) / len(vals))
        s_prof = max(0.0, min(1.0, std / 60.0)) * 20
        total += s_prof
        sur_100 = 100.0

    return round(100.0 * total / sur_100, 1), {
        "nettete_laplacien": round(net, 1),
        "entropie_bits": round(ent, 2),
        "dynamique_tonale": round(dynamique, 3),
        "contraste_std": round(contraste_std, 3),
        "coloration": round(col, 1),
        "nettete_relative": round(ratio, 2),
        "plausibilite": round(plausibilite, 3),
        "score_profondeur": None if s_prof is None else round(s_prof, 1),
    }


# ─── Base photoréaliste : moteur diffusion local (enfant tsx, poids VPS) ─────

def descripteurs_quality():
    return ("ultra realistic photograph, natural lighting, fine skin and material "
            "texture, realistic depth of field, 8k detail, sharp focus")


def liberer_caches_systeme():
    """Libère le buff/cache page (drop_caches 3) AVANT le spawn enfant.

    Le VPS 2 Go dispose de ~800 Mo de buff/cache récupérables : sans cela la
    garde mémoire du moteur enfant refuse le spawn (708 Mo disponibles < 900)
    alors que la génération est parfaitement faisable (technique déjà prouvée
    par le moteur Node — « drop_caches laisse ~1055 Mo disponibles »).
    Nécessite root : échec silencieux et tracé sinon (dégradation honnête)."""
    try:
        subprocess.run(["sync"], timeout=15)
        with open("/proc/sys/vm/drop_caches", "w") as f:
            f.write("3")
        time.sleep(1)
        journal("INFO", f"caches système libérés — MemAvailable {ram_disponible_mo()} Mo")
    except Exception as e:
        journal("WARN", f"drop_caches indisponible (dégradation honnête) : {e}")


def generer_base(prompt, pas=None):
    """Spawn du moteur enfant gen3 (poids sd-turbo sur le VPS). Retourne le PNG."""
    pas_effectif = pas or PAS_BASE
    # drop_caches SYSTÉMATIQUE avant spawn : le buff/cache (~800 Mo) masque la
    # RAM réellement disponible et fait échouer l'allocation WASM d'esbuild
    # (fallback « Cannot allocate Wasm memory », exit 137 — constat 13:31).
    # Garde après récupération : on refuse le spawn si la RAM réelle reste
    # insuffisante (dégradation honnête → cascade repli).
    liberer_caches_systeme()
    if ram_disponible_mo() < int(MEM_MIN_ENFANT):
        raise RuntimeError(
            f"mémoire insuffisante pour la base ({ram_disponible_mo()} Mo disponibles "
            f"après drop_caches, {MEM_MIN_ENFANT} requis) — cascade repli"
        )
    dossier = os.path.join(RACINE, "var", f"moteur-vision-base-{int(time.time()*1000)}")
    script = os.path.join(RACINE, "scripts", "photoreal-lot.mts")
    if not os.path.exists(script):
        raise RuntimeError(f"script moteur enfant absent : {script}")
    # BUNDLE PRÉCOMPILÉ (incidence 14:45) : tsx transpile via esbuild À CHAQUE
    # spawn — le fallback WASM « Out of memory » tue l'enfant de façon
    # intermittente sous pression mémoire, même avec overcommit=1. Le bundle
    # esbuild est compilé UNE fois (déployé/testé en amont) : le spawn lance
    # alors node directement — plus aucun transpillage au moment critique.
    bundle = os.path.join(RACINE, "var", "moteur-vision-dist", "photoreal-lot.mjs")
    if os.path.exists(bundle):
        cmd = ["node", bundle, prompt, "1", str(pas_effectif), dossier]
    else:
        tsx = os.path.join(RACINE, "node_modules", ".bin", "tsx")
        binaire = tsx if os.path.exists(tsx) else "tsx"
        cmd = [binaire, script, prompt, "1", str(pas_effectif), dossier]
    env = dict(os.environ)
    env["GEN3_PHOTOREAL_PAS"] = str(pas_effectif)
    env["GEN3_PHOTOREAL_MEM_MIN"] = MEM_MIN_ENFANT
    env.setdefault("HOME", "/root")
    journal("INFO", f"base sd-turbo : pas={pas_effectif} → spawn enfant")
    t0 = time.time()
    # RE-ESSAIS DE SPAWN (constat 14:21) : l'allocation WASM d'esbuild échoue
    # de façon INTERMITTENTE selon la fragmentation mémoire (exit 137,
    # « Cannot allocate Wasm memory ») alors que le moteur a déjà tourné
    # plusieurs fois sur ce VPS. 3 tentatives max, drop_caches + pause entre
    # chacune — les autres erreurs (poids, config) restent immédiates.
    resultat = None
    for tentative in range(1, 4):
        resultat = subprocess.run(
            cmd, cwd=RACINE, env=env, capture_output=True, text=True, timeout=TIMEOUT_BASE,
        )
        if resultat.returncode == 0:
            break
        transitoire = ("Wasm memory" in resultat.stderr) or resultat.returncode == 137
        journal("WARN", f"spawn enfant tentative {tentative}/3 échec ({resultat.returncode}, transitoire={transitoire})")
        if not transitoire or tentative == 3:
            break
        liberer_caches_systeme()
        time.sleep(15)
    duree = round(time.time() - t0, 1)
    if resultat.returncode != 0:
        raise RuntimeError(f"moteur enfant échec ({resultat.returncode}) : {resultat.stderr[-400:]}")
    ligne = next((l for l in reversed(resultat.stdout.splitlines()) if l.startswith("PHOTOREAL_LOT ")), None)
    if not ligne:
        raise RuntimeError("moteur enfant sans trace PHOTOREAL_LOT")
    info = json.loads(ligne[len("PHOTOREAL_LOT "):])
    fichiers = info.get("files") or []
    if not fichiers:
        raise RuntimeError("moteur enfant : aucun fichier produit")
    with open(fichiers[0], "rb") as f:
        png = f.read()
    if len(png) < 1000:
        raise RuntimeError("moteur enfant : sortie anormalement petite")
    journal("INFO", f"base OK en {duree}s ({len(png)} octets)")
    return png, duree


def durcir_prompt(prompt, essai):
    """Boucle d'ajustement : prompt durci à chaque ré-essai (changement de
    graine induit — la graine du moteur dérive du prompt)."""
    extraits = [
        f"{prompt}, {descripteurs_quality()}",
        f"{prompt}, cinematic photograph, {descripteurs_quality()}, soft shadows, rich micro textures",
        f"{prompt}, photorealistic scene, {descripteurs_quality()}, golden hour light, subtle film grain",
    ]
    return extraits[min(essai, len(extraits) - 1)]


# ─── Real-ESRGAN : restauration des détails + upscalance ─────────────────────

_REÉS_TORCH = None


def _torch():
    global _REÉS_TORCH
    if _REÉS_TORCH is None:
        import torch  # noqa: N813
        torch.set_num_threads(max(1, os.cpu_count() or 1))
        _REÉS_TORCH = torch
    return _REÉS_TORCH


class _RDB:
    """Réservé (aucun usage direct) — architecture RRDB définie plus bas."""


def _construire_rrdbnet(nb_blocs=23, nf=64, gc=32):
    """RRDBNet (architecture officielle Real-ESRGAN x4plus) en torch pur."""
    torch = _torch()
    import torch.nn as nn

    class ResidualDenseBlock(nn.Module):
        def __init__(self):
            super().__init__()
            self.conv1 = nn.Conv2d(nf, gc, 3, 1, 1)
            self.conv2 = nn.Conv2d(nf + gc, gc, 3, 1, 1)
            self.conv3 = nn.Conv2d(nf + 2 * gc, gc, 3, 1, 1)
            self.conv4 = nn.Conv2d(nf + 3 * gc, gc, 3, 1, 1)
            self.conv5 = nn.Conv2d(nf + 4 * gc, nf, 3, 1, 1)
            self.lrelu = nn.LeakyReLU(0.2, True)

        def forward(self, x):
            x1 = self.lrelu(self.conv1(x))
            x2 = self.lrelu(self.conv2(torch.cat((x, x1), 1)))
            x3 = self.lrelu(self.conv3(torch.cat((x, x1, x2), 1)))
            x4 = self.lrelu(self.conv4(torch.cat((x, x1, x2, x3), 1)))
            x5 = self.conv5(torch.cat((x, x1, x2, x3, x4), 1))
            return x5 * 0.2 + x

    class RRDB(nn.Module):
        def __init__(self):
            super().__init__()
            self.rdb1 = ResidualDenseBlock()
            self.rdb2 = ResidualDenseBlock()
            self.rdb3 = ResidualDenseBlock()

        def forward(self, x):
            out = self.rdb1(x)
            out = self.rdb2(out)
            out = self.rdb3(out)
            return out * 0.2 + x

    class RRDBNet(nn.Module):
        def __init__(self):
            super().__init__()
            self.conv_first = nn.Conv2d(3, nf, 3, 1, 1)
            self.body = nn.Sequential(*[RRDB() for _ in range(nb_blocs)])
            self.conv_body = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_up1 = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_up2 = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_hr = nn.Conv2d(nf, nf, 3, 1, 1)
            self.conv_last = nn.Conv2d(nf, 3, 3, 1, 1)
            self.lrelu = nn.LeakyReLU(0.2, True)

        def forward(self, x):
            feat = self.conv_first(x)
            feat = feat + self.conv_body(self.body(feat))
            feat = self.lrelu(self.conv_up1(torch.nn.functional.interpolate(feat, scale_factor=2, mode="nearest")))
            feat = self.lrelu(self.conv_up2(torch.nn.functional.interpolate(feat, scale_factor=2, mode="nearest")))
            out = self.lrelu(self.conv_hr(feat))
            return self.conv_last(out)

    return RRDBNet()


_MODELE_REÉS = None


def charger_real_esrgan():
    """Chargement paresseux du modèle Real-ESRGAN (poids sur le VPS)."""
    global _MODELE_REÉS
    if _MODELE_REÉS is not None:
        return _MODELE_REÉS
    if not os.path.exists(POIDS_REAL_ESRGAN):
        raise RuntimeError(f"poids Real-ESRGAN absents : {POIDS_REAL_ESRGAN}")
    torch = _torch()
    import numpy as np

    modele = _construire_rrdbnet()
    etat = torch.load(POIDS_REAL_ESRGAN, map_location="cpu", weights_only=True)
    # Le checkpoint officiel x4plus encapsule les poids sous « params_ema »
    # (ou « params » selon la release) — et certains exportateurs préfixent
    # « module. » (DataParallel). Normalisation AVANT load_state_dict strict.
    if isinstance(etat, dict) and "params_ema" in etat:
        etat = etat["params_ema"]
    elif isinstance(etat, dict) and "params" in etat:
        etat = etat["params"]
    if isinstance(etat, dict):
        etat = { (k[7:] if k.startswith("module.") else k): v for k, v in etat.items() }
    modele.load_state_dict(etat, strict=True)
    modele.eval()
    _MODELE_REÉS = modele
    journal("INFO", "Real-ESRGAN x4plus chargé")
    return modele


def ameliorer_real_esrgan(png_bytes, outscale=None):
    """Restauration Real-ESRGAN avec tuilage (RAM bornée) puis redimension
    finale à `outscale`× l'entrée (défaut GEN3_VISION_OUTSCALE)."""
    torch = _torch()
    import numpy as np

    facteur = float(outscale or OUTSCALE)
    modele = charger_real_esrgan()
    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    l, h = img.size
    echelle_x4 = 4
    sortie = Image.new("RGB", (l * echelle_x4, h * echelle_x4))
    # Tuilage SANS couture : chaque tuile porte une marge de contexte (16 px),
    # mais seule la zone CENTRALE upscalée est collée — les cœurs recouvrent
    # l'image exactement, aucun artefact de bord ni dernier-qui-écrase.
    marge = 16
    nombre_tuiles = 0
    t0 = time.time()
    with torch.no_grad():
        y = 0
        while y < h:
            x = 0
            cy1 = min(y + TUILE, h)
            while x < l:
                cx1 = min(x + TUILE, l)
                x_in, y_in = max(0, x - marge), max(0, y - marge)
                x_out, y_out = min(l, cx1 + marge), min(h, cy1 + marge)
                tuile = img.crop((x_in, y_in, x_out, y_out))
                tenseur = torch.from_numpy(np.array(tuile)).float().permute(2, 0, 1).unsqueeze(0) / 255.0
                agrandie = modele(tenseur).squeeze(0).clamp(0, 1).permute(1, 2, 0).mul(255).round().byte().numpy()
                up = Image.fromarray(agrandie)
                coeur_x = (x - x_in) * echelle_x4
                coeur_y = (y - y_in) * echelle_x4
                coeur_l = (cx1 - x) * echelle_x4
                coeur_h = (cy1 - y) * echelle_x4
                sortie.paste(up.crop((coeur_x, coeur_y, coeur_x + coeur_l, coeur_y + coeur_h)), (x * echelle_x4, y * echelle_x4))
                nombre_tuiles += 1
                if cx1 >= l:
                    break
                x += TUILE
            if cy1 >= h:
                break
            y += TUILE
    duree = round(time.time() - t0, 1)

    taille_finale = (max(1, round(l * facteur)), max(1, round(h * facteur)))
    finale = sortie.resize(taille_finale, Image.LANCZOS)
    tampon = io.BytesIO()
    finale.save(tampon, format="PNG")
    journal("INFO", f"Real-ESRGAN {l}x{h} → {taille_finale[0]}x{taille_finale[1]} en {duree}s ({nombre_tuiles} tuiles)")
    return tampon.getvalue(), duree


def decharger_real_esrgan():
    global _MODELE_REÉS
    if _MODELE_REÉS is not None:
        del _MODELE_REÉS
        _MODELE_REÉS = None
    gc.collect()
    journal("INFO", "Real-ESRGAN déchargé (RAM restituée)")


# ─── Vision avancée : Depth-Anything + SAM (transformers, lazy + déchargés) ───

def analyser_profondeur(png_bytes):
    """Carte de profondeur Depth-Anything V2-Small (chargé puis déchargé)."""
    from transformers import pipeline

    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    if max(img.size) > 512:
        img = img.resize((512, 512 * img.height // img.width))
    t0 = time.time()
    extracteur = pipeline("depth-estimation", model=HF_MODELE_DEPTH)
    resultat = extracteur(img)
    carte = resultat["depth"]
    duree = round(time.time() - t0, 1)
    tampon = io.BytesIO()
    carte.save(tampon, format="PNG")
    journal("INFO", f"profondeur analysée en {duree}s")
    return {
        "carte_base64": base64.b64encode(tampon.getvalue()).decode("ascii"),
        "taille": list(carte.size),
        "duree_s": duree,
        "modele": HF_MODELE_DEPTH,
    }


def analyser_segments(png_bytes):
    """Segmentation SAM ViT-B (facebook/sam-vit-base) — grille de points,
    un seul passage du codeur d'image, déchargé après usage."""
    from transformers import SamModel, SamProcessor
    import numpy as np

    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    if max(img.size) > 768:
        img = img.resize((768, 768 * img.height // img.width))
    t0 = time.time()
    processeur = SamProcessor.from_pretrained(HF_MODELE_SAM)
    modele = SamModel.from_pretrained(HF_MODELE_SAM)

    l, h = img.size
    points = [[
        [round(l * fx), round(h * fy)]
        for fx in (0.25, 0.5, 0.75) for fy in (0.25, 0.5, 0.75)
    ]][:1]
    entrees = processeur(img, input_points=points, return_tensors="pt")
    with __import__("torch").no_grad():
        sorties = modele(**entrees)
    masques = processeur.post_process_masks(
        sorties.pred_masks.cpu(), entrees["original_sizes"].tolist(), entrees["reshaped_input_sizes"].tolist(),
    )
    # iou_scores : (lot, point_batch, 3) — le meilleur des 3 masques multimask
    # est retenu pour chaque point de la grille (9 points → ≤ 9 segments).
    scores = sorties.iou_scores.cpu().numpy()
    segments = []
    for i, m in enumerate(masques):
        par_point = m.squeeze(0)  # (point_batch, 3, h, w)
        for p in range(par_point.shape[0]):
            iou_point = scores[i, p]
            idx = int(iou_point.argmax())
            arr = par_point[p, idx].numpy()
            aire = int(arr.sum())
            if aire < 500:
                continue
            ys, xs = np.where(arr)
            segments.append({
                "aire": aire,
                "boite": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())],
                "score_iou": round(float(iou_point[idx]), 3),
            })
    duree = round(time.time() - t0, 1)
    del modele, processeur
    gc.collect()
    journal("INFO", f"segmentation SAM : {len(segments)} segments en {duree}s")
    return {
        "segments": segments[:12],
        "nombre_segments": len(segments),
        "duree_s": duree,
        "modele": HF_MODELE_SAM,
    }


# ─── Boucle principale /generer : générer → améliorer → scorer → ré-essayer ──

def veto_clip_anatomie(png_bytes):
    """VETO CLIP — les heuristiques de texture ne voient PAS les défauts
    anatomiques (visage fondu, membres cassés) d'une diffusion trop rapide.
    CLIP compare le rendu à des descriptions « anatomie naturelle » vs
    « déformée » ; si la description déformée gagne, le rendu est rejeté
    sous le seuil → la boucle d'ajustement ré-essaie. Chargé puis déchargé
    (RAM 2 Go). Erreur CLIP → veto désactivé (honnête, dégradation tracée)."""
    import torch as torche
    from transformers import CLIPModel, CLIPProcessor

    img = Image.open(io.BytesIO(png_bytes)).convert("RGB").resize((224, 224))
    t0 = time.time()
    processeur = CLIPProcessor.from_pretrained(HF_MODELE_CLIP)
    modele = CLIPModel.from_pretrained(HF_MODELE_CLIP)
    textes = [
        "a photograph of an animal with natural anatomy, coherent proportions, correct limbs",
        "an image with distorted anatomy, deformed face, warped or extra limbs, unnatural proportions",
    ]
    with torche.no_grad():
        entrees = processeur(text=textes, images=[img], return_tensors="pt", padding=True)
        sorties = modele(**entrees)
        probabilites = sorties.logits_per_image.softmax(dim=1)[0].tolist()
    duree = round(time.time() - t0, 1)
    del modele, processeur
    gc.collect()
    journal("INFO", f"veto CLIP : naturel={probabilites[0]:.3f} déformé={probabilites[1]:.3f} en {duree}s")
    return {"naturel": round(probabilites[0], 3), "deforme": round(probabilites[1], 3), "duree_s": duree}


def generer_photorealiste(prompt, max_essais=None, rapide=False):
    """Boucle continue d'ajustement jusqu'au photoréalisme (ou meilleur effort
    traçable). Renvoie (png_final, meta_complète).

    MODE EXPRESS (it.169 — performance) : rapide=True → pas=1, un seul essai,
    SANS Real-ESRGAN (upscaling ~minutes + 900 Mo), SANS profondeur ni veto
    CLIP. Destiné à l'aperçu interactif du chat (< 3 min sur VPS 2 Go) ;
    le mode complet (défaut) reste la référence qualité finale."""
    essais_prevus = 1 if rapide else max(1, int(max_essais or MAX_ESSAIS))
    essais = []
    meilleur = None
    carte_prof = None

    for k in range(essais_prevus):
        pas = 1 if rapide else min(PAS_BASE + k, 4)
        prompt_essai = durcir_prompt(prompt, k)
        t0 = time.time()
        base_png, duree_base = generer_base(prompt_essai, pas=pas)

        # Vision de validation : profondeur sur la base (scène 3D cohérente ?)
        if rapide:
            carte_prof = None
            meta_prof = {"ignorée": "mode express"}
        else:
            try:
                prof = analyser_profondeur(base_png)
                carte_prof = Image.open(
                    io.BytesIO(base64.b64decode(prof["carte_base64"]))
                )
                meta_prof = {"modele": prof["modele"], "duree_s": prof["duree_s"]}
            except Exception as e:
                carte_prof = None
                meta_prof = {"erreur": str(e)[:200]}
                journal("WARN", f"profondeur indisponible (validation dégradée) : {e}")

        if rapide:
            amelioree, duree_res = base_png, 0.0
        else:
            amelioree, duree_res = ameliorer_real_esrgan(base_png)
            # Libérer IMMÉDIATEMENT le modèle Real-ESRGAN (~900 Mo) : le spawn de
            # l'essai suivant (tsx/esbuild + UNet) réclame cette RAM — constat
            # 14:08 : essai 2 en WASM OOM parce que le modèle restait en cache.
            decharger_real_esrgan()
        score, details = scorer_photorealisme(
            Image.open(io.BytesIO(amelioree)),
            carte_profondeur=carte_prof,
        )
        # Veto anatomique CLIP : les textures peuvent être parfaites alors que
        # l'anatomie est déformée (diffusion trop rapide) — le rendu suspect
        # est plafonné sous le seuil pour forcer la boucle à ré-essayer.
        meta_clip = None
        if rapide:
            meta_clip = {"ignoré": "mode express"}
        else:
            try:
                clip = veto_clip_anatomie(amelioree)
                meta_clip = clip
                # Marge de veto : probas softmax binaires souvent extrêmes — plafonner
                # seulement si « déformé » domine nettement (≥ 0.15 d'écart).
                if clip["deforme"] - clip["naturel"] > 0.15:
                    score = min(score, 45.0)
                    details["veto_clip"] = "anatomie suspecte — score plafonné"
            except Exception as e:
                meta_clip = {"erreur": str(e)[:200]}
                journal("WARN", f"veto CLIP indisponible (validation dégradée) : {e}")
        essai = {
            "essai": k + 1,
            "pas": pas,
            "duree_base_s": duree_base,
            "duree_real_esrgan_s": duree_res,
            "score": score,
            "details": details,
            "profondeur": meta_prof,
            "clip": meta_clip,
        }
        essais.append(essai)
        journal("INFO", f"essai {k+1}/{essais_prevus} → score {score} (seuil {SEUIL})")
        if meilleur is None or score > meilleur["score"]:
            meilleur = {"png": amelioree, "score": score, "essai": k + 1}
        if score >= SEUIL:
            break

    meta = {
        "moteur": "gen3-moteur-vision (sd-turbo local + Real-ESRGAN + Depth-Anything + veto CLIP)",
        "mode": "express" if rapide else "qualite",
        "realisme": "photoréaliste-local",
        "boucle": {"essais": essais, "seuil": SEUIL, "seuil_atteint": meilleur["score"] >= SEUIL},
        "score_final": meilleur["score"],
        "essai_retenu": meilleur["essai"],
    }
    return meilleur["png"], meta


# ─── Serveur HTTP (stdlib, localhost uniquement) ─────────────────────────────

class Traitement(BaseHTTPRequestHandler):
    server_version = "gen3-moteur-vision/1.0"

    def log_message(self, fmt, *args):  # journal compact
        journal("HTTP", fmt % args)

    def _repondre_json(self, code, objet):
        corps = json.dumps(objet, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def _corps_json(self):
        longueur = int(self.headers.get("Content-Length", "0"))
        if longueur <= 0 or longueur > 64 * 1024 * 1024:
            raise ValueError("corps de requête vide ou trop grand")
        return json.loads(self.rfile.read(longueur).decode("utf-8"))

    def do_GET(self):
        if self.path == "/sante":
            self._repondre_json(200, {
                "ok": True,
                "service": "gen3-moteur-vision",
                "ram_disponible_mo": ram_disponible_mo(),
                "poids": {
                    "real_esrgan": os.path.exists(POIDS_REAL_ESRGAN),
                    "base_tsx": os.path.exists(os.path.join(RACINE, "scripts", "photoreal-lot.mts")),
                },
                "seuil": SEUIL,
                "max_essais": MAX_ESSAIS,
                "modes": {
                    "qualite": "POST /generer {\"prompt\": ...} — boucle complète (défaut)",
                    "express": "POST /generer {\"prompt\": ..., \"rapide\": true} — pas=1 sans upscale/veto (aperçu < 3 min)",
                },
                "actif": VERROU_LOURD.locked(),
                "journal": JOURNAL[-8:],
            })
        else:
            self._repondre_json(404, {"erreur": "route inconnue (santé: GET /sante)"})

    def do_POST(self):
        if self.path == "/generer":
            if not VERROU_LOURD.acquire(blocking=False):
                self._repondre_json(503, {"erreur": "moteur déjà occupé (single-flight RAM 2 Go)"})
                return
            try:
                demande = self._corps_json()
                prompt = str(demande.get("prompt", "")).strip()
                if len(prompt) < 3:
                    self._repondre_json(400, {"erreur": "prompt requis (≥ 3 caractères)"})
                    return
                png, meta = generer_photorealiste(
                    prompt,
                    max_essais=demande.get("max_essais"),
                    rapide=bool(demande.get("rapide", False)),
                )
                self._repondre_json(200, {
                    "png_base64": base64.b64encode(png).decode("ascii"),
                    "octets": len(png),
                    "meta": meta,
                })
            except Exception as e:
                journal("ERREUR", f"/generer : {e}")
                self._repondre_json(500, {"erreur": str(e)[:500]})
            finally:
                decharger_real_esrgan()
                VERROU_LOURD.release()
        elif self.path == "/vision":
            if not VERROU_LOURD.acquire(blocking=False):
                self._repondre_json(503, {"erreur": "moteur déjà occupé (single-flight RAM 2 Go)"})
                return
            try:
                demande = self._corps_json()
                brut = str(demande.get("image_base64", "")).strip()
                if not brut:
                    self._repondre_json(400, {"erreur": "image_base64 requis"})
                    return
                png = base64.b64decode(brut)
                reponse = {"ok": True}
                if demande.get("profondeur", True):
                    try:
                        reponse["profondeur"] = analyser_profondeur(png)
                    except Exception as e:
                        reponse["profondeur"] = {"erreur": str(e)[:200]}
                if demande.get("segments", True):
                    try:
                        reponse["segments"] = analyser_segments(png)
                    except Exception as e:
                        reponse["segments"] = {"erreur": str(e)[:200]}
                self._repondre_json(200, reponse)
            except Exception as e:
                journal("ERREUR", f"/vision : {e}")
                self._repondre_json(500, {"erreur": str(e)[:500]})
            finally:
                gc.collect()
                VERROU_LOURD.release()
        else:
            self._repondre_json(404, {"erreur": "route inconnue (POST /generer | POST /vision)"})


def main():
    journal("INFO", f"démarrage moteur-vision gen3 : port {PORT}, seuil {SEUIL}, max_essais {MAX_ESSAIS}")
    serveur = ThreadingHTTPServer(("127.0.0.1", PORT), Traitement)
    serveur.daemon_threads = True
    serveur.serve_forever()


if __name__ == "__main__":
    main()
