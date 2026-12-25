"""GEN3-UNI — Boucle ReAct à deux niveaux, 100 % DÉTERMINISTE (cycle 7).

Niveau 1 — planification : planifier(demande) découpe par RÈGLES
déterministes :
  (i)   demandes multi-ressources (« puis » / « ensuite » / « et » / virgules
        séparant des verbes d'action) ;
  (ii)  demandes multi-opérations (≥ 2 compétences distinctes détectées par le
        registre skills, ou multi-calculs ≥ 2 expressions) ;
  (iii) demande + production média (répondre ET produire).
Le LLM local 135M n'est JAMAIS le planificateur : il reste routeur/compositeur
sur le chemin court. Aucune règle ne détectant ≥ 2 étapes → [] → le chemin
court existant est conservé (latence préservée).

Niveau 2 — exécution outillée + vérification : executer_plan() exécute chaque
étape (compétences déterministes du registre / acquisition locale) puis
VÉRIFIE indépendamment : verify.verifier_production pour toute production
fichier, contre-épreuve arithmétique par une 2e MÉTHODE (sum() vs boucle
d'additions, réciproque, ordinaux calendaires) pour tout calcul. Échec →
révision (max 2 boucles : reformulation déterministe de l'étape + ré-
exécution) ; échec final → aveu explicite de l'étape, les étapes suivantes
continuent. synthese() compose la réponse finale : chaque étape citée avec
son verdict, ses preuves et la liste des échecs assumés (le contrat
d'honnêteté s'applique aux étapes)."""
import ast
import json
import math
import os
import re
import time
from datetime import date, datetime, timezone

from pipeline.acquisition import skills, verify
from pipeline.unifie import bus as bus_mod

HERE = os.path.dirname(os.path.abspath(__file__))
LOGD = os.path.join(HERE, "..", "..", "data", "logs")

# ---- détection déterministe --------------------------------------------------
# segmentation : connecteurs, point-virgule, saut de ligne, virgule HORS
# séparateur décimal (jamais entre deux chiffres : « 0,45 » reste entier)
_RE_SEGMENTATION = re.compile(r"\b(?:puis|ensuite|et)\b|;|\n|(?<!\d),(?!\d)")
_RE_VERBE_ACTION = re.compile(
    r"\b(?:calcule|calculer|convertis|convertir|convertit|trace|tracer|dessine|"
    r"dessiner|génère|genere|générer|generer|prépare|prepare|préparer|crée|cree|"
    r"créer|produis|produire|fabrique|fabriquer|écris|ecris|écrire|liste|lister|"
    r"synthétise|synthetise|explique|expliquer|résume|resume|montrer|montre|"
    r"affiche|afficher|compare|comparer|cherche|chercher|recherche|rechercher|"
    r"trouve|trouver|construis|construire)\b")
_MOTS_CALC = skills._MOTS_CALC
_RE_CALC = skills._RE_CALC
# mots-clés → type d'étape (première correspondance gagnante, ordre fixe)
_MOTS_CLES_TYPE = [
    ("calcul", r"calcule|calculer|combien font|combien fait|résultat de|"
               r"resultat de"),
    ("conversion", r"convertis|convertir|convertit|\bconvert\b"),
    ("dates", r"date du jour|quel jour|quelle date|aujourd'hui|jours entre|"
              r"il y a combien de jours"),
    ("gif", r"\bgif\b|animation"),
    ("image", r"\bimage|illustration|dessine"),
    ("audio", r"\baudio|voix|vocale"),
    ("graphe", r"graphe|graphique|courbe"),
    ("tableau", r"tableau|\bcsv\b"),
    ("page_web", r"page\s+(?:web|internet)|\bhtml\b|\bsite\b|galerie"),
]
# anaphore de valeurs (« les mêmes valeurs », « les valeurs précédentes »…)
_RE_ANAPHORE = re.compile(
    r"(?:mêmes?|memes?|ces|lesdites?|précédentes?|precedentes?|ci[- ]dessus|"
    r"d'avant|précédemment)\s+(?:valeurs?|chiffres|données?|mesures)|"
    r"(?:valeurs?|chiffres|données?)\s+(?:précédentes?|precedentes?|"
    r"ci[- ]dessus|d'avant|précédemment)", re.IGNORECASE)
# type d'étape → type de vérification verify.py (production fichier)
_TYPE_VERIF = {"graphe": "png", "image": "png", "gif": "gif",
               "tableau": "csv", "audio": "wav", "page_web": "html"}


def _fmt_v(v):
    """Nombre au format court et stable (%g, virgule décimale évitée)."""
    f = float(v)
    return ("%g" % f) if f != int(f) else str(int(f))


# ---- niveau 1 : planification par règles ------------------------------------
def _parsable(expression):
    """True si l'expression s'parse en AST (expression arithmétique valide)."""
    try:
        ast.parse(expression, mode="eval")
        return True
    except (SyntaxError, ValueError, MemoryError):
        return False


def _registre_matche(texte):
    """True si AU MOINS UNE compétence du registre détecte le texte."""
    for sk in skills.SKILLS:
        try:
            if sk["matcher"](texte):
                return True
        except Exception:
            continue
    return False


def _porteur(segment):
    """Un segment « porteur » porte un verbe d'action, un mot-clé de
    compétence ou déclenche une compétence du registre."""
    if _RE_VERBE_ACTION.search(segment.lower()):
        return True
    if any(re.search(pat, segment.lower()) for _t, pat in _MOTS_CLES_TYPE):
        return True
    return _registre_matche(segment)


def _segmenter(demande):
    """Découpe la demande en blocs : les segments non porteurs sont rattachés
    au bloc porteur précédent (suite de phrase), ou préfixés au suivant
    (amorce) — une demande ordinaire avec « et » reste donc un seul bloc."""
    morceaux = [m.strip(" \t.;!?«»\"'") for m in
                _RE_SEGMENTATION.split(demande)]
    morceaux = [m for m in morceaux if m]
    porteurs = [_porteur(m) for m in morceaux]
    blocs, i = [], 0
    while i < len(morceaux):
        if porteurs[i]:
            blocs.append(morceaux[i])
            i += 1
            continue
        amas = [morceaux[i]]
        i += 1
        while i < len(morceaux) and not porteurs[i]:
            amas.append(morceaux[i])
            i += 1
        texte_amas = " ".join(amas)
        if blocs:
            blocs[-1] += " " + texte_amas
        elif i < len(morceaux):
            morceaux[i] = texte_amas + " " + morceaux[i]
        else:
            blocs.append(texte_amas)
    return blocs


def _type_de_bloc(bloc):
    """Type d'étape d'un bloc : première correspondance de la table de
    mots-clés (ordre fixe), sinon étape de connaissance (question)."""
    bas = bloc.lower()
    for mot, pat in _MOTS_CLES_TYPE:
        if re.search(pat, bas):
            return mot
    return "connaissance"


def _expressions_calcul(texte):
    """Expressions arithmétiques détectées (normalisées × ÷ ^ ,) — plusieurs
    calculs collés sont ré-assemblés token à token (parse glouton)."""
    q = (texte.lower().replace("×", "*").replace("÷", "/")
         .replace("^", "**").replace(",", "."))
    if not any(m in q for m in _MOTS_CALC):
        return []
    exprs = []
    for span in _RE_CALC.findall(q):
        span = span.strip()
        if not re.search(r"[\+\-\*/%]|sqrt|pow", span):
            continue
        if _parsable(span):
            exprs.append(span)
            continue
        courant = ""
        for tok in span.split():
            essai = f"{courant} {tok}".strip()
            if courant and not _parsable(essai):
                if _parsable(courant):
                    exprs.append(courant)
                courant = tok
            else:
                courant = essai
        if courant and _parsable(courant):
            exprs.append(courant)
    return exprs


def _operations_registre(texte):
    """Identifiants des compétences du registre qui détectent le texte."""
    ids = []
    for sk in skills.SKILLS:
        try:
            if sk["matcher"](texte):
                ids.append(sk["id"])
        except Exception:
            continue
    return ids


def planifier(demande, contexte=None):
    """Plan déterministe : liste d'étapes {id, description, type} ou [] si
    aucune règle ne détecte ≥ 2 étapes (chemin court, latence préservée).
    contexte (dict de session) est accepté pour compatibilité mais la
    détection ne dépend QUE de la demande (règles pures)."""
    etapes = []
    for bloc in _segmenter(demande):
        type_b = _type_de_bloc(bloc)
        if type_b == "calcul":
            exprs = _expressions_calcul(bloc)
            if len(exprs) >= 2:  # multi-calculs dans un même bloc
                etapes += [{"id": f"e{len(etapes) + i + 1}",
                            "description": f"Calcule {e}", "type": "calcul"}
                           for i, e in enumerate(exprs)]
                continue
        etapes.append({"id": f"e{len(etapes) + 1}", "description": bloc,
                       "type": type_b})
    if len(etapes) >= 2:  # règle (i) + (iii) : multi-ressources
        return etapes
    # règle (ii) : ≥ 2 opérations distinctes détectées par le registre skills
    ops = _operations_registre(demande)
    if len(ops) >= 2:
        return [{"id": f"e{i + 1}", "description": demande.strip(),
                 "type": t} for i, t in enumerate(ops)]
    # règle (ii-bis) : multi-calculs (≥ 2 expressions) sur demande d'un bloc
    exprs = _expressions_calcul(demande)
    if len(exprs) >= 2:
        return [{"id": f"e{i + 1}", "description": f"Calcule {e}",
                 "type": "calcul"} for i, e in enumerate(exprs)]
    return []


def resoudre_anaphore(demande, valeurs):
    """Ajoute les valeurs du contexte à la demande si elle référence
    anaphoriquement « les valeurs précédentes / les mêmes valeurs » (les
    valeurs restent visibles et citées — aucune valeur cachée)."""
    if valeurs and _RE_ANAPHORE.search(demande):
        return demande.rstrip(" .!?") + " " + " ".join(_fmt_v(v)
                                                       for v in valeurs)
    return demande


# ---- contre-épreuves (2e méthode d'évaluation indépendante) ------------------
def _contre_epreuve_calcul(expression):
    """RE-CALCUL par une 2e méthode : + → sum(), − → addition du négatif,
    * → boucle d'additions (entiers) sinon math.prod, / → produit par
    l'inverse, ** → multiplications successives (exposant entier), sqrt →
    x**0.5, pi → 4·arctan(1). Lève ValueError si non couvert."""
    arbre = ast.parse(expression.strip(), mode="eval")

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return float(n.value)
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.USub):
            return -ev(n.operand)
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.UAdd):
            return ev(n.operand)
        if isinstance(n, ast.Name):
            if n.id == "pi":
                return 4.0 * math.atan(1.0)
            if n.id == "e":
                return math.exp(1.0)
            raise ValueError(f"constante non couverte : {n.id}")
        if isinstance(n, ast.BinOp):
            x, y = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Add):
                return sum([x, y])
            if isinstance(n.op, ast.Sub):
                return sum([x, -y])
            if isinstance(n.op, ast.Mult):
                if y.is_integer() and abs(y) <= 10000:
                    acc = 0.0
                    for _ in range(int(abs(y))):
                        acc += x
                    return -acc if y < 0 else acc
                if x.is_integer() and abs(x) <= 10000:
                    acc = 0.0
                    for _ in range(int(abs(x))):
                        acc += y
                    return -acc if x < 0 else acc
                return math.prod([x, y])
            if isinstance(n.op, ast.Div):
                return x * (1.0 / y)
            if isinstance(n.op, ast.FloorDiv):
                return math.floor(x / y)
            if isinstance(n.op, ast.Mod):
                return x - y * math.floor(x / y)
            if isinstance(n.op, ast.Pow):
                if y.is_integer() and 0 <= y <= 4096:
                    acc = 1.0
                    for _ in range(int(y)):
                        acc *= x
                    return acc
                if x > 0:
                    return math.exp(y * math.log(x))
                return x ** y
            raise ValueError("opérateur non couvert")
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name):
            args = [ev(a) for a in n.args]
            f = n.func.id
            if f == "sqrt":
                return args[0] ** 0.5
            if f == "abs":
                return abs(args[0])
            if f == "round":
                return round(args[0], int(args[1])) if len(args) > 1 \
                    else round(args[0])
            if f in ("min", "max"):
                return (min if f == "min" else max)(args)
            if f in ("floor", "ceil", "exp", "log10", "sin", "cos", "tan"):
                return getattr(math, f)(args[0])
            if f == "log":
                return math.log(args[0], args[1]) if len(args) > 1 \
                    else math.log(args[0])
            raise ValueError(f"fonction non couverte : {f}")
        raise ValueError(f"élément non couvert : {type(n).__name__}")

    return ev(arbre)


def _proche(a, b, tol_rel=1e-9):
    """Comparaison flottante avec tolérance relative (méthodes distinctes)."""
    return abs(a - b) <= max(1e-9, tol_rel * max(abs(a), abs(b)))


def _contre_epreuve_conversion(valeur, de, vers):
    """2e méthode : aller-retour d'unités (convertir(convertir(v)) ≈ v)."""
    aller = skills.convertir(valeur, de, vers)
    retour = skills.convertir(aller, vers, de)
    ok = abs(retour - valeur) <= max(1e-6, abs(valeur) * 1e-4)
    return ok, {"méthode": "aller-retour d'unités (identité ≈ 1)",
                "retour": round(retour, 6)}


def _contre_epreuve_dates(params, res):
    """2e méthode : ordinaux calendaires (toordinal) au lieu de timedelta,
    isoweekday−1 au lieu de weekday."""
    import datetime as _dt
    t = params.get("type")
    if t == "diff":
        d1 = skills._parse_date(params["d1"])
        d2 = skills._parse_date(params["d2"])
        v2 = abs(d2.toordinal() - d1.toordinal())
        ok = _proche(float(res["resultat"]), float(v2), 0.0)
        return ok, {"méthode": "différence d'ordinaux calendaires",
                    "valeur_2": v2}
    if t == "depuis":
        d1 = skills._parse_date(params["d1"])
        today = _dt.date.today()
        v2 = today.toordinal() - d1.toordinal()
        ok = _proche(float(res["resultat"]), float(v2), 0.0)
        return ok, {"méthode": "différence d'ordinaux calendaires",
                    "valeur_2": v2}
    jour = _dt.date.fromisoformat(res["resultat"])
    noms = ("lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi",
            "dimanche")
    ok = (jour.weekday() == jour.isoweekday() - 1
          and noms[jour.weekday()] == res.get("details"))
    return ok, {"méthode": "isoweekday−1 vs weekday + nom du jour",
                "valeur_2": noms[jour.weekday()]}


# ---- vérification d'étape -----------------------------------------------------
def _verifier_html(chemin):
    """Contrôle indépendant d'une page HTML (verify.py ne couvre pas ce
    type) : re-lecture intégrale, taille, marqueurs structurels."""
    try:
        contenu = open(chemin, encoding="utf-8", errors="replace").read()
    except Exception as e:
        return False, {"motif": f"re-lecture impossible : {type(e).__name__}",
                       "contrôle": "re-lecture HTML"}
    if len(contenu) < 500:
        return False, {"motif": f"page trop courte ({len(contenu)} o)",
                       "contrôle": "re-lecture HTML + taille"}
    bas = contenu.lower()
    manquants = [m for m in ("<!doctype", "<html", "<head", "<body",
                             "<script") if m not in bas]
    if manquants:
        return False, {"motif": f"marqueurs structurels absents : {manquants}",
                       "contrôle": "re-lecture HTML + marqueurs"}
    return True, {"octets": len(contenu),
                  "contrôle": "re-lecture HTML + taille > 500 o + marqueurs "
                              "(doctype/html/head/body/script)"}


def _verifier_etape(type_, res, params):
    """Vérification INDÉPENDANTE du résultat d'une étape exécutée.
    Retourne (ok, dict contrôle)."""
    if type_ == "calcul":
        try:
            v1 = float(res["resultat"])
            v2 = _contre_epreuve_calcul(res["expression"])
        except (ValueError, KeyError, ZeroDivisionError, OverflowError) as e:
            return False, {"motif": f"contre-épreuve impossible : {e}",
                           "contrôle": "2e méthode d'évaluation"}
        ok = _proche(v1, v2)
        return ok, {"valeur": v1, "contre_epreuve": v2,
                    "méthode": "2e évaluation indépendante (sum()/boucle/"
                               "réciproque)", "contrôle": "calcul recalculé "
                               "par une méthode distincte"}
    if type_ == "conversion":
        try:
            v = float(params["valeur"])
            publie = float(res["resultat"])
            attendu = skills.convertir(v, params["de"], params["vers"])
        except (ValueError, KeyError) as e:
            return False, {"motif": f"contre-épreuve impossible : {e}",
                           "contrôle": "aller-retour d'unités"}
        ok_pub = _proche(publie, attendu, 1e-6)
        ok_ar, info = _contre_epreuve_conversion(v, params["de"],
                                                 params["vers"])
        return (ok_pub and ok_ar), {**info, "publié": publie,
                                    "contrôle": "recalcul direct + "
                                                "aller-retour d'unités"}
    if type_ == "dates":
        try:
            return _contre_epreuve_dates(params, res)
        except (ValueError, KeyError) as e:
            return False, {"motif": f"contre-épreuve impossible : {e}",
                           "contrôle": "2e méthode calendaire"}
    tv = _TYPE_VERIF.get(type_)
    if not tv:
        return False, {"motif": f"type d'étape sans vérification : {type_}",
                       "contrôle": "aucun"}
    chemin = res.get("chemin") or ""
    if not chemin or not os.path.exists(chemin):
        return False, {"motif": "aucun fichier produit (production rejetée "
                                "en amont)", "contrôle": "existence fichier"}
    attendu = len(params["valeurs"]) if type_ == "tableau" \
        and params.get("valeurs") else None
    if tv == "html":
        ok, info = _verifier_html(chemin)
    else:
        ok, info = verify.verifier_production(chemin, tv, attendu)
    return ok, info


# ---- exécution d'une étape ----------------------------------------------------
def _skill_par_id(ident):
    for sk in skills.SKILLS:
        if sk["id"] == ident:
            return sk
    return None


def _executer_connaissance(desc, ctx):
    """Étape de connaissance : acquisition locale déterministe (lacune →
    outils → cache → docs → sources non-IA) + synthèse citée ou aveu."""
    from pipeline.adc import intent
    from pipeline.acquisition import engine as acq_engine
    cfg = ctx.get("cfg") or bus_mod.load_config()
    a = intent.analyze(desc)
    a["requete"] = desc
    try:
        acq = acq_engine.enrichir(desc, a, list(ctx.get("chunks_bus") or []),
                                  online=bool(ctx.get("online")))
    except Exception as e:
        return {"verdict": "ÉCHEC",
                "motif": f"acquisition impossible : {type(e).__name__}",
                "resultat": "", "chunks": [], "preuve": {}}
    synth = acq["synthese"]
    honnete = "Incertitude" in synth
    return {"verdict": "PASS" if synth.strip() else "ÉCHEC",
            "resultat": synth[:300] + ("…" if len(synth) > 300 else ""),
            "synthese": synth, "chunks": acq["chunks"],
            "aveu_incertitude": honnete,
            "motif": "" if synth.strip() else "synthèse vide",
            "preuve": {"outils": [r.get("id") for r in acq["outils"]],
                       "chunks_acquis": len(acq["chunks"]),
                       "sources_citees": len(re.findall(r"\[S\d+\]|\[Outil:",
                                                        synth))}}


def _executer_etape(type_, desc, ctx):
    """Exécute UNE étape tentée : compétence du registre (outils) ou
    acquisition (connaissance). Met à jour ctx["valeurs"] avec les valeurs
    extraites (flux de données entre étapes, même si la vérification échoue
    ensuite : les valeurs de la demande restent des faits)."""
    if type_ == "connaissance":
        return _executer_connaissance(desc, ctx)
    sk = _skill_par_id(type_)
    if sk is None:
        return {"verdict": "ÉCHEC",
                "motif": f"compétence « {type_} » absente du registre",
                "resultat": "", "preuve": {}}
    try:
        params = sk["matcher"](desc)
    except Exception:
        params = None
    if not params:
        return {"verdict": "ÉCHEC",
                "motif": "paramètres non extractibles par le registre "
                         "déterministe (valeurs manquantes ?)",
                "resultat": "", "preuve": {}}
    if isinstance(params, dict) and params.get("valeurs"):
        ctx["valeurs"] = [float(v) for v in params["valeurs"]]
    try:
        res = sk["run"](params)
    except Exception as e:
        return {"verdict": "ÉCHEC",
                "motif": f"exception d'exécution : {type(e).__name__}",
                "resultat": "", "preuve": {}, "res": None}
    ok, controle = _verifier_etape(type_, res, params)
    chemin = res.get("chemin") or ""
    lisible = res.get("resultat") or (f"{type_} → {chemin}" if chemin else "")
    if type_ == "calcul" and "resultat" in res:
        try:
            lisible = f"{_fmt_v(float(res['resultat']))} (expression " \
                      f"{res['expression']})"
        except (ValueError, KeyError):
            pass
    elif type_ == "conversion" and "resultat" in res:
        try:
            lisible = f"{_fmt_v(float(res['resultat']))} ({res.get('conversion', '')})"
        except ValueError:
            pass
    elif type_ == "dates":
        lisible = f"{res.get('resultat', '')} ({res.get('details', '')})"
    if isinstance(res.get("valeurs"), list) and res.get("valeurs"):
        lisible += " ; valeurs " + ", ".join(_fmt_v(v) for v in res["valeurs"])
    return {"verdict": "PASS" if ok else "ÉCHEC",
            "motif": "" if ok else str(controle.get("motif",
                                        contrôle_str(controle))),
            "resultat": lisible, "chemin": chemin,
            "verification": controle, "res": dict(res) if res else None,
            "preuve": {"chemin": chemin, "contrôle": controle}}


def contrôle_str(controle):
    """Résumé lisible d'un dict de contrôle (pour motifs d'échec)."""
    parties = [f"{k}={v}" for k, v in controle.items()
               if k not in ("contrôle",)][:3]
    return " ; ".join(parties) or "contrôle indisponible"


def _reformuler(desc, type_, valeurs, tentative):
    """Reformulation DÉTERMINISTE d'une étape en échec :
    tentative 1 → résolution anaphorique (« les mêmes valeurs » → valeurs du
    contexte) si la description ne porte pas déjà ≥ 2 nombres, sinon
    ré-exécution à l'identique ;
    tentative 2 → forme canonique minimale par type (paramètres sûrs)."""
    if tentative <= 1:
        besoin = type_ in ("graphe", "tableau", "gif") \
            or _RE_ANAPHORE.search(desc)
        if valeurs and besoin and len(re.findall(r"\d+(?:[.,]\d+)?", desc)) < 2:
            return desc.rstrip(" .!?") + " " + " ".join(_fmt_v(v)
                                                        for v in valeurs)
        return desc
    if type_ == "connaissance":
        from pipeline.adc import intent
        mots = intent.keywords(desc)
        return " ".join(mots[:6]) if mots else desc
    if type_ in ("graphe", "tableau", "gif") and len(valeurs) >= 2:
        verbe = {"graphe": "Trace un graphe avec les valeurs",
                 "tableau": "Prépare un tableau CSV avec les valeurs",
                 "gif": "Crée un GIF animé avec les valeurs"}[type_]
        return f"{verbe} " + " ".join(_fmt_v(v) for v in valeurs)
    if type_ == "calcul":
        exprs = _expressions_calcul(desc)
        return f"Calcule {exprs[0]}" if exprs else desc
    return desc


# ---- niveau 2 : exécution du plan --------------------------------------------
def executer_plan(etapes, contexte_bus=None):
    """Exécute le plan étape par étape avec vérification indépendante et
    révisions (max 2 boucles par étape). Échec final → aveu explicite, les
    étapes suivantes continuent. Retourne un résultat structuré."""
    ctx = dict(contexte_bus or {})
    cfg = ctx.get("cfg") or bus_mod.load_config()
    max_rev = int(cfg.get("react", {}).get("max_revisions", 2))
    ctx.setdefault("valeurs", [])
    t0 = time.time()
    etapes_res, fichiers, chunks, outils = [], [], [], []
    nb_pass, revisions_total = 0, 0
    for etape in etapes:
        t1 = time.time()
        type_, desc = etape["type"], etape["description"]
        info, revisions, desc_eff = {"motif": "non exécutée"}, 0, desc
        for tentative in range(1 + max_rev):
            desc_eff = desc if tentative == 0 else _reformuler(
                desc, type_, ctx.get("valeurs") or [], tentative)
            if desc_eff is None:
                info = {"verdict": "ÉCHEC",
                        "motif": "aucune reformulation possible",
                        "resultat": "", "preuve": {}}
                revisions = tentative
                break
            try:
                info = _executer_etape(type_, desc_eff, ctx)
            except Exception as e:  # l'étape ne doit jamais casser le plan
                info = {"verdict": "ÉCHEC",
                        "motif": f"exception : {type(e).__name__}: {e}",
                        "resultat": "", "preuve": {}}
            revisions = tentative
            if info.get("verdict") == "PASS":
                break
        if info.get("verdict") == "PASS":
            nb_pass += 1
        else:
            # échec final : production fichier jetée (jamais annoncée)
            chemin = info.get("chemin") or ""
            if type_ in _TYPE_VERIF and chemin and os.path.exists(chemin):
                os.remove(chemin)
                info["motif"] = (info.get("motif", "") +
                                 " ; production jetée (aucun fichier "
                                 "invalide annoncé)").strip(" ;")
        revisions_total += revisions
        aveu = None
        if info.get("verdict") != "PASS":
            aveu = (f"étape {etape['id']} [{type_}] « {desc} » : échec "
                    f"après {revisions} révision(s) — "
                    f"{info.get('motif', 'motif inconnu')}. gen3 n'annonce "
                    f"aucun résultat non vérifié pour cette étape.")
        etapes_res.append({
            "id": etape["id"], "description": desc, "type": type_,
            "description_eff": desc_eff,
            "verdict": info.get("verdict", "ÉCHEC"),
            "resultat": info.get("resultat", ""),
            "preuve": info.get("preuve", {}),
            "revisions": revisions, "aveu": aveu,
            "aveu_incertitude": bool(info.get("aveu_incertitude")),
            "duree_s": round(time.time() - t1, 2)})
        # flux de données : valeurs extraites → contexte des étapes suivantes
        if info.get("verdict") == "PASS":
            res = info.get("res") or {}
            if isinstance(res.get("valeurs"), list) and res["valeurs"]:
                ctx["valeurs"] = [float(v) for v in res["valeurs"]]
        # chunks compatibles KnowledgeBus (canal « outil ») + outils bruts
        if type_ != "connaissance":
            res = info.get("res") or {}
            outils.append({"id": type_, **res})
            det = (f" (contrôle : {info['verification'].get('contrôle', '')})"
                   if info.get("verdict") == "PASS" and
                   isinstance(info.get("verification"), dict) else "")
            echec = (f" — ÉCHEC ASSUMÉ : {info.get('motif', '')}"
                     if info.get("verdict") != "PASS" else "")
            chunks.append({"texte": f"RÉSULTAT D'OUTIL ({type_}): "
                                    f"{info.get('resultat', '')}{det}{echec}",
                           "canal": "outil", "priorite": 6,
                           "source": f"O:{type_}", "url": "",
                           "licence": "interne", "date": "", "type": "outil",
                           "couverture": 1.0})
            if info.get("verdict") == "PASS" and info.get("chemin"):
                fichiers.append(info["chemin"])
        else:
            chunks += info.get("chunks") or []
    nb_echecs = len(etapes_res) - nb_pass
    return {"etapes": etapes_res, "fichiers": fichiers, "outils": outils,
            "chunks": chunks, "nb_pass": nb_pass, "nb_echecs": nb_echecs,
            "revisions_total": revisions_total,
            "verdict_global": "PASS" if nb_echecs == 0
            else ("PARTIEL" if nb_pass else "ÉCHEC"),
            "duree_s": round(time.time() - t0, 2)}


# ---- synthèse finale -----------------------------------------------------------
def synthese(resultat):
    """Réponse finale : chaque étape citée avec son verdict + les preuves +
    la liste des échecs assumés (contrat d'honnêteté étendu aux étapes)."""
    etapes = resultat["etapes"]
    n = len(etapes)
    lignes = [f"Réponse planifiée (boucle ReAct déterministe — {n} étapes "
              f"exécutées et vérifiées) :", ""]
    for i, e in enumerate(etapes, 1):
        lignes.append(f"Étape {i}/{n} [{e['type']}] « {e['description']} » "
                      f"— {e['verdict']}")
        if e.get("resultat"):
            lignes.append(f"  résultat : {e['resultat']}")
        preuve = e.get("preuve") or {}
        det = []
        controle = preuve.get("contrôle") or (
            (e.get("preuve") or {}).get("contrôle"))
        if isinstance(preuve.get("contrôle"), dict):
            det.append(f"preuve : {preuve['contrôle'].get('contrôle', '')}")
        elif controle:
            det.append(f"preuve : {controle}")
        if e["revisions"]:
            det.append(f"révisions : {e['revisions']} (reformulation "
                       f"déterministe puis ré-exécution)")
        if e.get("aveu_incertitude"):
            det.append("aveu d'incertitude assumé (aucune invention)")
        if det:
            lignes.append("  " + " · ".join(det))
    if resultat.get("fichiers"):
        lignes.append("")
        lignes.append("Fichiers produits et vérifiés indépendamment : "
                      + ", ".join(resultat["fichiers"]))
    echecs = [e for e in etapes if e["verdict"] != "PASS"]
    lignes.append("")
    if echecs:
        lignes.append("Échecs assumés (contrat d'honnêteté — aucune étape "
                      "défaillante n'est annoncée comme réussie) :")
        for e in echecs:
            lignes.append(f"- {e['aveu']}")
    else:
        lignes.append(f"Aucun échec à déclarer : les {n} étapes sont "
                      f"vérifiées (preuves ci-dessus).")
    return "\n".join(lignes)


# ---- intégration orchestrateur -------------------------------------------------
def resultat_orchestrateur(requete, res, reponse, duree_s, cfg, online=True):
    """Construit le dict de retour compatible orchestrator.repondre (mêmes
    clés que le chemin court : reponse/qualite/trace_path/stats/chunks/
    acquisition/duree_s) + écrit la trace JSON de la boucle ReAct."""
    stats = {"docs_indexes": 0, "conflits": [],
             "par_canal": {"outil": sum(1 for c in res["chunks"]
                                        if c["canal"] == "outil")},
             "react": True}
    qualite = {"verdict": "ok" if res["nb_echecs"] == 0 else "echecs_assumes",
               "checks": {"etapes": len(res["etapes"]),
                          "pass": res["nb_pass"], "echecs": res["nb_echecs"],
                          "revisions": res["revisions_total"],
                          "react": True}}
    acq = {"react": True, "outils": res["outils"],
           "compteur": {"skills": len(res["outils"]), "net": 0,
                        "cache_hits": 0, "stores": 0, "docs_indexes": 0,
                        "docs_hits": 0},
           "lacune": {"lacune": False, "motif": "plan ReAct outillé"},
           "actions": [{"action": "react", "etapes": len(res["etapes"]),
                        "pass": res["nb_pass"], "echecs": res["nb_echecs"]}],
           "erreurs": [], "synthese": reponse}
    trace = {"architecture": "GEN3-UNI-REACT", "requete": requete,
             "ts": datetime.now(timezone.utc).isoformat(),
             "etapes": res["etapes"], "verdict_global": res["verdict_global"],
             "fichiers": res["fichiers"], "revisions_total":
                 res["revisions_total"], "duree_s": duree_s,
             "reponse": reponse}
    os.makedirs(LOGD, exist_ok=True)
    horodatage = datetime.now().strftime("%Y%m%d_%H%M%S")
    path = os.path.join(LOGD, f"uni_react_{horodatage}.json")
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(trace, f, ensure_ascii=False, indent=2)
    except OSError:
        path = ""
    return {"reponse": reponse, "brute": reponse, "qualite": qualite,
            "trace_path": path, "stats": stats, "chunks": res["chunks"],
            "acquisition": acq, "duree_s": duree_s, "react": res}
