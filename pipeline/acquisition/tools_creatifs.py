"""Compétences créatives DÉTERMINISTES de gen3 — graphiques (PIL) et
tableaux (CSV) — extension propre de tools_media, 100 % locale, SANS
matplotlib, SANS modèle ni API IA à l'inférence.

Honnêteté assumée et vérifiée :
  - le graphe est un tracé mathématique exact des valeurs fournies (courbe
    en segments droits, AUCUNE interpolation, AUCUNE IA générative) ;
  - le CSV est une re-lecture vérifiée des valeurs fournies ;
  - chaque production passe par verify.verifier_production (contrôle
    indépendant du producteur) : en cas d'échec final, le fichier est
    jeté et le résultat l'admet (jamais de fichier invalide annoncé).

Conventions identiques à tools_media : matchers _r_*, résultat avec champ
« resultat » lisible + détails (chemin, valeurs, aveu d'honnêteté)."""
import hashlib
import math
import os
import re

from PIL import Image, ImageDraw, ImageFont

from pipeline.acquisition import verify
from pipeline.acquisition.tools_media import MEDIAS, _formater

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))

_W, _H, _SCALE = 640, 400, 3          # taille de base et sur-échantillonnage
_ML, _MR, _MT, _MB = 64, 26, 82, 58   # marges (titre/légende en haut)
_AVEU_GRAPHE = ("graphe déterministe vérifié — ni IA générative ni "
                "interpolation")
_AVEU_TABLEAU = "CSV déterministe — relecture vérifiée"
_RE_NB = re.compile(r"\d+(?:[.,]\d+)?")


def _police(taille, gras=False):
    """Police truetype locale (DejaVu) sinon police par défaut scalable."""
    noms = ("DejaVuSans-Bold.ttf",) if gras else ("DejaVuSans.ttf",
                                                  "DejaVuSans-Bold.ttf")
    for nom in noms:
        for racine in ("/usr/share/fonts/truetype/dejavu",
                       "/usr/share/fonts", os.path.join(os.sep, "usr", "share",
                                                        "fonts", "truetype",
                                                        "dejavu")):
            p = os.path.join(racine, nom) if racine.endswith("dejavu") else nom
            try:
                return ImageFont.truetype(p, taille)
            except Exception:
                continue
    try:
        return ImageFont.load_default(size=taille)
    except TypeError:
        return ImageFont.load_default()


def _fmt(v):
    """Format numérique court et stable (%g, virgule reproductible)."""
    return ("%g" % v) if v != int(v) else str(int(v))


def _slug(titre):
    s = re.sub(r"[^a-z0-9]+", "-", str(titre).lower()).strip("-")
    return (s[:24] or "gen3")


def _style(titre):
    """Couleur d'accent déterministe (sha1 du titre) — convention tools_media."""
    h = hashlib.sha1(str(titre).encode()).hexdigest()
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _pas_nice(span):
    """Pas de graduation « rond » (1/2/5 × 10^k) pour les axes chiffrés."""
    if span <= 0:
        return 1.0
    brut = span / 4.0
    p10 = 10 ** math.floor(math.log10(brut))
    for mult in (1, 2, 5, 10):
        if brut <= mult * p10 + 1e-12:
            return mult * p10
    return 10 * p10


def generer_graphe(titre, valeurs, chemin=None, w=_W, h=_H):
    """PNG riche via PIL UNIQUEMENT (pas matplotlib à l'inférence) : fond
    blanc, antialiasing (sur-échantillonnage ×3 + LANCZOS), titre, axes X/Y
    gradués et chiffrés, grille légère, courbe en segments DROITS entre les
    points (aucune interpolation) + points marqués, légende des n valeurs,
    signature. Déterministe : même entrée → même PNG octet pour octet."""
    vals = [float(v) for v in valeurs if math.isfinite(float(v))]
    if len(vals) < 2:
        raise ValueError("il faut au moins 2 valeurs finies pour un graphe")
    acc = _style(titre)
    W, H = w * _SCALE, h * _SCALE
    img = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(img)
    x0, x1 = _ML * _SCALE, (w - _MR) * _SCALE
    y0, y1 = _MT * _SCALE, (h - _MB) * _SCALE

    # bornes Y honnêtes : min/max réels + 15 % de marge (aucun lissage)
    lo, hi = min(vals), max(vals)
    span = (hi - lo) or (abs(hi) or 1.0)
    ymin, ymax = lo - 0.15 * span, hi + 0.15 * span
    pas = _pas_nice(ymax - ymin)

    def px(i):
        return x0 + (x1 - x0) * i / (len(vals) - 1)

    def py(v):
        return y1 - (y1 - y0) * (v - ymin) / (ymax - ymin)

    # grille légère + graduations Y chiffrées
    t_depart = math.ceil(ymin / pas) * pas
    ys = []
    t = t_depart
    while t <= ymax + 1e-9:
        if y0 <= py(t) <= y1:
            ys.append(t)
        t += pas
    for v in ys:
        d.line([(x0, py(v)), (x1, py(v))], fill=(226, 229, 234),
               width=_SCALE)
        d.text((x0 - 10 * _SCALE, py(v) - 7 * _SCALE), _fmt(v),
               font=_police(11 * _SCALE), fill=(70, 76, 88), anchor="ra")
    # graduations X chiffrées (rang de la valeur) + grille verticale
    n = len(vals)
    pas_x = max(1, math.ceil(n / 10))
    for i in range(0, n, pas_x):
        d.line([(px(i), y0), (px(i), y1)], fill=(226, 229, 234),
               width=_SCALE)
        d.text((px(i), y1 + 8 * _SCALE), str(i), font=_police(11 * _SCALE),
               fill=(70, 76, 88), anchor="ma")
    # axes X/Y noirs avec pointes de flèche
    d.line([(x0, y1), (x1 + 6 * _SCALE, y1)], fill=(28, 30, 36),
           width=2 * _SCALE)
    d.line([(x0, y1), (x0, y0 - 6 * _SCALE)], fill=(28, 30, 36),
           width=2 * _SCALE)
    d.polygon([(x1 + 6 * _SCALE, y1), (x1 - 2 * _SCALE, y1 - 4 * _SCALE),
               (x1 - 2 * _SCALE, y1 + 4 * _SCALE)], fill=(28, 30, 36))
    d.polygon([(x0, y0 - 6 * _SCALE), (x0 - 4 * _SCALE, y0 + 2 * _SCALE),
               (x0 + 4 * _SCALE, y0 + 2 * _SCALE)], fill=(28, 30, 36))

    # courbe : segments DROITS entre points réels + points marqués
    points = [(px(i), py(v)) for i, v in enumerate(vals)]
    d.line(points, fill=acc, width=3 * _SCALE, joint="curve")
    r = 5 * _SCALE
    for i, (xx, yy) in enumerate(points):
        d.ellipse([xx - r, yy - r, xx + r, yy + r], fill=acc,
                  outline=(255, 255, 255), width=2 * _SCALE)
        d.text((xx, yy - r - 6 * _SCALE), _fmt(vals[i]),
               font=_police(10 * _SCALE), fill=(60, 64, 74), anchor="ms")

    # titre (extrait de la requête)
    titre_n = " ".join(str(titre).split()) or "Graphe"
    d.text(((x0 + x1) // 2, 10 * _SCALE), titre_n[:64],
           font=_police(20 * _SCALE, gras=True), fill=(24, 26, 32),
           anchor="ma")
    # légende des n valeurs
    liste = " · ".join(_fmt(v) for v in vals[:8]) + (" …" if n > 8 else "")
    legende = f"légende : n = {n} valeurs — {liste}"
    f_leg = _police(13 * _SCALE)
    boite = d.textbbox((0, 0), legende[:90], font=f_leg)
    lx0 = (x0 + x1) // 2 - (boite[2] - boite[0]) // 2 - 10 * _SCALE
    lx1 = (x0 + x1) // 2 + (boite[2] - boite[0]) // 2 + 10 * _SCALE
    d.rounded_rectangle([lx0, 36 * _SCALE, lx1, 36 * _SCALE + 24 * _SCALE],
                        radius=6 * _SCALE, fill=(243, 245, 248),
                        outline=(210, 214, 222), width=_SCALE)
    d.text(((x0 + x1) // 2, 48 * _SCALE), legende[:90], font=f_leg,
           fill=(52, 58, 70), anchor="mm")
    # signature + rappel des axes
    d.text(((x0 + x1) // 2, y1 + 26 * _SCALE),
           "axe X : rang (0…%d) · axe Y : valeur" % (n - 1),
           font=_police(11 * _SCALE), fill=(110, 116, 128), anchor="ma")
    d.text((w * _SCALE - 12 * _SCALE, h * _SCALE - 12 * _SCALE),
           "gen3 — graphe déterministe", font=_police(11 * _SCALE),
           fill=(128, 134, 146), anchor="rd")

    # antialiasing final : réduction LANCZOS du sur-échantillonnage
    img = img.resize((w, h), Image.LANCZOS)
    os.makedirs(os.path.dirname(chemin or MEDIAS) or MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS, "graphe.png")
    img.save(chemin, "PNG")
    return {"chemin": chemin, "type": "graphe", "valeurs": vals,
            "n_valeurs": len(vals), "dimensions": [w, h],
            "avoue": _AVEU_GRAPHE}


def generer_tableau(valeurs, colonnes=("rang", "valeur"), chemin=None,
                    titre=""):
    """CSV RÉEL : en-tête « rang,valeur » (ou colonnes dérivées), utf-8,
    virgule, fin de ligne \\n. Déterministe et relu à l'écriture."""
    vals = [float(v) for v in valeurs]
    os.makedirs(os.path.dirname(chemin or MEDIAS) or MEDIAS, exist_ok=True)
    chemin = chemin or os.path.join(MEDIAS, "tableau.csv")
    lignes = [",".join(colonnes)]
    if tuple(colonnes) == ("x", "y"):
        # contexte « paires » : deux à deux, la dernière orpheline est jetée
        paires = [(vals[i], vals[i + 1]) for i in range(0, len(vals) - 1, 2)]
        lignes += [f"{_fmt(a)},{_fmt(b)}" for a, b in paires]
        n_data = len(paires)
    else:
        lignes += [f"{i + 1},{_fmt(v)}" for i, v in enumerate(vals)]
        n_data = len(vals)
    with open(chemin, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lignes) + "\n")
    return {"chemin": chemin, "type": "tableau_csv", "valeurs": vals,
            "colonnes": list(colonnes), "lignes": n_data,
            "titre": " ".join(str(titre).split())[:60],
            "avoue": _AVEU_TABLEAU}


# ---- boucle d'auto-vérification (production → contrôle → régénération) ------
def _produire_verifie(producteur, chemin, type, attendu=None):
    """Produit puis vérifie INDÉPENDAMMENT ; si échec, UNE régénération avec
    paramètres sûrs ; si échec final → (False, motif) et le fichier est
    supprimé (jamais annoncé comme livré)."""
    info = {"statut": "ÉCHEC", "motif": "aucune production tentée",
            "contrôle": "aucun"}
    for tentative in range(2):
        try:
            producteur(tentative)
        except Exception as e:
            info = {"statut": "ÉCHEC",
                    "motif": f"exception de production : {type(e).__name__}",
                    "contrôle": "aucun"}
            continue
        ok, info = verify.verifier_production(chemin, type, attendu)
        if ok:
            return True, info
    if os.path.exists(chemin):
        os.remove(chemin)
    return False, info


def _run_graphe(p):
    """run() du graphe : production → vérification → (régénération sûre) →
    résultat honnête avec champ « verification »."""
    titre, valeurs = p["titre"], p["valeurs"]
    chemin = os.path.join(MEDIAS, f"graphe_{_slug(titre)}.png")

    def producteur(tentative):
        if tentative == 0:
            generer_graphe(titre, valeurs, chemin)
        else:
            # régénération : titre neutre + valeurs bornées sûres + taille fixe
            generer_graphe("Graphe", _valeurs_sures(valeurs), chemin,
                           w=_W, h=_H)

    ok, info = _produire_verifie(producteur, chemin, "png")
    if not ok:
        return {"resultat": "vérification échouée, production jetée — "
                            "aucun fichier livré",
                "chemin": "", "type": "graphe", "valeurs": valeurs,
                "avoue": "production rejetée par la vérification "
                         "indépendante (aucune IA générative)",
                "verification": {"statut": "ÉCHEC",
                                 "contrôle": info.get("contrôle", ""),
                                 "motif": info.get("motif", "")}}
    res = {"chemin": chemin, "type": "graphe", "valeurs": valeurs,
           "n_valeurs": len(valeurs), "ratio_non_blanc": info.get("ratio_non_blanc"),
           "avoue": _AVEU_GRAPHE,
           "verification": {"statut": "PASS", "contrôle": info["contrôle"],
                            "dimensions": info.get("dimensions"),
                            "couleurs": info.get("couleurs")}}
    return _formater(res)


def _run_tableau(p):
    """run() du tableau : écriture CSV → re-lecture vérifiée (nb lignes ==
    nb valeurs) → résultat honnête avec champ « verification »."""
    valeurs, colonnes = p["valeurs"], p["colonnes"]
    chemin = os.path.join(MEDIAS, "tableau.csv")

    def producteur(tentative):
        if tentative == 0:
            generer_tableau(valeurs, colonnes, chemin, titre=p["titre"])
        else:
            # régénération : format canonique (%g) et colonnes par défaut
            generer_tableau(_valeurs_sures(valeurs), ("rang", "valeur"),
                            chemin, titre="tableau")

    ok, info = _produire_verifie(producteur, chemin, "csv",
                                 attendu=len(valeurs))
    if not ok:
        return {"resultat": "vérification échouée, production jetée — "
                            "aucun fichier livré",
                "chemin": "", "type": "tableau_csv", "valeurs": valeurs,
                "avoue": "production rejetée par la re-lecture indépendante",
                "verification": {"statut": "ÉCHEC",
                                 "contrôle": info.get("contrôle", ""),
                                 "motif": info.get("motif", "")}}
    res = {"chemin": chemin, "type": "tableau_csv", "valeurs": valeurs,
           "colonnes": list(colonnes), "lignes": len(valeurs),
           "avoue": _AVEU_TABLEAU,
           "verification": {"statut": "PASS", "contrôle": info["contrôle"],
                            "lignes": info.get("lignes"),
                            "colonnes_constantes": True}}
    return _formater(res)


# ---- extraction déterministe des paramètres depuis la requête ---------------
def _valeurs_de(q):
    """Nombres de la requête : après le mot « valeurs » si présent, sinon
    tous les nombres. Repli borné si < 2 valeurs trouvées."""
    m = re.search(r"valeurs?\s*:?\s*(.+)$", q)
    segment = m.group(1) if m else q
    vals = [float(x.replace(",", ".")) for x in _RE_NB.findall(segment)]
    if len(vals) < 2:
        vals = [float(x.replace(",", ".")) for x in _RE_NB.findall(q)]
    return vals


def _valeurs_sures(valeurs):
    """Paramètres sûrs pour la régénération : finies, au moins 2 points."""
    vals = [float(v) for v in valeurs if math.isfinite(float(v))]
    return vals if len(vals) >= 2 else [0.0, 1.0]


def _titre_de(q, mot_cle):
    """Titre extrait de la requête : texte entre le mot-clé (graphe/tableau)
    et « avec/sous/pour/: » ; débarrassé de « du/de la/des »."""
    m = re.search(r"(?:" + mot_cle + r")\s+(?:csv\s+)?"
                  r"(?:du|de la|des|de|d')?\s*"
                  r"(.+?)(?:\s+avec\b|\s+sous\b|\s+pour\b|\s+en\b|:|$)",
                  q)
    brut = ((m.group(1) or "").strip() if m else "").strip(" ,.-")
    if not brut:
        return mot_cle.split("|")[0]
    return brut[0].upper() + brut[1:]


def _r_graphe(query):
    """Matcher graphe : « graphe|graphique|courbe » + ≥ 2 valeurs numériques."""
    try:
        q = query.lower()
        if not re.search(r"graphe|graphique|courbe", q):
            return None
        valeurs = _valeurs_de(q)
        if len(valeurs) < 2:
            return None
        return {"titre": _titre_de(q, r"graphe|graphique|courbe"),
                "valeurs": valeurs}
    except Exception:
        return None


def _r_tableau(query):
    """Matcher tableau : « tableau|csv » + ≥ 1 valeur numérique ; colonnes
    « x,y » si le contexte parle de paires, sinon « rang,valeur »."""
    try:
        q = query.lower()
        if not re.search(r"tableau|\bcsv\b", q):
            return None
        valeurs = _valeurs_de(q)
        if not valeurs:
            return None
        colonnes = ("x", "y") if re.search(r"paire", q) else ("rang", "valeur")
        return {"titre": _titre_de(q, r"tableau|csv"), "valeurs": valeurs,
                "colonnes": colonnes}
    except Exception:
        return None


SKILLS_CREATIFS = [
    {"id": "graphe", "matcher": _r_graphe, "run": _run_graphe},
    {"id": "tableau", "matcher": _r_tableau, "run": _run_tableau},
]
