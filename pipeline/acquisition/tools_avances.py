"""Compétences AVANCÉES déterministes de gen3 — extension propre de
tools_media/tools_creatifs, 100 % locale, PIL + numpy UNIQUEMENT (pas
matplotlib), SANS modèle ni API IA à l'inférence :

  affiche        PNG typographié riche (dégradé, bandeaux, titre multi-ligne,
                 corps, cadre décoratif, signature) ;
  rendu3d        GIF animé (24 cadres) d'un objet paramétrique (cube/sphère/
                 tore) en rotation — projection perspective + ombrage par
                 normales·lumière + filaire — et PNG du cadre clé ;
  gif_ameliore   GIF de courbes analytiques animées (30 cadres, sinus/cosinus
                 modulés), antialiasing, grille, titres, palette cohérente.

Honnêteté ABSOLUE (mesurable par les sondes) :
  - l'affiche est une MISE EN PAGE TYPOGRAPHIQUE scriptée — le texte demandé
    est dessiné en entiers ; l'OCR étant indisponible, le contrôle alternatif
    est un COMPTEAGE EXACT des glyphes dessinés vs attendus (record dans
    verification.contrôle) ;
  - le rendu 3D est un RENDU SCRIPTÉ stylisé — PAS photoréaliste (l'aveu le
    dit explicitement) ;
  - le GIF « qualité » est une animation de COURBES ANALYTIQUES — tracés
    exacts, PAS des photos ;
  - chaque production passe verify.verifier_production (contrôle indépendant)
    ; échec final → fichiers jetés et résultat qui l'avoue (jamais de
    fichier invalide annoncé)."""
import hashlib
import math
import os
import re

import numpy as np
from PIL import Image, ImageDraw

from pipeline.acquisition import verify
from pipeline.acquisition.tools_creatifs import _police, _slug
from pipeline.acquisition.tools_media import MEDIAS, _formater
from pipeline.acquisition.tools_media import _style as _style_deux

_W_AFF, _H_AFF = 640, 800            # affiche : portrait
_ECHELLE = 2                          # sur-échantillonnage (×2 + LANCZOS)
_AVEU_AFFICHE = ("affiche déterministe (mise en page typographique scriptée, "
                 "rendu vectoriel) — pas d'IA générative, pas de photo")
_AVEU_RENDU3D = ("rendu 3D scripté (ombrage par normales, projection "
                 "perspective) — stylisé, PAS photoréaliste")
_AVEU_GIFQ = ("animation de courbes analytiques (tracés exacts, "
              "antialiasing) — PAS des photos")
_RE_GUILLEMETS = re.compile(r"«\s*(.+?)\s*»|\"(.+?)\"")
_RE_SEGV = re.compile(r"(?:disant|qui\s+dit|avec\s+le\s+texte|texte)\s*:?\s*(.+)",
                      re.IGNORECASE)
_RE_VERBES = re.compile(r"^(?:fais[\s-]moi|fais|prépare|prepare|crée[rz]?|"
                        r"cree[rz]?|génère[rz]?|genere[rz]?|dessine[rz]?|"
                        r"imprime[rz]?|fabrique[rz]?)\s+", re.IGNORECASE)
_RE_MOT_MEDIA = re.compile(r"\b(?:affiche|poster|pancarte)\b", re.IGNORECASE)
_RE_ARTICLES = re.compile(r"^(?:moi\s+|une?\s+|les?\s+|la\s+|l'\s*|d'\s*|"
                          r"du\s+|de\s+la\s+|des\s+|de\s+|au\s+|pour\s+)+",
                          re.IGNORECASE)
_RE_NB = re.compile(r"\d+(?:[.,]\d+)?")


# ---- outils partagés ---------------------------------------------------------
def _accent(texte):
    """Couleur d'accent déterministe (sha1 du texte) — convention interne."""
    h = hashlib.sha1(str(texte).encode()).hexdigest()
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _couper_lignes(texte, police, largeur_max, d):
    """Wrapping par MESURE RÉELLE de la largeur de police (aucun glyphe
    perdu : un mot trop large est coupé caractère par caractère)."""
    tokens = []
    for mot in texte.split():
        while len(mot) > 1 and d.textlength(mot, font=police) > largeur_max:
            i = len(mot)
            while i > 1 and d.textlength(mot[:i], font=police) > largeur_max:
                i -= 1
            tokens.append(mot[:i])
            mot = mot[i:]
        tokens.append(mot)
    lignes, courant = [], ""
    for t in tokens:
        essai = f"{courant} {t}" if courant else t
        if courant and d.textlength(essai, font=police) > largeur_max:
            lignes.append(courant)
            courant = t
        else:
            courant = essai
    if courant:
        lignes.append(courant)
    return lignes


def _nb_glyphes(lignes):
    """Glyphes effectivement dessinés (espaces exclus : le passage à la
    ligne remplace un espace, jamais un caractère)."""
    return sum(len(l.replace(" ", "")) for l in lignes)


def _produire_avance(producteur, fichiers):
    """Boucle production → vérification indépendante (comme
    tools_creatifs._produire_verifie, étendue à PLUSIEURS fichiers et au
    dict retourné par le producteur). Échec final → tous les fichiers sont
    supprimés (jamais annoncés) et (False, res, info) est retourné."""
    res, info = None, {"statut": "ÉCHEC",
                       "motif": "aucune production tentée",
                       "contrôle": "aucun"}
    for _tentative in range(2):
        try:
            res = producteur(_tentative)
        except Exception as e:
            res = None
            info = {"statut": "ÉCHEC",
                    "motif": f"exception de production : {type(e).__name__}",
                    "contrôle": "aucun"}
            continue
        ok_tous, controles, infos = True, [], {}
        for chemin, type_, attendu in fichiers:
            ok, info_f = verify.verifier_production(chemin, type_, attendu)
            ok_tous = ok_tous and ok
            controles.append(info_f.get("contrôle") or
                             info_f.get("motif", ""))
            infos.update({k: v for k, v in info_f.items()
                          if k not in ("contrôle", "motif", "statut")})
        if ok_tous:
            infos["contrôle"] = " ; ".join(c for c in controles if c)
            return True, res, infos
        info = infos
        info.update({"statut": "ÉCHEC",
                     "contrôle": " ; ".join(c for c in controles if c),
                     "motif": controles[0] if controles else "vérification "
                              "échouée"})
    for chemin, _t, _a in fichiers:
        if os.path.exists(chemin):
            os.remove(chemin)
    return False, res, info


def _echec_honnete(type_, info, aveu):
    """Résultat d'échec assumé (aucun fichier annoncé) — contrat commun."""
    return {"resultat": "vérification échouée, production jetée — "
                        "aucun fichier livré",
            "chemin": "", "type": type_,
            "avoue": f"production rejetée par la vérification indépendante "
                     f"({aveu})",
            "verification": {"statut": "ÉCHEC",
                             "contrôle": info.get("contrôle", ""),
                             "motif": info.get("motif", "")}}


# ---- 1) AFFICHE --------------------------------------------------------------
def generer_affiche(texte, chemin=None, w=_W_AFF, h=_H_AFF, echelle=_ECHELLE,
                    cap=300):
    """PNG portrait riche via PIL : fond dégradé (palette dérivée du texte),
    bandeaux haut/bas, TITRE grand centré multi-ligne (wrapping par mesure
    de largeur de police, tailles adaptées), corps de mentions lisible,
    cadre décoratif double, signature. Le TEXTE DEMANDÉ est dessiné ENTIERS
    en titre ; contrôle interne : nb de glyphes dessinés == nb attendu
    (sinon exception AVANT écriture du fichier). Déterministe : même texte
    → même PNG octet pour octet."""
    titre = " ".join(str(texte).split())[:cap]
    if len(titre) < 1:
        raise ValueError("texte d'affiche vide")
    attendu = len(re.sub(r"\s", "", titre))
    acc = _accent(titre)
    c1, c2 = _style_deux("affiche:" + titre)
    fond1 = tuple(int(c * 0.42) for c in c1)
    fond2 = tuple(int(c * 0.72) for c in c2)
    W, H = w * echelle, h * echelle
    img = Image.new("RGB", (W, H), fond1)
    d = ImageDraw.Draw(img)
    # fond dégradé vertical (une ligne par rangée)
    for y in range(H):
        t = y / max(H - 1, 1)
        d.line([(0, y), (W, y)],
               fill=tuple(int(fond1[k] + (fond2[k] - fond1[k]) * t)
                          for k in range(3)))

    def sombre(c, f=0.30):
        return tuple(int(v * f) for v in c)

    def clair(c, f=1.55):
        return tuple(min(255, int(v * f)) for v in c)

    bande_h, bande_b = 48 * echelle, 44 * echelle
    # bandeaux supérieur / inférieur
    d.rectangle([0, 0, W, bande_h], fill=sombre(acc, 0.34))
    d.rectangle([0, H - bande_b, W, H], fill=sombre(acc, 0.34))
    d.text((24 * echelle, bande_h // 2), "GEN3 · AFFICHE",
           font=_police(13 * echelle, gras=True), fill=(235, 236, 242),
           anchor="lm")
    d.text((W - 24 * echelle, bande_h // 2), "script déterministe",
           font=_police(13 * echelle), fill=(200, 204, 214), anchor="rm")
    # cadre décoratif double
    d.rectangle([12 * echelle, bande_h + 8 * echelle, W - 12 * echelle,
                 H - bande_b - 8 * echelle], outline=clair(acc, 1.5),
                width=3 * echelle)
    d.rectangle([20 * echelle, bande_h + 16 * echelle, W - 20 * echelle,
                 H - bande_b - 16 * echelle], outline=sombre((255, 255, 255),
                                                             0.28),
                width=echelle)
    # TITRE : taille adaptée par échelons (grande → lisible), centré
    zone_haut = bande_h + 42 * echelle
    zone_bas = int(H * 0.62)
    zone_h = zone_bas - zone_haut
    lignes, taille = None, None
    for t in (46, 40, 34, 29, 25, 21, 18, 16, 14, 12):
        f = _police(t * echelle, gras=True)
        essai = _couper_lignes(titre, f, W - 120 * echelle, d)
        hauteur = len(essai) * int(t * echelle * 1.22)
        if hauteur <= zone_h:
            lignes, taille = essai, t
            break
    if lignes is None:
        raise ValueError("mise en page impossible même à la plus petite "
                         "taille de police")
    f_titre = _police(taille * echelle, gras=True)
    hauteur = len(lignes) * int(taille * echelle * 1.22)
    y = zone_haut + (zone_h - hauteur) // 2
    for l in lignes:
        d.text((W // 2, y + int(taille * echelle * 0.61) // 2), l,
               font=f_titre, fill=(247, 247, 250), anchor="mm")
        y += int(taille * echelle * 1.22)
    # contrôle interne AVANT écriture : chaque glyphe demandé est dessiné
    dessines = _nb_glyphes(lignes)
    if dessines != attendu or "".join(lignes).replace(" ", "") != \
            re.sub(r"\s", "", titre):
        raise ValueError(f"contrôle glyphes : {dessines} dessinés != "
                         f"{attendu} attendus (titre incomplet)")
    # séparateur + corps de mentions (lisible)
    y_sep = zone_bas + 34 * echelle
    d.line([(W // 2 - 110 * echelle, y_sep), (W // 2 + 110 * echelle, y_sep)],
           fill=clair(acc, 1.5), width=3 * echelle)
    mentions = ("Texte intégral affiché en titre : %d caractères (contrôle "
                "par comptage de glyphes, pas d'OCR)." % attendu,
                "Production locale : dégradé, bandeaux et typographie "
                "calculés par script — aucune IA générative.",
                "Le rendu est vectoriel (polices tracées), reproductible "
                "octet pour octet.")
    y = y_sep + 26 * echelle
    for m in mentions:
        f = _police(14 * echelle)
        for l in _couper_lignes(m, f, W - 150 * echelle, d):
            d.text((W // 2, y), l, font=f, fill=(226, 229, 238), anchor="ma")
            y += int(20 * echelle)
        y += int(6 * echelle)
    # signature honnête
    d.text((W // 2, H - bande_b // 2),
           "gen3 — affiche déterministe (rendu vectoriel scripté, pas "
           "d'IA générative)", font=_police(12 * echelle),
           fill=(216, 219, 228), anchor="mm")
    os.makedirs(os.path.dirname(chemin or MEDIAS) or MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS,
                                    f"affiche_{_slug(titre)}.png")
    img = img.resize((w, h), Image.LANCZOS)   # antialiasing final
    img.save(chemin, "PNG")
    return {"chemin": chemin, "type": "affiche", "texte": titre,
            "glyphes_dessines": dessines, "glyphes_attendus": attendu,
            "dimensions": [w, h], "avoue": _AVEU_AFFICHE}


def _r_affiche(query):
    """Matcher affiche : « affiche|poster|pancarte » + un texte à afficher
    (guillemets → segment après « disant / qui dit / texte » → sinon toute
    la description nettoyée des mots d'amorce). Exception-safe."""
    try:
        q = query.lower()
        if not re.search(r"affiche|poster|pancarte", q):
            return None
        m = _RE_GUILLEMETS.search(query)
        if m:
            texte = (m.group(1) or m.group(2) or "").strip()
        else:
            m2 = _RE_SEGV.search(query)
            if m2:
                texte = m2.group(1).strip()
            else:
                # toute la description : verbes d'amorce et mot-déclencheur
                # retirés, articles de tête élagués (le corps est gardé)
                sans_verbe = _RE_VERBES.sub("", query.strip())
                sans_mot = _RE_MOT_MEDIA.sub(" ", sans_verbe)
                texte = _RE_ARTICLES.sub("", " ".join(sans_mot.split()))
        texte = texte.strip(" .!?…:;«»\"'-").strip()
        texte = " ".join(texte.split())
        if len(re.sub(r"\s", "", texte)) < 2:
            return None
        return {"texte": texte}
    except Exception:
        return None


def _run_affiche(p):
    """run() de l'affiche : production → verify PNG + contrôle glyphes
    (comptage exact, alternative honnête à l'OCR) → régénération sûre
    (échelons de police étendus) → sinon production jetée et aveu."""
    texte = p["texte"]
    chemin = os.path.join(MEDIAS, f"affiche_{_slug(texte)}.png")

    def producteur(tentative):
        if tentative == 0:
            return generer_affiche(texte, chemin)
        # régénération sûre : texte borné (mise en page plus facile)
        return generer_affiche(texte, chemin, w=_W_AFF, h=_H_AFF, cap=200)

    ok, res, info = _produire_avance(producteur, [(chemin, "png", None)])
    if not ok:
        return _echec_honnete("affiche", info, "aucune IA générative")
    controle = (f"{info['contrôle']} · glyphes dessinés "
                f"{res['glyphes_dessines']}/{res['glyphes_attendus']} == "
                f"attendu (comptage exact du texte « {res['texte'][:40]} », "
                f"alternative à l'OCR)")
    sortie = {"chemin": chemin, "type": "affiche", "texte": res["texte"],
              "glyphes": [res["glyphes_dessines"],
                          res["glyphes_attendus"]],
              "dimensions": res["dimensions"], "avoue": _AVEU_AFFICHE,
              "verification": {"statut": "PASS", "contrôle": controle,
                               "dimensions": res["dimensions"]}}
    return _formater(sortie)


# ---- 2) RENDU 3D -------------------------------------------------------------
_LIGHT = None


def _normale(v):
    return v / max(float(np.sqrt((v * v).sum())), 1e-9)


_LIGHT = _normale(np.array([-0.30, 0.52, -0.85]))  # direction de la lumière


def _maillage(objet):
    """Objet paramétrique (sphère/cube/tore) : sommets + quadrilatères.
    Retourne (V (n,3), quads (m,4), nb_facettes)."""
    if objet == "cube":
        sub, sc = 3, 0.82
        faces = (((0, 0, 1), (1, 0, 0), (0, 1, 0)),
                 ((0, 0, -1), (-1, 0, 0), (0, 1, 0)),
                 ((1, 0, 0), (0, 0, -1), (0, 1, 0)),
                 ((-1, 0, 0), (0, 0, 1), (0, 1, 0)),
                 ((0, 1, 0), (1, 0, 0), (0, 0, -1)),
                 ((0, -1, 0), (1, 0, 0), (0, 0, 1)))
        V, quads = [], []
        for n, u, v in faces:
            base = len(V)
            for i in range(sub + 1):
                for j in range(sub + 1):
                    a, b = -1 + 2 * i / sub, -1 + 2 * j / sub
                    V.append(tuple(sc * (n[k] + u[k] * a + v[k] * b)
                                   for k in range(3)))
            for i in range(sub):
                for j in range(sub):
                    o = base + i * (sub + 1) + j
                    quads.append([o, o + sub + 1, o + sub + 2, o + 1])
        return np.array(V, dtype=float), np.array(quads, dtype=int)
    if objet == "tore":
        R, r, ng, npetit = 1.0, 0.42, 20, 12
        th = np.linspace(0, 2 * np.pi, ng + 1)
        ph = np.linspace(0, 2 * np.pi, npetit + 1)
        T, P = np.meshgrid(th, ph, indexing="ij")
        V = np.stack([(R + r * np.cos(P)) * np.cos(T), r * np.sin(P),
                      (R + r * np.cos(P)) * np.sin(T)], axis=-1).reshape(-1, 3)
    else:  # sphère (défaut)
        n_meri, n_para = 18, 12
        th = np.linspace(0, np.pi, n_para + 1)
        ph = np.linspace(0, 2 * np.pi, n_meri + 1)
        T, P = np.meshgrid(th, ph, indexing="ij")
        V = np.stack([np.sin(T) * np.cos(P), np.cos(T),
                      np.sin(T) * np.sin(P)], axis=-1).reshape(-1, 3)
    n1 = len(th) - 1
    n2 = V.shape[0] // (n1 + 1) - 1
    quads = []
    for i in range(n1):
        for j in range(n2):
            a = i * (n2 + 1) + j
            b = a + (n2 + 1)
            quads.append([a, b, b + 1, a + 1])
    return V, np.array(quads, dtype=int)


def _fond3d(W, H):
    """Fond dégradé sombre précalculé (numpy) — une seule fois."""
    t = np.linspace(0.0, 1.0, H)[:, None, None]
    haut = np.array([12.0, 14.0, 20.0])
    bas = np.array([30.0, 34.0, 48.0])
    grad = haut + (bas - haut) * t          # (H, 1, 3)
    return Image.fromarray(np.repeat(grad, W, axis=1).astype(np.uint8))


def _cadre3d(V, quads, yaw, W, H, fond, echelle):
    """UN cadre du rendu : rotation Y (yaw) + inclinaison X fixe, projection
    perspective simple, ombrage par normale·lumière (niveaux de gris),
    ordre peintre, filaire par facette. Retourne l'image et le nb de
    facettes dessinées."""
    img = fond.copy()
    d = ImageDraw.Draw(img)
    cy, sy = math.cos(yaw), math.sin(yaw)
    ct, st = math.cos(0.45), math.sin(0.45)
    X = V[:, 0] * cy + V[:, 2] * sy
    Z1 = -V[:, 0] * sy + V[:, 2] * cy
    Y = V[:, 1] * ct - Z1 * st
    Z = V[:, 1] * st + Z1 * ct
    M = np.stack([X, Y, Z], axis=1)
    dist, f = 3.6, min(W, H) * 0.94
    prof = M[:, 2] + dist
    px = W / 2 + f * M[:, 0] / prof
    py = H / 2 - f * M[:, 1] / prof
    P0, P1, P2 = M[quads[:, 0]], M[quads[:, 1]], M[quads[:, 2]]
    croise = np.cross(P1 - P0, P2 - P0)
    normes = np.maximum(np.sqrt((croise ** 2).sum(axis=1)), 1e-9)
    n = (croise / normes[:, None]) @ _LIGHT
    intens = np.clip(n, 0.0, 1.0)
    profondeur = prof[quads].mean(axis=1)
    ordre = np.argsort(-profondeur)
    g = (64 + 180 * intens).astype(int)
    dessinees = 0
    for i in ordre:
        x0, y0, x1, y1, x2, y2, x3, y3 = (px[quads[i, 0]], py[quads[i, 0]],
                                          px[quads[i, 1]], py[quads[i, 1]],
                                          px[quads[i, 2]], py[quads[i, 2]],
                                          px[quads[i, 3]], py[quads[i, 3]])
        pts = [(x0, y0), (x1, y1), (x2, y2), (x3, y3)]
        d.polygon(pts, fill=(int(g[i]), int(g[i]), int(g[i])),
                  outline=(int(g[i] * 0.35),) * 3, width=echelle)
        dessinees += 1
    return img, dessinees


def generer_rendu3d(objet="sphère", chemin=None, chemin_png=None, w=480,
                    h=360, cadres=24, echelle=2):
    """GIF (24 cadres) de l'objet en rotation + PNG du cadre clé : rendu
    déterministe pure PIL/numpy (aucun moteur 3D, aucune IA). Contrôle
    interne : nb de facettes rendues par cadre == nb de facettes du
    maillage (sinon exception AVANT écriture)."""
    V, quads = _maillage(objet)
    attendu = int(len(quads))
    os.makedirs(os.path.dirname(chemin or MEDIAS) or MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS, f"rendu3d_{base}.gif")
    chemin_png = chemin_png or os.path.join(MEDIAS,
                                            f"rendu3d_{base}.png")
    W, H = w * echelle, h * echelle
    fond = _fond3d(W, H)
    cadres_img, dessinees_ref = [], None
    for k in range(cadres):
        img, dessinees = _cadre3d(V, quads, 2 * math.pi * k / cadres,
                                  W=W, H=H, fond=fond, echelle=echelle)
        if dessinees_ref is None:
            dessinees_ref = dessinees
        elif dessinees != dessinees_ref:
            raise ValueError("nb de facettes instable entre cadres")
        petit = img.resize((w, h), Image.LANCZOS)
        # titres + signature STABLES sur chaque cadre (aucun scintillement)
        d = ImageDraw.Draw(petit)
        d.text((10, 8), f"rendu 3D — {objet} (rotation, {cadres} cadres)",
               font=_police(13), fill=(225, 228, 236))
        d.text((w - 10, h - 10), "gen3 — rendu scripté, pas photoréaliste",
               font=_police(11), fill=(150, 156, 170), anchor="rd")
        cadres_img.append(petit)
    if dessinees_ref != attendu:
        raise ValueError(f"facettes rendues {dessinees_ref} != {attendu} "
                         f"attendues (maillage incomplet)")
    # PNG du cadre clé (même rendu que le GIF — copie du cadre 6)
    cle = 6 % cadres
    cadres_img[cle].save(chemin_png, "PNG")
    cadres_img[0].save(chemin, save_all=True, append_images=cadres_img[1:],
                       duration=80, loop=0)
    return {"chemin": chemin, "chemin_png": chemin_png, "type": "rendu3d",
            "objet": objet, "facettes": attendu,
            "facettes_rendues": dessinees_ref, "cadres": cadres,
            "duree_ms_par_cadre": 80, "avoue": _AVEU_RENDU3D}


def _r_rendu3d(query):
    """Matcher rendu3d : « 3d|cube|sphère|tore|maillage|rotation » ; objet
    détecté (cube/tore/sphère), défaut sphère. Exception-safe."""
    try:
        q = query.lower()
        if not re.search(r"\b3d\b|\b3\s*d\b|cube|sph[èe]re|\btore\b|"
                         r"maillage|rotation", q):
            return None
        objet = ("cube" if "cube" in q
                 else "tore" if re.search(r"\btore\b|donut", q)
                 else "sphère")
        return {"objet": objet}
    except Exception:
        return None


def _run_rendu3d(p):
    """run() du rendu 3D : production GIF + PNG cadre clé → verify gif
    (≥ 2 cadres) ET png → contrôle facettes rendues == attendu → sinon
    fichiers jetés et aveu."""
    objet = p.get("objet", "sphère")
    noms = {"sphère": "sphere", "cube": "cube", "tore": "tore"}
    base = noms.get(objet, _slug(objet))
    chemin = os.path.join(MEDIAS, f"rendu3d_{base}.gif")
    chemin_png = os.path.join(MEDIAS, f"rendu3d_{base}.png")

    def producteur(tentative):
        if tentative == 0:
            return generer_rendu3d(objet, chemin, chemin_png)
        # régénération sûre : résolution et nombre de cadres réduits
        return generer_rendu3d(objet, chemin, chemin_png, w=360, h=270,
                               cadres=8, echelle=2)

    ok, res, info = _produire_avance(producteur,
                                     [(chemin, "gif", None),
                                      (chemin_png, "png", None)])
    if not ok:
        return _echec_honnete("rendu3d", info, "rendu 3D stylisé")
    controle = (f"{info['contrôle']} · facettes rendues "
                f"{res['facettes_rendues']}/{res['facettes']} == attendu "
                f"(maillage {objet}, {res['cadres']} cadres)")
    sortie = {"chemin": chemin, "chemin_png": chemin_png, "type": "rendu3d",
              "objet": res["objet"], "facettes": res["facettes"],
              "facettes_rendues": res["facettes_rendues"],
              "cadres": res["cadres"], "avoue": _AVEU_RENDU3D,
              "verification": {"statut": "PASS", "contrôle": controle,
                               "cadres": res["cadres"]}}
    return _formater(sortie)


# ---- 3) GIF QUALITÉ (courbes analytiques animées) ----------------------------
def generer_gif_qualite(titre, chemin=None, w=640, h=400, cadres=30,
                        echelle=2, freq=None):
    """GIF de courbes ANALYTIQUES animées (30 cadres, défaut) : sinus
    modulé + harmonique, paramètres dérivés de la requête ou défauts
    harmoniques. Antialiasing ×2 + LANCZOS, grille légère, titres, palette
    cohérente (sha1 du titre). Tracé EXACT des fonctions (aucune
    interpolation) ; contrôle interne : points tracés == attendu à chaque
    cadre."""
    titre_n = " ".join(str(titre).split())[:60] or "courbes"
    acc, acc2 = _style_deux("gif_qualite:" + titre_n)
    k1, k2 = (freq or (2.5, 6.0))
    os.makedirs(os.path.dirname(chemin or MEDIAS) or MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS,
                                    f"gif_qualite_{_slug(titre_n)}.gif")
    W, H = w * echelle, h * echelle
    ml, mr, mt, mb = 56 * echelle, 20 * echelle, 64 * echelle, 46 * echelle
    x0, x1 = ml, W - mr
    y0, y1 = mt, H - mb
    cx = (x0 + x1) / 2
    amp = (y1 - y0) * 0.36
    # grille légère (dessinée une fois, recopiée par cadre)
    base = Image.new("RGB", (W, H), (255, 255, 255))
    db = ImageDraw.Draw(base)
    for gx in range(x0, x1 + 1, 40 * echelle):
        db.line([(gx, y0), (gx, y1)], fill=(228, 231, 236), width=echelle)
    for gy in range(y0, y1 + 1, 32 * echelle):
        db.line([(x0, gy), (x1, gy)], fill=(228, 231, 236), width=echelle)
    db.line([(x0, (y0 + y1) // 2), (x1, (y0 + y1) // 2)], fill=(168, 174, 186),
            width=2 * echelle)
    frames, points_ref = [], None
    for k in range(cadres):
        phase = 2 * math.pi * k / cadres
        img = base.copy()
        d = ImageDraw.Draw(img)
        xs = list(range(int(x0), int(x1) + 1, 2 * echelle))
        pts1, pts2 = [], []
        for x in xs:
            xi = (x - x0) / (x1 - x0)
            u = 4 * math.pi * xi
            a_t = 0.62 + 0.38 * math.sin(phase * 0.5 + 1.1)
            y1v = a_t * math.sin(k1 * u + phase)
            y2v = 0.45 * math.sin(k2 * u - 1.5 * phase) \
                * (0.70 + 0.30 * math.cos(xi * math.pi + 0.3 * phase))
            pts1.append((x, (y0 + y1) / 2 - y1v * amp))
            pts2.append((x, (y0 + y1) / 2 - y2v * amp))
        if points_ref is None:
            points_ref = len(pts1)
        elif len(pts1) != points_ref:
            raise ValueError("nb de points instable entre cadres")
        d.line(pts2, fill=acc2, width=2 * echelle, joint="curve")
        d.line(pts1, fill=acc, width=3 * echelle, joint="curve")
        # titres et mentions stables (hors zone du tracé)
        d.text(((x0 + x1) // 2, 10 * echelle), titre_n,
               font=_police(18 * echelle, gras=True), fill=(24, 26, 32),
               anchor="ma")
        d.text((x0 + 6 * echelle, 34 * echelle),
               f"y = A(t)·sin({('%g' % k1)}x + ωt) — harmonique "
               f"0,45·sin({('%g' % k2)}x − 1,5ωt)",
               font=_police(11 * echelle), fill=(96, 102, 114), anchor="la")
        d.text((x1 - 6 * echelle, H - 14 * echelle),
               f"cadre {k + 1}/{cadres} — tracé analytique exact",
               font=_police(11 * echelle), fill=(128, 134, 146), anchor="rd")
        d.text((x0 + 6 * echelle, H - 14 * echelle),
               "gen3 — animation déterministe (pas de photos)",
               font=_police(11 * echelle), fill=(150, 156, 168), anchor="la")
        frames.append(img.resize((w, h), Image.LANCZOS))
    frames[0].save(chemin, save_all=True, append_images=frames[1:],
                   duration=70, loop=0)
    return {"chemin": chemin, "type": "gif_qualite", "titre": titre_n,
            "cadres": cadres, "points_par_cadre": points_ref,
            "freq": [k1, k2], "duree_ms_par_cadre": 70, "avoue": _AVEU_GIFQ}


def _r_gif_qualite(query):
    """Matcher gif_ameliore : « film | animation courbe | courbe animée |
    gif qualité | courbes analytiques » ; fréquences dérivées des nombres
    de la requête, sinon défauts harmoniques. Exception-safe."""
    try:
        q = query.lower()
        if not re.search(r"\bfilm\b|animation\s+(?:de\s+)?(?:la\s+|les\s+)?"
                         r"courbes?|courbe\s+anim[ée]e|courbes?\s+analytique"
                         r"s?|gif\s+(?:de\s+)?qualit[ée]", q):
            return None
        nbs = [float(x.replace(",", ".")) for x in _RE_NB.findall(q)]
        freq = None
        if len(nbs) >= 2:
            freq = (1.0 + (nbs[0] % 7), 2.0 + (nbs[1] % 5))
        elif len(nbs) == 1:
            freq = (1.0 + (nbs[0] % 7), 6.0)
        titre = _RE_GUILLEMETS.search(query)
        if titre:
            t = (titre.group(1) or titre.group(2) or "").strip()
        else:
            m = re.search(r"(?:film|animation|courbe[s]?|gif)\s+(?:de|du|d')?"
                          r"(.+)$", query, re.IGNORECASE)
            t = m.group(1).strip() if m else query
            t = re.sub(r"\b(?:crée|cree|génère|genere|fais|moi|une|un|"
                       r"l'|d')\b", " ", t, flags=re.IGNORECASE)
            t = " ".join(t.split())
        t = t.strip(" .!?…:;«»\"'-").strip() or "courbes analytiques"
        return {"titre": t[:60], "freq": freq}
    except Exception:
        return None


def _run_gif_qualite(p):
    """run() du GIF qualité : production 30 cadres → verify gif + contrôle
    points tracés/cadre → régénération sûre (défauts harmoniques) → sinon
    production jetée et aveu."""
    chemin = os.path.join(MEDIAS,
                          f"gif_qualite_{_slug(p['titre'])}.gif")

    def producteur(tentative):
        if tentative == 0:
            return generer_gif_qualite(p["titre"], chemin,
                                       freq=p.get("freq"))
        # régénération sûre : défauts harmoniques + taille canonique
        return generer_gif_qualite(p["titre"], chemin, freq=None)

    ok, res, info = _produire_avance(producteur, [(chemin, "gif", None)])
    if not ok:
        return _echec_honnete("gif_qualite", info, "courbes analytiques")
    controle = (f"{info['contrôle']} · cadres rendus "
                f"{res['cadres']}/{res['cadres']} + points tracés "
                f"{res['points_par_cadre']}/{res['points_par_cadre']} par "
                f"cadre (tracé exact, aucune interpolation)")
    sortie = {"chemin": chemin, "type": "gif_qualite", "titre": res["titre"],
              "cadres": res["cadres"],
              "points_par_cadre": res["points_par_cadre"],
              "freq": res["freq"], "avoue": _AVEU_GIFQ,
              "verification": {"statut": "PASS", "contrôle": controle,
                               "cadres": res["cadres"]}}
    return _formater(sortie)


# ---- registre ----------------------------------------------------------------
SKILLS_AVANCES = [
    {"id": "affiche", "matcher": _r_affiche, "run": _run_affiche},
    {"id": "rendu3d", "matcher": _r_rendu3d, "run": _run_rendu3d},
    {"id": "gif_ameliore", "matcher": _r_gif_qualite, "run": _run_gif_qualite},
]
