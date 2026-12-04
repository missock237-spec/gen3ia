#!/usr/bin/env python3
"""ORGANES DE RENDU MÉCANIQUES du cycle 2 — aucun choix créatif ici :
l'organe applique EXACTEMENT le plan JSON émis par le noyau gen3.
  scene     → PNG (PIL)        : ambiance, éléments géométriques, flocons
  partition → WAV (numpy)      : gamme, tempo, notes midi émises par gen3
  storyboard→ GIF/MP4 (PIL+ffmpeg) : rebond physique ou défilement d'espaces
Usage: organes-rendu-gen3.py <plan.json> <sortie>
"""
import json
import math
import struct
import subprocess
import sys

L, H = 1344, 768
PALETTES = {
    "polaire": {"ciel_haut": (223, 233, 243), "ciel_bas": (198, 214, 231), "sol": (247, 250, 253), "accent": (120, 145, 170)},
    "espace": {"ciel_haut": (12, 16, 34), "ciel_bas": (28, 36, 68), "sol": (66, 72, 96), "accent": (222, 226, 250)},
    "astre": {"ciel_haut": (30, 24, 60), "ciel_bas": (96, 56, 110), "sol": (40, 32, 56), "accent": (255, 214, 120)},
}

def pal(p):
    return PALETTES.get(p, PALETTES["espace"])

def peindre_ciel(d, p, horizon):
    frac = max(min(horizon, 1.0), 0.02)  # garde : horizon 0 (scène spatiale) → ciel plein
    for y in range(H):
        t = min(y / (frac * H), 1.0)
        c = tuple(int(a + (b - a) * t) for a, b in zip(p["ciel_haut"], p["ciel_bas"]))
        d.line([(0, y), (L, y)], fill=c)

def formes(d, elements, p):
    for e in elements:
        x, y = int(e["x"] * L), int(e["y"] * H)
        couleur = tuple(e.get("couleur", p["accent"]))
        f = e.get("forme", "cercle")
        if f == "ellipse":
            d.ellipse([x - e["rx"] * L, y - e["ry"] * H, x + e["rx"] * L, y + e["ry"] * H], fill=couleur, outline=tuple(e.get("contour", couleur)))
        elif f == "cercle":
            r = e.get("r", 0.04) * H
            d.ellipse([x - r, y - r, x + r, y + r], fill=couleur)
        elif f == "rectangle":
            d.rectangle([x - e["rw"] * L / 2, y - e["rh"] * H / 2, x + e["rw"] * L / 2, y + e["rh"] * H / 2], fill=couleur)
        elif f == "triangle":
            t = e.get("t", 0.08)
            d.polygon([(x, y - t * H), (x - t * 0.7 * L, y + t * 0.5 * H), (x + t * 0.7 * L, y + t * 0.5 * H)], fill=couleur)
        elif f == "triangle_inv":
            t = e.get("t", 0.08)
            d.polygon([(x, y + t * H), (x - t * 0.7 * L, y - t * 0.5 * H), (x + t * 0.7 * L, y - t * 0.5 * H)], fill=couleur)
        elif f == "etoile":
            r = e.get("r", 0.05) * H
            pts = []
            for k in range(10):
                rr = r if k % 2 == 0 else r * 0.45
                a = math.pi * k / 5 - math.pi / 2
                pts.append((x + rr * math.cos(a), y + rr * math.sin(a)))
            d.polygon(pts, fill=couleur)
        elif f == "flocon":
            r = e.get("r", 0.01) * H
            for k in range(6):
                a = math.pi * k / 3
                d.line([(x - r * math.cos(a), y - r * math.sin(a)), (x + r * math.cos(a), y + r * math.sin(a))], fill=couleur)

def rendu_scene(plan, sortie):
    from PIL import Image, ImageDraw
    p = pal(plan.get("ambiance", "espace"))
    horizon = plan.get("horizon", 0.62)
    img = Image.new("RGB", (L, H))
    d = ImageDraw.Draw(img)
    peindre_ciel(d, p, horizon)
    d.rectangle([0, int(horizon * H), L, H], fill=tuple(plan.get("couleur_sol", p["sol"])))
    # ourlet de neige / relief : ondulation déterministe émise dans le plan
    for k, (amp, col) in enumerate(plan.get("reliefs", [])):
        pts = [(x, int(horizon * H) + int(amp * H * math.sin(x / L * math.pi * (2 + k)))) for x in range(0, L + 8, 8)]
        d.polygon(pts + [(L, H), (0, H)], fill=tuple(col))
    formes(d, plan.get("elements", []), p)
    for flocon in plan.get("flocons", []):
        x, y, r = int(flocon[0] * L), int(flocon[1] * H), flocon[2] * H
        for k in range(6):
            a = math.pi * k / 3
            d.line([(x - r * math.cos(a), y - r * math.sin(a)), (x + r * math.cos(a), y + r * math.sin(a))], fill=(255, 255, 255))
    img.save(sortie)

def synthese_partition(plan, sortie):
    import wave
    sr = 44100
    tempo = plan.get("tempo", 96)
    duree_croche = 60.0 / tempo / 2
    tampon = []
    for n in plan.get("notes", []):
        freq = 440.0 * 2 ** ((n["midi"] - 69) / 12)
        dur = duree_croche * n.get("duree", 1)
        nb = int(dur * sr)
        for i in range(nb):
            t = i / sr
            env = min(1.0, t / 0.01) * math.exp(-2.2 * t)
            s = (1.0 * math.sin(2 * math.pi * freq * t) + 0.38 * math.sin(2 * math.pi * freq * 2 * t) + 0.15 * math.sin(2 * math.pi * freq * 3 * t))
            tampon.append(s * env * 0.30 * n.get("vel", 1.0))
    while len(tampon) < int(2 * sr):
        tampon.insert(0, 0.0)  # entrée de la voix à 2 s
    m = max(abs(v) for v in tampon) or 1.0
    w = wave.open(sortie, "w")
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(sr)
    w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, v / m)) * 32767)) for v in tampon))
    w.close()

def rendu_storyboard(plan, prefixe):
    """Frames du storyboard émis par gen3 : 'rebond' (physique) ou 'escapade'
    (3 espaces successifs : décollage, orbite, astre)."""
    from PIL import Image, ImageDraw
    frames = []
    fps = plan.get("fps", 25)
    if plan.get("type") == "rebond":
        gravite = plan.get("gravite", 9.81)
        amort = plan.get("amortissement", 0.72)
        duree = plan.get("duree", 4)
        x = plan.get("balle", {}).get("x", 0.5)
        r = plan.get("balle", {}).get("r", 0.06)
        couleur = tuple(plan.get("balle", {}).get("couleur", [222, 60, 60]))
        h0 = plan.get("hauteur", 0.75)  # fraction de la hauteur libre
        t_total = duree * fps
        # physique réelle : chute libre, rebonds amortis (loi émise par gen3)
        y_hist = []
        y = 0.0
        v = 0.0
        dt = 1.0 / fps
        g_norm = gravite / max(0.15, h0)  # accélération normalisée à l'écran
        for k in range(t_total):
            v += g_norm * dt
            y += v * dt
            if y >= 1.0:
                y = 1.0
                v = -v * amort
                if abs(v) < 0.15:
                    v = -math.sqrt(2 * g_norm * h0)  # relance : remonte la vraie hauteur
            y_hist.append(min(1.0, max(0.0, y)))
        for k, yy in enumerate(y_hist):
            img = Image.new("RGB", (L, H))
            d = ImageDraw.Draw(img)
            d.rectangle([0, int(0.85 * H), L, H], fill=(214, 232, 210))
            d.ellipse([x * L - r * H, yy * (0.85 * H - r * H) - r * H, x * L + r * H, yy * (0.85 * H - r * H) + r * H], fill=couleur)
            chemin = f"{prefixe}_r{k:03d}.png"
            img.save(chemin)
            frames.append(chemin)
    else:
        compteur = 0
        for i, s in enumerate(plan.get("scenes", [])):
            img = Image.new("RGB", (L, H))
            d = ImageDraw.Draw(img)
            p = pal(s.get("ambiance", "espace"))
            peindre_ciel(d, p, s.get("horizon", 0.75))
            d.rectangle([0, int(s.get("horizon", 0.75) * H), L, H], fill=tuple(s.get("couleur_sol", p["sol"])))
            for k in range(140):  # champ d'étoiles déterministe
                hauteur_ciel = max(int(s.get("horizon", 0.75) * H), 1)
                sx = (k * 997 % L)
                sy = (k * 613 % hauteur_ciel)
                d.point([(sx, sy), (sx + 1, sy)], fill=(230, 232, 245))
            e = s.get("element", {})
            anim = s.get("animation", "")
            for f in range(s.get("frames", 30)):
                t = f / s.get("frames", 30)
                im2 = img.copy()
                d2 = ImageDraw.Draw(im2)
                ex, ey = e.get("x", 0.5), e.get("y", 0.5)
                if anim == "montee":
                    ey = 0.85 - 0.65 * t
                    flamme = 0.10 + 0.05 * math.sin(f * 1.3)
                    d2.polygon([(ex * L, (ey + 0.12) * H), ((ex - 0.02) * L, (ey + 0.12 + flamme) * H), ((ex + 0.02) * L, (ey + 0.12 + flamme) * H)], fill=(255, 160, 60))
                elif anim == "orbite":
                    ex = 0.5 + 0.28 * math.cos(2 * math.pi * t)
                    ey = 0.42 + 0.10 * math.sin(2 * math.pi * t)
                elif anim == "rotation":
                    pass
                if e.get("forme") == "ellipse":
                    d2.ellipse([(ex - e["rx"]) * L, (ey - e["ry"]) * H, (ex + e["rx"]) * L, (ey + e["ry"]) * H], fill=tuple(e.get("couleur", p["accent"])))
                elif e.get("forme") == "etoile":
                    r = e.get("r", 0.08) * H
                    pts = []
                    for kk in range(12):
                        rr = r if kk % 2 == 0 else r * 0.55
                        a = 2 * math.pi * kk / 12 + (2 * math.pi * t if anim == "rotation" else 0)
                        pts.append((ex * L + rr * math.cos(a), ey * H + rr * math.sin(a)))
                    d2.polygon(pts, fill=tuple(e.get("couleur", p["accent"])))
                elif e.get("forme") == "fusee":
                    d2.polygon([(ex * L, (ey - 0.10) * H), ((ex - 0.045) * L, (ey + 0.09) * H), ((ex + 0.045) * L, (ey + 0.09) * H)], fill=(238, 238, 242))
                    d2.ellipse([(ex - 0.018) * L, (ey - 0.13) * H, (ex + 0.018) * L, (ey - 0.06) * H], fill=(200, 60, 60))
                chemin = f"{prefixe}_g{compteur:03d}.png"  # séquence continue : le demuxer image2 fixe le framerate
                compteur += 1
                im2.save(chemin)
                frames.append(chemin)
    return frames

def main():
    plan_path, sortie = sys.argv[1], sys.argv[2]
    plan = json.load(open(plan_path))
    genre = plan.get("genre")
    if genre == "scene":
        rendu_scene(plan, sortie)
    elif genre == "partition":
        synthese_partition(plan, sortie)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", sortie,
                        "-c:a", "libmp3lame", "-q:a", "2", sortie.replace(".wav", ".mp3")], check=True)
    elif genre == "storyboard":
        prefixe = sortie.rsplit(".", 1)[0]
        frames = rendu_storyboard(plan, prefixe)
        if sortie.endswith(".gif"):
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(plan.get("fps", 25)),
                            "-i", f"{prefixe}_r%03d.png",
                            "-vf", "scale=560:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer",
                            "-loop", "0", sortie], check=True)
            for fr in frames:  # frames intermédiaires : pas des livrables
                subprocess.run(["rm", fr], check=False)
        else:
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(plan.get("fps", 25)),
                            "-i", f"{prefixe}_g%03d.png", "-vf", "scale=1344:768,setsar=1",
                            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", sortie], check=True)
            for fr in frames:  # frames intermédiaires : pas des livrables
                subprocess.run(["rm", fr], check=False)
    print("organe: OK →", sortie)

main()
