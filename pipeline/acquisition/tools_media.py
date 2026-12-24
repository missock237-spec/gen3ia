"""Outils média déterministes de gen3 — GIF, images, audio — 100 % locaux,
sans AUCUN modèle ni API IA (Pillow + wave + math uniquement).

Honnêteté assumée (c'est mesurable par les sondes c4) :
  - les images produites sont des ILLUSTRATIONS génératives (dégradés,
    formes, affiches, graphiques) — PAS photoréalistes ;
  - l'audio est une synthèse par RÈGLES (formants deterministes) — voix
    mécanique, PAS une voix naturelle neuronale ;
  - les GIF sont de vraies animations (cadres multiples) — capacité réelle.
Tout est reproductible : la graine de style est le sha1 du texte demandé."""
import hashlib
import math
import os
import re
import wave

from PIL import Image, ImageDraw

from pipeline.acquisition import verify

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
MEDIAS = os.path.join(REPO, "data", "medias")


def _style(graine):
    h = hashlib.sha1(graine.encode()).hexdigest()
    c1 = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    c2 = tuple(int(h[i:i + 2], 16) for i in (6, 8, 10))
    return c1, c2


def _degrade(w, h, c1, c2, phase=0.0):
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        for x in range(0, w, 4):
            t = ((x / w + y / h) / 2 + phase) % 1.0
            col = tuple(int(c1[k] + (c2[k] - c1[k]) * t) for k in range(3))
            for dx in range(4):
                if x + dx < w:
                    px[x + dx, y] = col
    return img


def _txt(draw, xy, texte, taille="petit"):
    if taille == "titre":
        for s in range(3):
            draw.text((xy[0] + s, xy[1] + s), texte, fill=(255, 255, 255))
    else:
        draw.text(xy, texte, fill=(255, 255, 255))


def generer_image(texte, chemin=None, w=480, h=270):
    """Illustration déterministe (dégradé + formes + légende). PNG."""
    c1, c2 = _style(texte)
    img = _degrade(w, h, c1, c2)
    d = ImageDraw.Draw(img)
    for i in range(6):
        r = 20 + (i * 37) % 90
        x = (w // 2) + int(math.cos(i * 1.1) * (w // 3))
        y = (h // 2) + int(math.sin(i * 0.9) * (h // 3))
        alpha_col = tuple(min(255, c + 40) for c in c2)
        d.ellipse([x - r, y - r, x + r, y + r], outline=alpha_col, width=3)
    legende = " ".join(str(texte).split())[:58]
    _txt(d, (14, h - 26), legende, "titre")
    os.makedirs(os.path.dirname(chemin or MEDIAS) or MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS, "illustration.png")
    img.save(chemin, "PNG")
    return {"chemin": chemin, "type": "illustration",
            "avoue": "illustration générative déterministe, PAS "
                     "photoréaliste", "dimensions": [w, h]}


def generer_gif(texte, valeurs=None, chemin=None, w=480, h=270, cadres=10):
    """Vraie animation GIF déterministe : ondes (défaut) ou graphe animé."""
    c1, c2 = _style(texte)
    os.makedirs(MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS, "animation.gif")
    frames = []
    if valeurs:
        n = len(valeurs)
        vmax = max(valeurs) or 1
        for f in range(cadres):
            img = Image.new("RGB", (w, h), (18, 18, 30))
            d = ImageDraw.Draw(img)
            prog = (f + 1) / cadres
            for i, v in enumerate(valeurs):
                bw = (w - 40) // n - 8
                bh = int((h - 70) * (v / vmax) * prog)
                x = 20 + i * (bw + 8)
                col = tuple(int(c1[k] + (c2[k] - c1[k]) * i / max(n - 1, 1))
                            for k in range(3))
                d.rectangle([x, h - 30 - bh, x + bw, h - 30], fill=col)
                d.text((x, h - 24), str(v)[:6], fill=(230, 230, 230))
            _txt(d, (14, 8), " ".join(str(texte).split())[:52], "titre")
            frames.append(img)
    else:
        for f in range(cadres):
            img = _degrade(w, h, c1, c2, phase=f / cadres)
            d = ImageDraw.Draw(img)
            pts = [(x, h / 2 + math.sin(x / 34 + f * 2 * math.pi / cadres) * 34)
                   for x in range(0, w, 6)]
            d.line(pts, fill=(255, 255, 255), width=4)
            legende = " ".join(str(texte).split())[:58]
            _txt(d, (14, h - 26), legende, "titre")
            frames.append(img)
    frames[0].save(chemin, save_all=True, append_images=frames[1:],
                   duration=150, loop=0)
    return {"chemin": chemin, "type": "graphe_anime" if valeurs else "ondes",
            "cadres": len(frames), "duree_ms_par_cadre": 150,
            "avoue": "animation déterministe réelle"}


# ---- audio : synthèse par formants (règles, déterministe) -------------------
_Voy = {"a": (730, 1090), "e": (530, 1840), "i": (270, 2290),
        "o": (570, 840), "u": (300, 870), "y": (300, 1700)}
_Cons = {"s": 5200, "f": 4400, "ch": 2600, "t": 3200, "k": 2200, "p": 800,
         "m": 280, "n": 300, "l": 360, "r": 480}


def _phonemes(texte):
    """Segmentation grossière en phonèmes symboliques (règles FR)."""
    t = texte.lower()
    out = []
    i = 0
    while i < len(t):
        ch = t[i]
        if ch in "aeiouyàâéèêîôûù":
            out.append(("v", ch if ch in _Voy else
                        "aâéèêîôûù"[ "aeiouyàâéèêîôûù".index(ch)]
                        if ch in "aeiouyàâéèêîôûù" else "a"))
            i += 1
            continue
        if ch.isalpha():
            if ch == "c" and i + 1 < len(t) and t[i + 1] == "h":
                out.append(("c", "ch"))
                i += 2
                continue
            out.append(("c", ch if ch in _Cons else "t"))
            i += 1
            continue
        out.append(("sil", ""))
        i += 1
    return out[:120]


def synthetiser_audio(texte, chemin=None, hz=8000):
    """WAV par règles : formants pour voyelles, bruits filtrés pour
    consonnes. Voix MÉCANIQUE assumée (pas de modèle neuronal)."""
    os.makedirs(os.path.dirname(chemin or MEDIAS) or MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS, "voix.wav")
    import array
    echant = array.array("h")
    t_glob = 0
    for type_ph, ph in _phonemes(texte):
        duree = 0.11 if type_ph == "v" else (0.05 if type_ph == "c" else 0.04)
        n = int(hz * duree)
        if type_ph == "v":
            f1, f2 = _Voy.get(ph, _Voy["a"])
            f0 = 110 + (hash(ph) % 30)
            for k in range(n):
                t = k / hz
                env = math.sin(math.pi * k / n) ** 0.7
                v = (math.sin(2 * math.pi * f0 * t) * 0.5
                     + math.sin(2 * math.pi * f1 * t) * 0.3
                     + math.sin(2 * math.pi * f2 * t) * 0.2)
                echant.append(int(v * env * 11000))
        elif type_ph == "c":
            fc = _Cons.get(ph, 3000)
            for k in range(n):
                t = k / hz
                bruit = ((k * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 - 0.5
                v = bruit * 0.25 + math.sin(2 * math.pi * fc * t) * 0.2
                env = math.sin(math.pi * k / n)
                echant.append(int(v * env * 9000))
        else:
            echant.extend([0] * n)
        t_glob += duree
    with wave.open(chemin, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(hz)
        w.writeframes(echant.tobytes())
    return {"chemin": chemin, "duree_s": round(t_glob, 2), "hz": hz,
            "phonemes": len(_phonemes(texte)),
            "avoue": "synthèse par règles (formants), voix mécanique, PAS "
                     "naturelle"}


# ---- intégration registre de compétences ------------------------------------
_RE_QUOTE = re.compile(r"[«\"'](.+?)[»\"']")
_RE_NB = re.compile(r"\d+(?:[.,]\d+)?")


def _r_gif(query):
    if not re.search(r"\bgif\b|animation", query.lower()):
        return None
    return {"texte": (_RE_QUOTE.search(query).group(1)
                      if _RE_QUOTE.search(query) else query[:60]),
            "valeurs": [float(x.replace(",", "."))
                        for x in _RE_NB.findall(query)]
            if ("graphe" in query.lower() or "valeurs" in query.lower())
            and _RE_NB.search(query) else None}


def _r_image(query):
    if not re.search(r"image|illustration|dessine", query.lower()):
        return None
    return {"texte": (_RE_QUOTE.search(query).group(1)
                      if _RE_QUOTE.search(query) else query[:60])}


def _r_audio(query):
    if not re.search(r"audio|voix|vocale|\bson\b", query.lower()):
        return None
    return {"texte": (_RE_QUOTE.search(query).group(1)
                      if _RE_QUOTE.search(query) else query[:120])}


def _run_gif(p):
    """run() du GIF avec boucle d'auto-vérification : production →
    vérification indépendante (cadres + durées) → si échec, UNE
    régénération avec paramètres sûrs → si échec final, résultat honnête
    « vérification échouée, production jetée » et fichier supprimé."""
    chemin = os.path.join(MEDIAS, "animation.gif")
    info = {"statut": "ÉCHEC", "motif": "aucune production tentée",
            "contrôle": "aucun"}
    res = None
    for tentative in range(2):
        try:
            if tentative == 0:
                res = generer_gif(p["texte"], p["valeurs"], chemin=chemin)
            else:
                # régénération : paramètres sûrs (taille par défaut, 6 cadres)
                res = generer_gif(p["texte"], p["valeurs"], chemin=chemin,
                                  w=480, h=270, cadres=6)
        except Exception as e:
            info = {"statut": "ÉCHEC",
                    "motif": f"exception de production : {type(e).__name__}",
                    "contrôle": "aucun"}
            continue
        ok, info = verify.verifier_production(chemin, "gif")
        if ok:
            break
    if not ok or res is None:
        if os.path.exists(chemin):
            os.remove(chemin)
        return {"resultat": "vérification échouée, production jetée — "
                            "aucun fichier livré",
                "type": "graphe_anime", "chemin": "",
                "avoue": "production GIF rejetée par la vérification "
                         "indépendante (animation réelle exigée)",
                "verification": {"statut": "ÉCHEC",
                                 "contrôle": info.get("contrôle", ""),
                                 "motif": info.get("motif", "")}}
    res["verification"] = {"statut": "PASS", "contrôle": info["contrôle"],
                           "cadres": info.get("cadres"),
                           "duree_ms_par_cadre": info.get("duree_ms_par_cadre")}
    return _formater(res)


def _run_image(p):
    """Voie neuronale (gen3-diff) si le checkpoint existe, sinon
    illustration déterministe avec aveu."""
    try:
        from pipeline.media.neuro import generer_image_neurale
        r = generer_image_neurale(p["texte"])
        if r:
            return {"resultat": f"{r['type']} → {r['chemin']}", **r}
    except Exception:
        pass
    return _formater(generer_image(p["texte"]))


def _run_audio(p):
    """Voie neuronale (gen3-tts) si le checkpoint existe, sinon
    synthèse par règles avec aveu."""
    try:
        from pipeline.media.neuro import synthetiser_voix_neurale
        r = synthetiser_voix_neurale(p["texte"])
        if r:
            return {"resultat": f"{r['type']} → {r['chemin']}", **r}
    except Exception:
        pass
    return _formater(synthetiser_audio(p["texte"]))


SKILLS_MEDIA = [
    {"id": "gif", "matcher": _r_gif, "run": _run_gif},
    {"id": "image", "matcher": _r_image, "run": _run_image},
    {"id": "audio", "matcher": _r_audio, "run": _run_audio},
]


def _formater(res):
    """Contrat du registre : un champ 'resultat' lisible + les détails
    (chemin, cadres, aveu d'honnêteté) préservés."""
    return {"resultat": f"{res.get('type', 'média')} → {res.get('chemin', '')}",
            **res}
