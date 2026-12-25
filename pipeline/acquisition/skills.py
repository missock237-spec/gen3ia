"""Outils de compétences déterministes — compensent les limites de
savoir-faire du petit modèle SANS LLM : calcul arithmétique sûr (AST),
conversions d'unités, dates/heures, statistiques sur fichier structuré.

100 % local et reproductible ; aucun appel réseau, aucun modèle.
Extension : référencer un module complémentaire dans config →
competences.modules_supplementaires (chaque module expose
SKILLS = [ {id, matcher(query), run(params)} ]).
"""
import ast
import csv
import json
import math
import os
import re
from datetime import date, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))

# ---- calcul sûr (AST, liste blanche) ---------------------------------------
_FUNCS = {"sqrt": math.sqrt, "abs": abs, "round": round, "pow": pow,
          "min": min, "max": max, "floor": math.floor, "ceil": math.ceil,
          "log": math.log, "log10": math.log10, "exp": math.exp,
          "sin": math.sin, "cos": math.cos, "tan": math.tan}
_CONSTS = {"pi": math.pi, "e": math.e}
_BIN = {ast.Add: lambda a, b: a + b, ast.Sub: lambda a, b: a - b,
        ast.Mult: lambda a, b: a * b, ast.Div: lambda a, b: a / b,
        ast.FloorDiv: lambda a, b: a // b, ast.Mod: lambda a, b: a % b,
        ast.Pow: lambda a, b: a ** b}


def calcul(expression):
    """Évalue une expression arithmétique sûre. Lève ValueError sinon."""
    node = ast.parse(expression.strip(), mode="eval")

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.BinOp) and type(n.op) in _BIN:
            return _BIN[type(n.op)](ev(n.left), ev(n.right))
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.USub, ast.UAdd)):
            v = ev(n.operand)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.Name) and n.id in _CONSTS:
            return _CONSTS[n.id]
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) \
                and n.func.id in _FUNCS \
                and all(not k for k in n.keywords):
            return _FUNCS[n.func.id](*[ev(a) for a in n.args])
        raise ValueError(f"élément non autorisé : {type(n).__name__}")

    return ev(node)


# ---- conversions d'unités ---------------------------------------------------
_UNITES = {
    # longueur (base m)
    "km": ("m", 1000), "m": ("m", 1), "cm": ("m", 0.01), "mm": ("m", 0.001),
    "mi": ("m", 1609.344), "miles": ("m", 1609.344), "mile": ("m", 1609.344),
    "ft": ("m", 0.3048), "pieds": ("m", 0.3048), "in": ("m", 0.0254),
    "yard": ("m", 0.9144), "nmi": ("m", 1852),
    # masse (base kg)
    "kg": ("kg", 1), "g": ("kg", 0.001), "t": ("kg", 1000),
    "tonne": ("kg", 1000), "lb": ("kg", 0.45359237), "livre": ("kg", 0.45359237),
    "oz": ("kg", 0.0283495),
    # volume (base l)
    "l": ("l", 1), "ml": ("l", 0.001), "cl": ("l", 0.01), "m3": ("l", 1000),
    "gal": ("l", 3.785411784), "gallon": ("l", 3.785411784),
    # données (base o, décimal)
    "o": ("o", 1), "ko": ("o", 1e3), "mo": ("o", 1e6), "go": ("o", 1e9),
    "to": ("o", 1e12), "kb": ("o", 1e3), "mb": ("o", 1e6), "gb": ("o", 1e9),
    # temps (base s)
    "s": ("s", 1), "min": ("s", 60), "h": ("s", 3600), "j": ("s", 86400),
    "jour": ("s", 86400), "jours": ("s", 86400), "an": ("s", 31557600),
    # noms français usuels
    "mètres": ("m", 1), "mètre": ("m", 1), "kilomètres": ("m", 1000),
    "kilomètre": ("m", 1000), "centimètres": ("m", 0.01),
    "grammes": ("kg", 0.001), "gramme": ("kg", 0.001),
    "kilogrammes": ("kg", 1), "kilogramme": ("kg", 1), "tonnes": ("kg", 1000),
    "litres": ("l", 1), "litre": ("l", 1), "millilitres": ("l", 0.001),
    "heures": ("s", 3600), "heure": ("s", 3600), "minutes": ("s", 60),
    "minute": ("s", 60), "secondes": ("s", 1), "seconde": ("s", 1),
    # vitesse (base m/s)
    "m/s": ("m/s", 1), "km/h": ("m/s", 1 / 3.6), "kmh": ("m/s", 1 / 3.6),
    "mph": ("m/s", 0.44704), "knot": ("m/s", 0.514444), "noeud": ("m/s", 0.514444),
}
_TEMP = {"c", "°c", "f", "°f", "k"}
_RE_CONV = re.compile(
    r"(-?\d+(?:[.,]\d+)?)\s*"
    r"(kilomètres|kilomètre|centimètres|mètres|mètre|millilitres|litres|litre|"
    r"grammes|gramme|kilogrammes|kilogramme|tonnes|heures|heure|minutes|minute|"
    r"secondes|seconde|km|m|cm|mm|mi|miles|mile|ft|pieds|in|yard|nmi|kg|g|"
    r"t|tonne|lb|livre|oz|l|ml|cl|m3|gal|gallon|o|ko|mo|go|to|kb|mb|gb|s|min|h|"
    r"jour|jours|an|km/h|kmh|m/s|mph|knot|noeud|°c|°f|c|f|k)\s*"
    r"(?:en|to|vers|→|->|=)\s*"
    r"(kilomètres|kilomètre|centimètres|mètres|mètre|millilitres|litres|litre|"
    r"grammes|gramme|kilogrammes|kilogramme|tonnes|heures|heure|minutes|minute|"
    r"secondes|seconde|km|m|cm|mm|mi|miles|mile|ft|pieds|in|yard|nmi|kg|g|"
    r"t|tonne|lb|livre|oz|l|ml|cl|m3|gal|gallon|o|ko|mo|go|to|kb|mb|gb|s|min|h|"
    r"jour|jours|an|km/h|kmh|m/s|mph|knot|noeud|°c|°f|c|f|k)\b", re.IGNORECASE)
_RE_CALC = re.compile(r"[\d\.\(\)\+\-\*/×÷^\s]{3,}")
_MOTS_CALC = ("calcule", "combien font", "combien fait", "résultat de",
              "resultat de", "convertis", "convertit", "convert")


def convertir(valeur, u1, u2):
    u1, u2 = u1.lower(), u2.lower()
    if u1 in _TEMP and u2 in _TEMP:
        if u1 in ("c", "°c") and u2 in ("f", "°f"):
            return valeur * 9 / 5 + 32
        if u1 in ("f", "°f") and u2 in ("c", "°c"):
            return (valeur - 32) * 5 / 9
        if u1 in ("c", "°c") and u2 == "k":
            return valeur + 273.15
        if u2 in ("c", "°c") and u1 == "k":
            return valeur - 273.15
        if u1 in ("f", "°f") and u2 == "k":
            return (valeur - 32) * 5 / 9 + 273.15
        if u2 in ("f", "°f") and u1 == "k":
            return (valeur - 273.15) * 9 / 5 + 32
        return valeur
    if u1 not in _UNITES or u2 not in _UNITES:
        raise ValueError(f"unités inconnues : {u1} → {u2}")
    b1, f1 = _UNITES[u1]
    b2, f2 = _UNITES[u2]
    if b1 != b2:
        raise ValueError(f"dimensions incompatibles : {b1} → {b2}")
    return valeur * f1 / f2


# ---- dates ------------------------------------------------------------------
_RE_DATE = re.compile(r"(\d{4}-\d{2}-\d{2}|\d{2}/\d{2}/\d{4})")


def _parse_date(s):
    for fmt in ("%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"date non reconnue : {s}")


# ---- stats sur fichier structuré -------------------------------------------
def stats_colonne(chemin, colonne=None):
    """Moyenne/min/max/écart-type d'une colonne numérique d'un CSV ou JSON."""
    path = chemin if os.path.isabs(chemin) else os.path.join(REPO, chemin)
    valeurs = []
    if path.endswith(".csv"):
        with open(path, encoding="utf-8", errors="replace") as f:
            lect = csv.DictReader(f)
            for row in lect:
                try:
                    valeurs.append(float((row.get(colonne) or "").replace(",", ".")))
                except (ValueError, TypeError, AttributeError):
                    continue
    elif path.endswith(".json") or path.endswith(".jsonl"):
        try:
            data = json.load(open(path, encoding="utf-8"))
        except Exception:
            data = [json.loads(l) for l in open(path, encoding="utf-8")
                    if l.strip()]
        if isinstance(data, dict):
            data = data.get("data") or data.get("items") or []
        for rec in data:
            if isinstance(rec, dict) and colonne in rec:
                try:
                    valeurs.append(float(rec[colonne]))
                except (ValueError, TypeError):
                    continue
    if not valeurs:
        raise ValueError(f"aucune valeur numérique (colonne {colonne})")
    n = len(valeurs)
    moy = sum(valeurs) / n
    ecart = (sum((v - moy) ** 2 for v in valeurs) / n) ** 0.5
    return {"n": n, "moyenne": round(moy, 4), "min": min(valeurs),
            "max": max(valeurs), "ecart_type": round(ecart, 4)}


# ---- registre de compétences ------------------------------------------------
def _r_skill_calcul(query):
    q = query.lower()
    if not any(m in q for m in _MOTS_CALC):
        return None
    net = (q.replace("×", "*").replace("÷", "/").replace("^", "**")
            .replace(" x ", " * ").replace(",", "."))
    m = _RE_CALC.findall(net)
    if not m:
        return None
    expr = max(m, key=len).strip()
    if not re.search(r"[\+\-\*/%]|sqrt|pow", expr):
        return None
    return {"expression": expr}


def _r_skill_conv(query):
    m = _RE_CONV.search(query)
    if not m:
        return None
    return {"valeur": float(m.group(1).replace(",", ".")),
            "de": m.group(2), "vers": m.group(3)}


def _r_skill_date(query):
    q = query.lower()
    dates = _RE_DATE.findall(query)
    if "entre" in q and len(dates) >= 2:
        return {"type": "diff", "d1": dates[0], "d2": dates[1]}
    if any(m in q for m in ("date du jour", "quel jour", "aujourd'hui",
                            "quelle date", "today")):
        return {"type": "jour"}
    if "il y a combien de jours" in q and len(dates) == 1:
        return {"type": "depuis", "d1": dates[0]}
    return None


def _run_dates(p):
    if p["type"] == "jour":
        d = date.today()
        jours = ("lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi",
                 "dimanche")
        return {"resultat": d.isoformat(), "details": jours[d.weekday()]}
    if p["type"] == "diff":
        d1, d2 = _parse_date(p["d1"]), _parse_date(p["d2"])
        return {"resultat": str(abs((d2 - d1).days)),
                "details": f"jours entre {d1} et {d2}"}
    d1 = _parse_date(p["d1"])
    return {"resultat": str((date.today() - d1).days),
            "details": f"jours écoulés depuis {d1}"}


SKILLS = [
    {"id": "calcul", "matcher": _r_skill_calcul,
     "run": lambda p: {"resultat": str(calcul(p["expression"])),
                       "expression": p["expression"]}},
    {"id": "conversion", "matcher": _r_skill_conv,
     "run": lambda p: {"resultat": str(round(convertir(p["valeur"],
                                                        p["de"], p["vers"]), 4)),
                       "conversion": f"{p['valeur']} {p['de']} → {p['vers']}"}},
    {"id": "dates", "matcher": _r_skill_date, "run": _run_dates},
]

# compétences média (GIF/image/audio déterministes) si Pillow présent
try:
    from pipeline.acquisition.tools_media import SKILLS_MEDIA
    SKILLS += SKILLS_MEDIA
except ImportError:
    pass

# compétences créatives déterministes (graphe PIL + tableau CSV), avec
# boucle d'auto-vérification — enregistrées après audio, avant page_web
try:
    from pipeline.acquisition.tools_creatifs import SKILLS_CREATIFS
    SKILLS += SKILLS_CREATIFS
except ImportError:
    pass

# compétences avancées déterministes (affiche PNG typographiée, rendu 3D
# GIF filaire/ombré, GIF de courbes analytiques) — enregistrées après
# graphe/tableau, avant page_web ; boucle d'auto-vérification + contrôles
# internes (comptage de glyphes, facettes rendues, points tracés)
try:
    from pipeline.acquisition.tools_avances import SKILLS_AVANCES
    SKILLS += SKILLS_AVANCES
except ImportError:
    pass

# compétence web (échafaudage déterministe de pages responsives)
try:
    from pipeline.acquisition.tools_web import SKILLS_WEB
    SKILLS += SKILLS_WEB
except ImportError:
    pass


def executer(query, modules_supplementaires=()):
    """Exécute TOUTES les compétences qui correspondent (déterministe).
    Retourne une liste [{id, ...résultat}]."""
    out = []
    for sk in SKILLS:
        try:
            params = sk["matcher"](query)
            if params:
                res = sk["run"](params)
                out.append({"id": sk["id"], **res})
        except (ValueError, ZeroDivisionError, OverflowError):
            continue
    for mod_path in modules_supplementaires:
        try:
            import importlib.util
            spec = importlib.util.spec_from_file_location("gen3_skill_ext",
                                                          mod_path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            for sk in getattr(mod, "SKILLS", []):
                params = sk["matcher"](query)
                if params:
                    out.append({"id": f"ext:{sk['id']}", **sk["run"](params)})
        except Exception:
            continue
    return out
