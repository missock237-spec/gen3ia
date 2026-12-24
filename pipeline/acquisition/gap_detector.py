"""Détecteur de lacune AVANT génération — purement local et déterministe.

Signaux combinés :
  1. couverture des mots-clés de l'intention dans les chunks locaux (BM25
     déjà faits par le bus ; on mesure la couverture par chunk)
  2. taux de mots-clés inconnus (absents de tout chunk local)
  3. règles d'intention : besoin d'un outil (calcul/conversion/date) détecté
     par les mêmes matchers que skills.py ; besoin de fraîcheur (actualité).

Verdict : {"lacune": bool, "raisons": [...], "besoin_outil": bool,
           "besoin_web": bool, "couverture_max": float, "taux_inconnu": float}
Seuils configurables (config.json → seuils)."""
import re

from pipeline.acquisition import skills as skills_mod

_RE_CHIFFRE_Q = re.compile(r"\d")
_MOTS_FRAICHEUR = ("dernier", "dernière", "dernières", "récent", "récente",
                   "2025", "2026", "actualité", "aujourd'hui", "news",
                   "latest", "tendance")


def analyser(a, chunks_locaux, cfg):
    seuils = cfg.get("seuils", {})
    couv_min = seuils.get("couverture_min", 0.5)
    taux_max = seuils.get("taux_inconnu_max", 0.5)
    kws = a.get("mots_cles", [])
    requete = a.get("requete", "")

    couverture_max = 0.0
    couverts = set()
    for c in chunks_locaux:
        t = c.get("texte", "").lower()
        couv = sum(1 for kw in kws if kw in t) / max(len(kws), 1)
        couverture_max = max(couverture_max, couv)
        couverts |= {kw for kw in kws if kw in t}
    taux_inconnu = 1 - len(couverts) / max(len(kws), 1)

    params_outil = any(sk["matcher"](requete) is not None
                       for sk in skills_mod.SKILLS)
    besoin_web = any(m in requete.lower() for m in _MOTS_FRAICHEUR)

    raisons = []
    if not chunks_locaux:
        raisons.append("aucun chunk local trouvé")
    if couverture_max < couv_min:
        raisons.append(f"couverture locale {couverture_max:.2f} < "
                       f"{couv_min}")
    if taux_inconnu > taux_max:
        raisons.append(f"taux de mots-clés inconnus {taux_inconnu:.2f} > "
                       f"{taux_max}")
    if besoin_web:
        raisons.append("intention de fraîcheur (actualité/récent)")

    lacune = bool(raisons) and not (couverture_max >= couv_min
                                    and taux_inconnu <= taux_max)
    # une intention de fraîcheur force la recherche web même si couvert localement
    return {"lacune": lacune or besoin_web,
            "besoin_outil": params_outil,
            "besoin_web": besoin_web,
            "couverture_max": round(couverture_max, 2),
            "taux_inconnu": round(taux_inconnu, 2),
            "raisons": raisons or ["couverture locale suffisante"]}
