#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ORGANES NATIFS GEN3 — cycle 4 : créations SANS AUCUNE API.

Règle du propriétaire : les créations de gen3 sortent de ses propres organes.
Ce fichier est l'organe natif :
  1. GARDE-RÉSEAU : verrou interne installé à l'import — toute tentative de
     connexion sortante lève une exception. Aucune création ne peut appeler
     une API, même par accident.
  2. ORGANE DE PIXELS : rendu physique possédé par gen3 (numpy/PIL locaux) —
     diffusion atmosphérique, océan à stries et scintillement, neige par
     profondeur, étoiles avec PSF, faisceau volumétrique, étalonnage, vignette,
     grain argentique.
  3. ORGANE VOCAL : synthèse à formants français (source-filter, résonateurs
     Klatt), phonèmes par lexique possédé + règles, prosodie (déclinaison,
     montée interrogative, pauses, allongement final).
  4. ORGANE D'ENCODAGE LOCAL : ffmpeg (binaire du sandbox, aucun service).
  5. MÉTRIQUES DE MAÎTRISE : entropie, colorativité (Hasler), énergie des
     bords, plage dynamique, mouvement et lissité du film, F0 et prosodie.

Aucune dépendance réseau : numpy, PIL, scipy et ffmpeg sont des bibliothèques
locales, pas des services. Ce fichier n'importe jamais requests/urllib/http.
"""
import socket as _socket

# ── 1. GARDE-RÉSEAU (installé AVANT tout le reste) ──────────────────────────
class ReseauInterdit(Exception):
    """Toute création de gen3 doit rester locale : réseau interdit."""

def _refus(*_a, **_k):
    raise ReseauInterdit("appel réseau bloqué par le garde-réseau de gen3")

_socket.socket = _refus
_socket.create_connection = _refus
_socket.getaddrinfo = _refus

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SR = 22050

# ── 2. ORGANE DE PIXELS ──────────────────────────────────────────────────────
def _bruit(graine, forme, echelle_x, echelle_y, octaves=3):
    """Champ de bruit valeur multi-octaves, déterministe par graine."""
    rng = np.random.default_rng(graine)
    accu = np.zeros(forme, dtype=np.float64)
    amplitude = 1.0
    total = 0.0
    for o in range(octaves):
        gx = max(2, int(echelle_x * (2 ** o)))
        gy = max(2, int(echelle_y * (2 ** o)))
        grossiere = rng.random((gy, gx))
        couche = np.asarray(Image.fromarray((grossiere * 255).astype(np.uint8)).resize(
            (forme[1], forme[0]), Image.BILINEAR), dtype=np.float64) / 255.0
        accu += couche * amplitude
        total += amplitude
        amplitude *= 0.5
    return accu / total

def _gradient_vertical(H, W, haut, bas, horizon):
    """Ciel : interpolation du haut vers la ligne d'horizon, puis teinte basse."""
    yy = np.linspace(0.0, 1.0, H)[:, None] * np.ones((1, W))
    ciel = np.zeros((H, W, 3), dtype=np.float64)
    h = np.clip(yy / max(horizon, 1e-6), 0, 1)[:, :, None]
    for c in range(3):
        ciel[:, :, c] = haut[c] * (1 - h[:, :, 0]) + bas[c] * h[:, :, 0]
    return ciel, yy

def _soleil(img, yy, xs, ys, rayon, couleur, force):
    """Disque solaire + halo de diffusion atmosphérique."""
    H, W, _ = img.shape
    xx = np.arange(W)[None, :] * np.ones((H, 1))
    d2 = (xx - xs) ** 2 + (yy - ys) ** 2
    disque = np.exp(-d2 / (rayon ** 2))
    halo = np.exp(-d2 / (rayon * 9.0) ** 2) * 0.55
    intensite = (disque * 1.6 + halo) * force
    for c in range(3):
        img[:, :, c] += intensite * couleur[c]
    return img

def _tonemapper(img, graine, grain=3.0, vignette=0.42):
    """Étalonnage possédé par gen3 : courbe filmique, vignette, grain argentique."""
    x = np.clip(img, 0, 12)
    img = x / (1.0 + 0.22 * x)          # courbe filmique douce
    norme = max(float(np.percentile(img, 99.7)), 0.12)  # percentile : préserve la dynamique des scènes nocturnes
    img = np.power(np.clip(img / norme, 0, 1.2), 1.06)
    img = np.clip(img, 0, 1)
    H, W, _ = img.shape
    xx = np.linspace(-1, 1, W)[None, :] * np.ones((H, 1))
    yv = np.linspace(-1, 1, H)[:, None] * np.ones((1, W))
    v = 1.0 - vignette * (xx ** 2 + yv ** 2) * 0.75
    img *= v[:, :, None]
    rng = np.random.default_rng(graine + 77)
    img += rng.normal(0, grain / 255.0, img.shape)
    return np.clip(img, 0, 1)

def _vers_png(img, chemin):
    Image.fromarray((img * 255).astype(np.uint8)).save(chemin)

def fabrique_phare(W, H, plan):
    """Fabrique à couches : tout ce qui est statique est rendu UNE fois ;
    par frame, seuls les vagues (roll), le faisceau (angle) et le grain vivent.
    150 frames 1080p : ~30 s au lieu de ~4 min."""
    g = int(plan["graine"]) % 9973
    dorée = plan.get("heure", "doree") == "doree"
    haut = np.array([0.10, 0.14, 0.30]) if dorée else np.array([0.05, 0.07, 0.16])
    bas = np.array([0.85, 0.55, 0.28]) if dorée else np.array([0.30, 0.36, 0.48])
    horizon = 0.60
    img, yy = _gradient_vertical(H, W, haut, bas, horizon)
    sx, sy = W * 0.63, H * horizon * 0.80
    img = _soleil(img, yy, sx, sy, 26.0, np.array([1.0, 0.72, 0.38]), 1.0 if dorée else 0.5)
    nuages = _bruit(g + 1, (H // 2, W // 2), 6, 3, octaves=4)
    nuages = np.kron(nuages, np.ones((2, 2)))[:H // 2, :W]
    voile = np.clip((nuages - 0.52) * 2.4, 0, 1) * 0.5
    teinte_n = np.array([0.98, 0.62, 0.40]) if dorée else np.array([0.45, 0.50, 0.62])
    for c in range(3):
        img[:H // 2, :, c] += voile * teinte_n[c] * (0.6 + 0.4 * (1 - yy[:H // 2]))
    mh = H - int(H * horizon)
    stries = _bruit(g + 2, (mh, W), 26, 5, octaves=3)
    base = np.array([0.10, 0.16, 0.22]) if dorée else np.array([0.06, 0.10, 0.16])
    xx_mer = np.arange(W)[None, :] * np.ones((mh, 1))
    proche = np.abs(xx_mer - sx) / (W * 0.16)
    glitte = np.clip(_bruit(g + 3, (mh, W), 60, 8, 2) - 0.55, 0, 1) * np.exp(-proche * 2.2)
    brume = np.exp(-np.abs(yy - horizon) * 26.0) * 0.32
    img += brume[:, :, None] * np.array([0.95, 0.80, 0.65])
    # îlot rocheux étroit (ne masque pas la mer) + phare fin
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    rng = np.random.default_rng(g + 4)
    xg, xd = W * 0.42, W * 0.58
    hauts = [H * horizon - rng.random() * H * 0.028 for _ in range(9)]
    pts_rocher = [(int(xg), H * horizon)]
    for k, hk in enumerate(hauts):
        pts_rocher.append((int(xg + (k + 1) * (xd - xg) / 10), hk))
    pts_rocher.append((int(xd), H * horizon), )
    pts_rocher += [(int(xd) + int(W * 0.01), H * horizon + H * 0.02), (int(xg) - int(W * 0.01), H * horizon + H * 0.02)]
    d.polygon(pts_rocher, fill=(8, 10, 14, 255))
    bx, bw = W * 0.495, W * 0.021
    top = H * horizon - H * 0.26
    d.polygon([(bx - bw, H * horizon), (bx + bw, H * horizon), (bx + bw * 0.62, top), (bx - bw * 0.62, top)], fill=(14, 16, 20, 255))
    d.rectangle([bx - bw * 0.8, top - H * 0.022, bx + bw * 0.8, top], fill=(10, 12, 16, 255))
    img = np.asarray(Image.alpha_composite(Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).convert("RGBA"), overlay).convert("RGB"), dtype=np.float64) / 255.0
    xx = np.arange(W)[None, :] * np.ones((H, 1))
    lx, ly = bx, top - H * 0.010
    lanterne = np.exp(-(((xx - lx) ** 2 + (yy - ly) ** 2)) / 90.0)[:, :, None] * np.array([1.0, 0.9, 0.7]) * 0.9
    base_mer = base * np.ones((mh, W, 3))
    lxx = xx - lx
    lyy = yy - ly
    dist = np.sqrt(lxx ** 2 + lyy ** 2) + 1e-6
    ang = np.arctan2(lyy, lxx)

    def image(t, k_grain=0):
        mer = base_mer.copy()
        stries_k = np.roll(stries, int(t * mh * 0.9), axis=0) + 0.12 * math.sin(t * 5.2)
        lum = np.clip((stries_k - 0.5) * 1.8, -0.5, 0.9)
        mer += lum[:, :, None] * np.array([0.10, 0.15, 0.20])
        # profondeur : horizon clair, premier plan sombre + ligne d'horizon nette
        prof = np.linspace(0, 1, mh)[:, None] * np.ones((1, W))
        obscur = 0.5 + 0.5 * (1 - prof)
        mer *= obscur[:, :, None]
        mer -= (np.exp(-np.abs(np.arange(mh)[:, None] * np.ones((1, W)) - 5) / 9.0) * 0.16)[:, :, None] * np.array([0.5, 0.6, 0.7])
        img_t = img.copy()
        img_t[int(H * horizon):, :, :] += mer
        glitte_k = glitte * (0.35 + 0.65 * (1 - prof))
        img_t[int(H * horizon):, :, :] += glitte_k[:, :, None] * np.array([1.0, 0.72, 0.42]) * (0.9 if dorée else 0.4)
        angle = 2.2 + t * 0.9
        ecart = np.abs((ang - angle + np.pi) % (2 * np.pi) - np.pi)
        faisceau = np.exp(-(ecart / 0.085) ** 2) * np.exp(-dist / (W * 0.55)) * 0.75
        img_t += faisceau[:, :, None] * np.array([1.0, 0.94, 0.78]) + lanterne
        return _tonemapper(img_t, g + k_grain)

    return image

def scene_phare(W, H, plan, t=0.0, k_grain=0):
    return fabrique_phare(W, H, plan)(t, k_grain)

def scene_ours(W, H, plan, t=0.0):
    """Plaine de neige, sapins en couches, ours polaire en contre-jour, flocons par profondeur."""
    g = int(plan["graine"]) % 9973
    haut = np.array([0.52, 0.62, 0.78])
    bas = np.array([0.88, 0.90, 0.95])
    horizon = 0.52
    img, yy = _gradient_vertical(H, W, haut, bas, horizon)
    img = _soleil(img, yy, W * 0.70, H * horizon * 0.72, 34.0, np.array([1.0, 0.88, 0.70]), 0.45)
    # sol ondulé
    sol = np.clip((yy - horizon) / (1 - horizon), 0, 1)
    ondulation = _bruit(g + 1, (H, W), 9, 3, 2) * (sol > 0)
    neige = 0.86 + 0.10 * sol + ondulation * 0.06
    img *= neige[:, :, None]
    # sapins : 3 couches de profondeur (taille, opacité, brume)
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    rng = np.random.default_rng(g + 2)
    for couche, (n, taille, alpha) in enumerate([(9, 1.0, 235), (7, 0.62, 170), (6, 0.36, 110)]):
        for k in range(n):
            xk = rng.random() * W
            yk = H * horizon + rng.random() * H * 0.10
            h_sapin = H * 0.16 * taille * (0.7 + 0.6 * rng.random())
            w_sapin = h_sapin * 0.36
            ombre = int(30 + 10 * couche)
            # ombre portée douce au sol (les sapins ne flottent plus)
            d.ellipse([xk - w_sapin * 0.9, yk - 3, xk + w_sapin * 0.9, yk + 5 * taille], fill=(150, 158, 172, 90))
            for tri in range(3):
                frac = 1 - tri * 0.24
                y_base = yk - h_sapin * tri * 0.26
                d.polygon([(xk - w_sapin * frac, y_base), (xk + w_sapin * frac, y_base), (xk, y_base - h_sapin * 0.44 * frac)], fill=(ombre, ombre + 4, ombre + 8, alpha))
            d.rectangle([xk - w_sapin * 0.08, yk, xk + w_sapin * 0.08, yk + h_sapin * 0.10], fill=(ombre, ombre, ombre, alpha))
    # ours : silhouette noire-bleutée, rim light sur le dos
    ox, oy = W * 0.42, H * 0.78
    sc = H / 768.0
    corps = [(ox - 78 * sc, oy), (ox - 60 * sc, oy - 44 * sc), (ox - 20 * sc, oy - 52 * sc), (ox + 40 * sc, oy - 46 * sc), (ox + 70 * sc, oy - 18 * sc), (ox + 66 * sc, oy), (ox - 78 * sc, oy)]
    d.polygon(corps, fill=(24, 28, 38, 255))
    d.ellipse([ox + 34 * sc, oy - 74 * sc, ox + 74 * sc, oy - 34 * sc], fill=(26, 30, 40, 255))
    d.ellipse([ox + 8 * sc, oy - 30 * sc, ox + 46 * sc, oy - 2 * sc], fill=(22, 26, 36, 255))
    img = np.asarray(Image.alpha_composite(Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).convert("RGBA"), overlay).convert("RGB"), dtype=np.float64) / 255.0
    # rim light (liseré doré côté soleil) : bord supérieur du corps
    img = _rim(img, ox, oy, sc)
    # flocons : chute + dérive, taille par profondeur, flou par distance
    img = _flocons(img, g, t, n=760)
    return _tonemapper(img, g, grain=2.4, vignette=0.34)

def _rim(img, ox, oy, sc):
    """Liseré doré TENU sur le dos de l'ours (pas un halo rond)."""
    H, W, _ = img.shape
    xx = np.arange(W)[None, :] * np.ones((H, 1))
    yy = np.linspace(0, 1, H)[:, None] * np.ones((1, W)) * H
    d2 = (xx - ox) ** 2 / (88 * sc) ** 2 + (yy - (oy - 50 * sc)) ** 2 / (46 * sc) ** 2
    bord = np.exp(-d2) * np.exp(-(np.abs(yy - (oy - 50 * sc)) / (10 * sc)) ** 2)
    img += bord[:, :, None] * np.array([1.0, 0.85, 0.6]) * 0.22
    return img

def _flocons(img, graine, t, n=760):
    H, W, _ = img.shape
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    rng = np.random.default_rng(graine + 9)
    for _ in range(n):
        px, prof = rng.random() * W, 0.25 + 0.75 * rng.random()
        py = ((rng.random() + t * (0.22 + 0.5 * prof)) % 1.0) * H
        px = (px + math.sin(t * 2.0 + py * 0.02) * 26 * prof) % W
        r = 1.2 + 3.4 * prof
        a = int(120 + 135 * prof)
        d.ellipse([px - r, py - r, px + r, py + r], fill=(255, 255, 255, a))
    overlay = overlay.filter(ImageFilter.GaussianBlur(0.8))
    img = np.asarray(Image.alpha_composite(Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).convert("RGBA"), overlay).convert("RGB"), dtype=np.float64) / 255.0
    return img

def scene_observatoire(W, H, plan, t=0.0):
    """Ciel profond : voie lactée, PSF d'étoiles, dôme sur colline, fente lumineuse."""
    g = int(plan["graine"]) % 9973
    haut = np.array([0.008, 0.012, 0.03])
    bas = np.array([0.04, 0.055, 0.10])
    horizon = 0.74
    img, yy = _gradient_vertical(H, W, haut, bas, horizon)
    voie = _bruit(g + 1, (H, W), 14, 4, 4)
    diag = np.abs((np.arange(W)[None, :] * 0.35 + H * 0.30) - np.linspace(0, H, H)[:, None] * np.ones((1, W)) - H * 0.12)
    bande = np.exp(-(diag / (H * 0.10)) ** 2)
    img += (voie * bande * 0.9)[:, :, None] * np.array([0.55, 0.58, 0.72])
    rng = np.random.default_rng(g + 2)
    xx = np.arange(W)[None, :] * np.ones((H, 1))
    for _ in range(1500):
        ex, ey = rng.random() * W, rng.random() * H * horizon * 0.96
        mag = rng.random()
        r = 0.6 + 2.2 * mag ** 3
        force = 0.35 + 1.2 * mag ** 2
        teinte = np.array([0.85 + 0.15 * rng.random(), 0.9, 1.0])
        # PSF dans une fenêtre locale seulement (plein canvas = 47 s pour 1500 étoiles)
        rayon = int(3 + 5 * mag ** 2)
        x0, x1 = int(max(0, ex - rayon - 1)), int(min(W, ex + rayon + 2))
        y0, y1 = int(max(0, ey - rayon - 1)), int(min(H * horizon * 0.98, ey + rayon + 2))
        if x1 <= x0 or y1 <= y0: continue
        wx = np.arange(x0, x1)[None, :] * np.ones((y1 - y0, 1))
        wy = np.arange(y0, y1)[:, None] * np.ones((1, x1 - x0))
        psf = np.exp(-(((wx - ex) ** 2 + (wy - ey) ** 2)) / (r * r * 2.0))
        img[y0:y1, x0:x1, :] += psf[:, :, None] * teinte * force
        if mag > 0.93:  # croix de diffraction : deux bandes fines, fenêtres bornées AVANT construction
            bx0, bx1 = int(max(0, ex - 45)), int(min(W, ex + 45))
            by0, by1 = int(max(0, ey - 2)), int(min(H * horizon * 0.98, ey + 3))
            if bx1 > bx0 and by1 > by0:
                wx2 = np.arange(bx0, bx1)[None, :] * np.ones((by1 - by0, 1))
                wy2 = np.arange(by0, by1)[:, None] * np.ones((1, bx1 - bx0))
                croix = np.exp(-np.abs(wx2 - ex) / (22 * mag)) * np.exp(-np.abs(wy2 - ey) / 1.8)
                img[by0:by1, bx0:bx1, :] += croix[:, :, None] * teinte * 0.30
            vy0, vy1 = int(max(0, ey - 30)), int(min(H * horizon * 0.98, ey + 30))
            vx0, vx1 = int(max(0, ex - 2)), int(min(W, ex + 3))
            if vx1 > vx0 and vy1 > vy0:
                wx2 = np.arange(vx0, vx1)[None, :] * np.ones((vy1 - vy0, 1))
                wy2 = np.arange(vy0, vy1)[:, None] * np.ones((1, vx1 - vx0))
                croix = np.exp(-np.abs(wy2 - ey) / (22 * mag)) * np.exp(-np.abs(wx2 - ex) / 1.8)
                img[vy0:vy1, vx0:vx1, :] += croix[:, :, None] * teinte * 0.30
    lune = np.exp(-(((xx - W * 0.18) ** 2 + (yy - H * 0.16) ** 2)) / 2600.0)
    img += lune[:, :, None] * np.array([0.9, 0.92, 1.0]) * 0.35
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    d.polygon([(0, H), (0, H * horizon + H * 0.05), (W * 0.28, H * horizon), (W * 0.55, H * horizon + H * 0.04), (W, H * horizon + H * 0.02), (W, H)], fill=(6, 7, 12, 255))
    cx, cy, r = W * 0.5, H * horizon, W * 0.10
    d.pieslice([cx - r, cy - r, cx + r, cy + r], 180, 360, fill=(10, 12, 18, 255))
    # fente fine du dôme : lame lumineuse étroite, pas un quart de camembert
    fx = cx + r * 0.62
    d.line([(cx, cy - r * 0.92), (fx, cy - r * 0.30)], fill=(150, 105, 40, 255), width=max(3, int(r * 0.055)))
    d.rectangle([cx - r, cy, cx + r, cy + H * 0.05], fill=(10, 12, 18, 255))
    img = np.asarray(Image.alpha_composite(Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).convert("RGBA"), overlay).convert("RGB"), dtype=np.float64) / 255.0
    lueur = np.exp(-(((xx - cx) ** 2 + (yy - cy) ** 2)) / (r * r * 0.5)) * 0.25
    img += lueur[:, :, None] * np.array([1.0, 0.75, 0.4])
    return _tonemapper(img, g, grain=2.0, vignette=0.5)

SCENES = {"phare-mer": scene_phare, "ours-neige": scene_ours, "observatoire-etoiles": scene_observatoire}

def methriques_image(chemin):
    im = np.asarray(Image.open(chemin).convert("RGB"), dtype=np.float64) / 255.0
    lum = im.mean(axis=2)
    hist, _ = np.histogram(lum, bins=64, range=(0, 1))
    p = hist / max(hist.sum(), 1)
    entropie = float(-np.sum(p[p > 0] * np.log2(p[p > 0])))
    rg, rb = im[:, :, 0] - im[:, :, 1], im[:, :, 1] - im[:, :, 2]
    colorativite = float(np.sqrt(rg.std() ** 2 + rb.std() ** 2) + 0.3 * np.sqrt(rg.mean() ** 2 + rb.mean() ** 2))
    bords = float(np.abs(np.diff(lum, axis=0)).mean() + np.abs(np.diff(lum, axis=1)).mean())
    plage = float((np.percentile(lum, 95) - np.percentile(lum, 5)) * 100)
    score = round(entropie * 12 + colorativite * 8 + bords * 220 + plage * 0.4, 1)
    return {"entropie": round(entropie, 2), "colorativite": round(colorativite, 1), "energie_bords": round(bords, 4), "plage_dynamique": round(plage, 1), "score_realisme": score}

# ── 3. ORGANE VOCAL (formants français) ──────────────────────────────────────
PHONEMES = {
    "a": (700, 1250, 2600, 1.0, "voy"), "e": (420, 2150, 2750, 1.0, "voy"), "ɛ": (560, 1850, 2550, 1.0, "voy"),
    "i": (280, 2350, 3100, 1.0, "voy"), "o": (480, 900, 2450, 1.0, "voy"), "ɔ": (560, 1000, 2400, 1.0, "voy"),
    "u": (300, 820, 2350, 1.0, "voy"), "y": (280, 1750, 2350, 1.0, "voy"), "ø": (390, 1700, 2450, 1.0, "voy"),
    "ə": (460, 1450, 2450, 0.9, "voy"), "ɑ̃": (620, 1000, 2400, 0.85, "voy"), "ɔ̃": (480, 850, 2350, 0.85, "voy"),
    "ɛ̃": (530, 1450, 2400, 0.8, "voy"), "œ̃": (550, 1250, 2400, 0.8, "voy"),
    "j": (280, 2350, 3100, 0.7, "voy"), "w": (300, 820, 2350, 0.7, "voy"), "ɥ": (280, 1750, 2350, 0.7, "voy"),
    "m": (260, 1000, 2200, 0.7, "nas"), "n": (300, 1700, 2600, 0.7, "nas"), "ɲ": (300, 1800, 2600, 0.7, "nas"),
    "l": (380, 1100, 2700, 0.75, "nas"), "ʁ": (420, 1300, 2400, 0.5, "nas"),
    "f": (1400, 4200, 0, 0.35, "bruit_b"), "s": (6200, 7500, 0, 0.4, "bruit_h"), "ʃ": (2400, 3400, 0, 0.4, "bruit_m"),
    "v": (1400, 4200, 0, 0.3, "bruit_b"), "z": (6200, 7500, 0, 0.3, "bruit_h"), "ʒ": (2400, 3400, 0, 0.3, "bruit_m"),
    "p": (600, 1200, 0, 0.5, "stop"), "t": (4200, 5200, 0, 0.5, "stop"), "k": (1900, 2600, 0, 0.5, "stop"),
    "b": (400, 1000, 0, 0.4, "stop"), "d": (2800, 3600, 0, 0.4, "stop"), "g": (1700, 2200, 0, 0.4, "stop"),
    "_": (0, 0, 0, 0.0, "pause"),
}
LEXIQUE = {"est": "ɛ", "et": "e", "une": "yn", "un": "œ̃", "le": "lə", "la": "la", "les": "le", "du": "dy", "des": "de",
    "il": "il", "elle": "ɛl", "ils": "il", "à": "a", "a": "a", "au": "o", "aux": "o", "ce": "sə", "cette": "sɛt",
    "sert": "sɛʁ", "tour": "tuʁ", "phare": "faʁ", "côte": "kot", "élevée": "elve", "guider": "gide", "navires": "naviʁ",
    "blanc": "blɑ̃", "neige": "nɛʒ", "ours": "uʁs", "lune": "lyn", "soleil": "sɔlɛj", "étoile": "etwal", "étoiles": "etwal",
    "fusée": "fyze", "moteurs": "motœʁ", "ciel": "sjɛl", "balle": "bal", "gravité": "gʁavite", "tombe": "tɔ̃b",
    "rebondit": "ʁəbɔ̃di", "mémoire": "memwaʁ", "cerveau": "sɛʁvo", "humain": "ymɛ̃", "milliards": "mijaʁ",
    "neurones": "nœʁɔn", "signaux": "siɲo", "image": "imaʒ", "images": "imaʒ", "native": "nativ", "natif": "natif",
    "noyau": "nojo", "organe": "ɔʁgan", "pixels": "piksɛl", "plan": "plɑ̃", "voix": "vwa", "script": "skʁipt",
    "film": "film", "scène": "sɛn", "artefact": "aʁtefakt", "œuvre": "œvʁ", "licence": "lisɑ̃s", "qualité": "kalite",
    "formants": "fɔʁmɑ̃", "prosodie": "pʁɔzodi", "garde": "gaʁd", "réseau": "ʁezjo", "bloque": "blɔk", "création": "kʁeasjɔ̃",
    "créations": "kʁeasjɔ̃", "produis": "pʁɔdɥi", "peinte": "pɛ̃t", "localement": "lɔkalmɑ̃", "sans": "sɑ̃", "avec": "avɛk",
    "mes": "me", "tes": "te", "son": "sɔ̃", "sa": "sa", "ses": "se", "pour": "puʁ", "par": "paʁ", "dans": "dɑ̃",
    "est-ce": "ɛs", "que": "kə", "qui": "ki", "quoi": "kwa", "comment": "kɔmɑ̃", "pourquoi": "puʁkwa",
    "génère": "ʒeneʁ", "généré": "ʒeneʁe", "générer": "ʒeneʁe", "fonctionne": "fɔksjɔn", "vraie": "vʁɛ", "vrais": "vʁɛ",
    "photoréalisme": "fotoʁealism", "photoréaliste": "fotoʁealist", "photographie": "fotogʁafi", "ressemble": "ʁɛsɑ̃bl",
    "lumière": "lymjɛʁ", "matière": "masjɛʁ", "détails": "detaj", "fiable": "fjabl", "fidèle": "fidɛl", "grand": "gʁɑ̃",
    "montre": "mɔ̃tʁ", "décor": "dekaʁ", "déplacement": "deplasmɑ̃", "travelling": "tʁavelĩg", "panoramique": "panoʁamik",
    "cinéma": "sinema", "cinématographique": "sinematogʁafik", "vidéo": "video", "vidéos": "video", "audio": "odjo",
    "naturel": "natyʁɛl", "naturelle": "natyʁɛl", "commercialisables": "kɔmeʁsjalizabl", "commercialisable": "kɔmeʁsjalizabl",
    "prêts": "pʁɛ", "prêt": "pʁɛ", "finie": "fini", "fini": "fini", "format": "fɔʁma", "métadonnées": "metadɔne",
    "mesures": "mezyʁ", "exploitation": "ɛksplwatasjɔ̃", "claires": "klɛʁ", "vendu": "vɑ̃dy", "vente": "vɑ̃t"}

DIGRAPHS = [("ph", "f"), ("ch", "ʃ"), ("gn", "ɲ"), ("qu", "k"), ("eau", "o"), ("au", "o"), ("ou", "u"), ("oi", "w a".replace(" ", "")),
    ("ai", "ɛ"), ("ei", "ɛ"), ("eu", "ø"), ("œu", "ø"), ("an", "ɑ̃"), ("en", "ɑ̃"), ("am", "ɑ̃"), ("em", "ɑ̃"),
    ("on", "ɔ̃"), ("om", "ɔ̃"), ("in", "ɛ̃"), ("ain", "ɛ̃"), ("ein", "ɛ̃"), ("aim", "ɛ̃"), ("ien", "jɛ̃"), ("ss", "s"), ("ll", "l"), ("tt", "t"), ("mm", "m"), ("nn", "n"), ("rr", "ʁ"), ("pp", "p"), ("ff", "f")]

def mot_vers_phonemes(mot):
    mot = mot.lower()
    if mot in LEXIQUE:
        return LEXIQUE[mot].split()
    hors = []
    if len(mot) >= 3 and mot.endswith("ent"):
        hors = ["ɑ̃"]; mot = mot[:-3]
    elif len(mot) >= 2 and (mot.endswith("es") or mot.endswith("e")):
        hors = []; mot = mot[:-2] if mot.endswith("es") else mot[:-1]
    elif len(mot) >= 2 and mot[-1] in "s t d x z p".split() and mot not in ("ours",):
        mot = mot[:-1]
    out, i = [], 0
    while i < len(mot):
        if i + 1 < len(mot) and mot[i] == "e" and mot[i + 1] in "iuy":
            out.append("j"); i += 2; continue
        for pat, ph in DIGRAPHS:
            if mot.startswith(pat, i):
                if pat in ("an", "am", "em") and i + 2 == len(mot) and mot[-1] in "e":
                    break
                out.append(ph); i += len(pat); break
        else:
            c = mot[i]
            if c in "éèêë": out.append("e" if c == "é" else "ɛ")
            elif c == "à": out.append("a")
            elif c == "â": out.append("ɑ̃")
            elif c == "ô": out.append("o")
            elif c in "îï": out.append("i")
            elif c == "û": out.append("y")
            elif c == "ç": out.append("s")
            elif c == "e":
                if i == len(mot) - 1: out.append("ə")
                else: out.append("ə")
            elif c == "a": out.append("a")
            elif c == "i": out.append("i")
            elif c == "o": out.append("o")
            elif c == "u": out.append("y")
            elif c == "y": out.append("i")
            elif c == "b": out.append("b")
            elif c == "c": out.append("s" if i + 1 < len(mot) and mot[i + 1] in "eièéêy" else "k")
            elif c == "d": out.append("d")
            elif c == "f": out.append("f")
            elif c == "g": out.append("ʒ" if i + 1 < len(mot) and mot[i + 1] in "eièéêy" else "g")
            elif c == "h": pass
            elif c == "j": out.append("ʒ")
            elif c == "k": out.append("k")
            elif c == "l": out.append("l")
            elif c == "m": out.append("m")
            elif c == "n": out.append("n")
            elif c == "p": out.append("p")
            elif c in "q": out.append("k")
            elif c == "r": out.append("ʁ")
            elif c == "s": out.append("s")
            elif c == "t": out.append("t")
            elif c == "v": out.append("v")
            elif c == "w": out.append("w")
            elif c == "x": out.append("ks")
            elif c == "z": out.append("z")
            i += 1
    return out + hors

def texte_vers_phonemes(texte):
    """Segmentation prosodique : phrases, virgules, mots, pauses."""
    phrases = []
    for phrase in [p.strip() for p in texte.replace("!", ".").replace("?", "?").split(".") if p.strip()]:
        interrogative = "?" in texte[texte.find(phrase[:12]):texte.find(phrase[:12]) + len(phrase) + 1] if phrase[:12] in texte else False
        groupes = []
        for groupe in phrase.split(","):
            mots = [m for m in groupe.strip().lower().replace("'", "' ").replace("'", "'").split() if m]
            mots_ph = []
            for mot in mots:
                propre = mot.strip("«»()\".,;:!?")
                if not propre: continue
                for morceau in propre.split("'"):
                    if not morceau: continue
                    if morceau == "l" or morceau == "d" or morceau == "j" or morceau == "n" or morceau == "c" or morceau == "s":
                        mots_ph.append({"l": ["ɛl"], "d": ["d"], "j": ["ʒ"], "n": ["n"], "c": ["s"], "s": ["s"]}[morceau])
                    elif morceau == "qu":
                        mots_ph.append(["k"])
                    else:
                        mots_ph.append(mot_vers_phonemes(morceau))
            if mots_ph:
                groupes.append({"phonemes_mots": mots_ph, "pause_apres": 0.20 if groupe is not phrase.split(",")[-1] else 0.0})
        if groupes:
            phrases.append({"groupes": groupes, "interrogative": interrogative})
    return phrases

def _resonateur(bloc, f, bw, amp, etat):
    """Résonateur 2 pôles (style Klatt) : rend (signal_filtré, nouvel_état)."""
    from scipy.signal import lfilter
    if f <= 0 or amp <= 0:
        return np.zeros_like(bloc), np.zeros(2)
    r = math.exp(-math.pi * bw / SR)
    theta = 2 * math.pi * min(f, SR / 2 - 100) / SR
    a = np.array([1.0, -(2 * r * math.cos(theta)), r * r])
    b = np.array([1.0 - r, 0.0, -(1.0 - r)]) * amp
    y, z = lfilter(b, a, bloc, zi=etat)
    return y, z

def synthese(phrases, f0_base=178.0):
    """Source-filter : glotte (train d'impulsions + jitter + vibrato) × 3 formants."""
    tout = []
    cibles = np.array([500.0, 1500.0, 2500.0])
    rng = np.random.default_rng(42)
    position_syllabe = 0
    for ip, phrase in enumerate(phrases):
        n_groupes = len(phrase["groupes"])
        for ig, groupe in enumerate(phrase["groupes"]):
            n_mots = len(groupe["phonemes_mots"])
            for imot, phonemes in enumerate(groupe["phonemes_mots"]):
                dernier_mot = imot == n_mots - 1 and ig == n_groupes - 1
                for iph, ph in enumerate(phonemes):
                    f1, f2, f3, amp, genre = PHONEMES.get(ph, PHONEMES["ə"])
                    if genre == "pause":
                        tout.append({"duree": 0.32 if ph == "." else 0.20, "type": "pause", "f0_mult": 1.0, "cibles": cibles, "amp": 0.0})
                        continue
                    duree = 0.115 if genre == "voy" else (0.065 if genre in ("nas", "bruit_b", "bruit_h", "bruit_m") else 0.075)
                    if dernier_mot and iph == len(phonemes) - 1 and genre == "voy":
                        duree *= 1.25
                    declin = 1.0 - 0.18 * (ig + imot / max(1, n_mots)) / max(1, n_groupes)
                    f0_mult = declin
                    if phrase["interrogative"] and dernier_mot and iph >= len(phonemes) - 2:
                        f0_mult *= 1.35
                    tout.append({"duree": duree, "type": genre, "f0_mult": f0_mult,
                                 "cibles": np.array([f1, f2, f3], dtype=np.float64), "amp": amp, "ph": ph})
    tout.append({"duree": 0.30, "type": "pause", "f0_mult": 1.0, "cibles": cibles, "amp": 0.0})
    # synthèse bloc par bloc (formants interpolés entre phonèmes)
    sortie = []
    etats = [np.zeros(2), np.zeros(2), np.zeros(2)]
    courantes = cibles.copy()
    phase = 0.0
    for k, ev in enumerate(tout):
        n = int(ev["duree"] * SR)
        if n <= 0: continue
        cible = ev["cibles"]
        # glissement des formants sur la première moitié
        frac = np.linspace(0, 1, n)[:, None]
        cibles_bloq = courantes[None, :] * (1 - frac) + cible[None, :] * frac
        tps = (np.arange(n) + 1) / SR
        if ev["type"] == "pause":
            sortie.append(np.zeros(n)); courantes = cible.copy(); continue
        if ev["type"] == "stop":
            silence = np.zeros(int(n * 0.55))
            burst_src = rng.normal(0, 1.0, n - len(silence))
            b1 = burst_src * np.exp(-np.arange(n - len(silence)) / (SR * 0.01))
            src = np.concatenate([silence, b1])
            y1, etats[0] = _resonateur(src, cibles_bloq[-1, 0] if len(cibles_bloq) else cible[0], 400, ev["amp"], etats[0])
            y2, etats[1] = _resonateur(src, cibles_bloq[-1, 1] if len(cibles_bloq) else cible[1], 500, ev["amp"] * 0.8, etats[1])
            bloc = y1 + y2
            sortie.append(bloc); courantes = cible.copy(); continue
        # source : voiced (impulsions de glotte) et/ou bruit
        f0 = f0_base * ev.get("f0_mult", 1.0) * (1 + 0.015 * np.sin(2 * np.pi * 4.6 * tps) + rng.normal(0, 0.012, n))
        if ev["type"] == "voy" or ev["type"] == "nas":
            phase_f = phase + np.cumsum(f0) / SR
            impulsions = np.floor(phase_f)
            src = np.concatenate([[0.0], np.diff(impulsions) > 0]).astype(np.float64)
            phase = phase_f[-1] % 1.0
            src = src + rng.normal(0, 0.02, n)  # souffle léger
        else:
            bandes = {"bruit_h": 7000.0, "bruit_m": 3200.0, "bruit_b": 1600.0}
            brut = rng.normal(0, 1.0, n)
            src, _ = _resonateur(brut, bandes.get(ev["type"], 3000.0), 1200.0, 1.0, np.zeros(2))
            if ev["ph"] in ("v", "z", "ʒ"):
                src = 0.6 * src + 0.4 * (np.sign(np.sin(2 * np.pi * f0_base * tps)))
        # filtrage parallèle : 3 formants
        y1, etats[0] = _resonateur(src, cibles_bloq[:, 0].mean(), 90, 1.0 * ev["amp"], etats[0])
        y2, etats[1] = _resonateur(src, cibles_bloq[:, 1].mean(), 110, 0.55 * ev["amp"], etats[1])
        y3, etats[2] = _resonateur(src, cibles_bloq[:, 2].mean(), 170, 0.28 * ev["amp"], etats[2])
        bloc = y1 + y2 + y3
        # enveloppe : attaque/relâche anti-clic
        env = np.ones(n)
        na = min(64, n // 4)
        env[:na] = np.linspace(0, 1, na); env[-na:] = np.linspace(1, 0, na)
        sortie.append(bloc * env)
        courantes = cible.copy()
    signal = np.concatenate(sortie) if sortie else np.zeros(1)
    pic = np.max(np.abs(signal)) or 1.0
    signal = signal / pic * 0.72
    return signal

def methriques_voix(chemin, n_phonemes):
    with wave.open(chemin, "rb") as w:
        sr = w.getframerate(); n_frames = w.getnframes()
        data = np.frombuffer(w.readframes(n_frames), dtype=np.int16).astype(np.float64) / 32768.0
    duree = n_frames / sr
    # prosodie d'intensité : variation RELATIVE du RMS par fenêtres de 100 ms
    # (syllabes fortes/faibles + pauses) — plus honnête que la std brute
    n_w = int(0.1 * sr)
    rms_fenetres = []
    for i in range(0, max(1, len(data) - n_w), n_w):
        morceau = data[i:i + n_w]
        rms_fenetres.append(math.sqrt(float(np.mean(morceau ** 2))) + 1e-6)
    moyenne_rms = float(np.mean(rms_fenetres)) or 1.0
    prosodie = float(np.std(rms_fenetres)) / moyenne_rms if len(rms_fenetres) > 4 else 0.0
    # F0 par autocorrélation sur une fenêtre voisée centrale
    milieu = data[len(data) // 4: len(data) // 4 + 2048]
    if np.abs(milieu).max() > 0.01:
        corr = np.correlate(milieu, milieu, "full")[2047:]
        periode = int(np.argmax(corr[80:400])) + 80
        f0 = sr / periode
    else:
        f0 = 0.0
    return {"duree_s": round(duree, 2), "f0_moyenne_hz": round(float(f0), 1), "prosodie_std": round(prosodie, 3), "phonemes": n_phonemes}

# ── 4. FILM NATIF (rendu image par image + encodage local) ──────────────────
def film(plan, frames_dir, n_frames=150, W=1920, H=1080):
    os.makedirs(frames_dir, exist_ok=True)
    fab = fabrique_phare(W, H, plan) if plan["scene"] == "phare-mer" else None
    for k in range(n_frames):
        t = k / max(1, n_frames - 1)
        img = fab(t, k) if fab is not None else SCENES[plan["scene"]](W, H, plan, t)
        # dolly avant : zoom 1.0 → 1.10 avec recentrage (parallaxe simple)
        zoom = 1.0 + 0.10 * t
        px = int(W * 0.5 + math.sin(t * 0.8) * W * 0.012)
        py = int(H * 0.5)
        mw, mh = int(W / zoom), int(H / zoom)
        x0 = min(max(0, px - mw // 2), W - mw); y0 = min(max(0, py - mh // 2), H - mh)
        cadre = img[y0:y0 + mh, x0:x0 + mw]
        Image.fromarray((cadre * 255).astype(np.uint8)).resize((W, H), Image.LANCZOS).save(f"{frames_dir}/f{k:04d}.png")
    return n_frames

def methriques_film(frames_dir, n_echant=10):
    noms = sorted(n for n in os.listdir(frames_dir) if n.endswith(".png"))
    diffs, lisserete = [], []
    prec, avprec = None, None
    pas = max(1, len(noms) // n_echant)
    for nom in noms[::pas]:
        im = np.asarray(Image.open(os.path.join(frames_dir, nom)).convert("L"), dtype=np.float64) / 255.0
        if prec is not None:
            diffs.append(float(np.abs(im - prec).mean()))
            if avprec is not None:
                lisserete.append(float(np.abs((im - prec) - (prec - avprec)).mean()))
        avprec, prec = prec, im
    return {"mouvement_moyen": round(float(np.mean(diffs)), 4) if diffs else 0.0, "lissite": round(float(np.mean(lisserete)), 4) if lisserete else 0.0, "frames": len(noms)}

def probe_reseau():
    try:
        _socket.socket()
        return {"garde_reseau": "PERMEABLE — anomalie grave"}
    except ReseauInterdit:
        return {"garde_reseau": "VERROUILLÉ — tout appel réseau lève ReseauInterdit"}
    except Exception as e:
        return {"garde_reseau": f"bloqué ({type(e).__name__})"}

# ── CLI ──────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("commande", choices=["image", "voix", "film", "probe-reseau", "metrics-film"])
    ap.add_argument("--plan", required=False)
    ap.add_argument("--texte", required=False)
    ap.add_argument("--out", required=False)
    ap.add_argument("--frames", type=int, default=150)
    args = ap.parse_args()
    if args.commande == "probe-reseau":
        print(json.dumps(probe_reseau())); return
    if args.commande == "metrics-film":
        json.dump(methriques_film(args.out), open(args.out + "/metrics.json", "w")); return
    plan = json.load(open(args.plan)) if args.plan else {"scene": "phare-mer", "graine": 1, "heure": "doree"}
    if args.commande == "image":
        W, H = plan.get("largeur", 1344), plan.get("hauteur", 768)
        img = SCENES[plan["scene"]](W, H, plan, 0.0)
        _vers_png(img, args.out)
        json.dump(methriques_image(args.out), open(args.out + ".metrics.json", "w"))
    elif args.commande == "voix":
        phrases = texte_vers_phonemes(args.texte or "")
        n_ph = sum(len(m) for g in phrases for m in g["groupes"][0]["phonemes_mots"]) if phrases else 0
        signal = synthese(phrases)
        with wave.open(args.out, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes((signal * 32767).astype(np.int16).tobytes())
        json.dump(methriques_voix(args.out, n_ph), open(args.out + ".metrics.json", "w"))
    elif args.commande == "film":
        n = film(plan, args.out, n_frames=args.frames)
        json.dump({"frames": n, "largeur": plan.get("largeur", 1920), "hauteur": plan.get("hauteur", 1080)}, open(args.out + "/plan-frames.json", "w"))

if __name__ == "__main__":
    main()
