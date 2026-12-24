"""Extraction et synthèse 100 % locales : classement des passages,
extraction des phrases clés (règles : recouvrement de mots-clés, présence de
chiffres, position), composition du bloc de connaissances au format natif de
gen3 avec citations explicites, ou aveu d'incertitude (aucune source fiable).

Aucun modèle, aucune API : uniquement des règles de scoring déterministes."""
import re

_WORD = re.compile(r"[a-zà-ÿ0-9]{3,}")
_SPLIT = re.compile(r"(?<=[.!?])\s+")
_PRIO_TYPE = {"wikipedia": 3, "doc_local": 2, "rss": 2, "rest": 2,
              "duckduckgo": 1, "cache": 2}


def _phrases(texte):
    return [p.strip() for p in _SPLIT.split(texte) if 40 < len(p.strip()) < 400]


def score_phrase(phrase, kws, veut_chiffres):
    pl = phrase.lower()
    mots = set(_WORD.findall(pl))
    recouv = sum(1 for kw in kws if kw in pl) / max(len(kws), 1)
    s = recouv * 2.0
    if veut_chiffres and _RE_CHIFFRE.search(phrase):
        s += 0.4
    if 80 < len(phrase) < 280:
        s += 0.15
    return s, recouv


_RE_CHIFFRE = re.compile(r"\d")


def classer(passages, kws, veut_chiffres=False):
    """Trie les passages : couverture des mots-clés, priorité du type."""
    def sc(p):
        t = p.get("texte", "").lower()
        couv = sum(1 for kw in kws if kw in t) / max(len(kws), 1)
        return (couv + 0.05 * _PRIO_TYPE.get(p.get("type", ""), 0))
    return sorted(passages, key=sc, reverse=True)


def extraire_phrases(passages, kws, veut_chiffres=False, n_max=8):
    """Meilleures phrases toutes sources confondues, avec leur passage."""
    paires = []
    for p in classer(passages, kws, veut_chiffres)[:6]:
        for ph in _phrases(p.get("texte", ""))[:10]:
            s, recouv = score_phrase(ph, kws, veut_chiffres)
            if recouv > 0:
                paires.append((s, ph, p))
    paires.sort(key=lambda x: -x[0])
    return [(ph, p) for _s, ph, p in paires[:n_max]]


def composer_chunks(passages, kws, cfg, max_chunks=6):
    """Transforme les passages retenus en chunks au format du KnowledgeBus."""
    seuils = cfg.get("seuils", {})
    max_c = min(max_chunks, seuils.get("max_chunks_exterieurs", 6))
    pref = {"outil": "O", "web_ext": "X", "doc_local": "L", "cache": "C"}
    chunks = []
    for p in classer(passages, kws)[:max_c]:
        t = p["texte"].lower()
        couv = sum(1 for kw in kws if kw in t) / max(len(kws), 1)
        chunks.append({
            "texte": " ".join(p["texte"].split())[:420],
            "canal": p.get("canal", "web_ext"),
            "priorite": p.get("priorite", 2),
            "source": f"{pref.get(p.get('canal', 'web_ext'), 'X')}"
                      f"{len(chunks) + 1}: {p.get('titre', p.get('source', ''))}"[:60],
            "url": p.get("url", ""),
            "licence": p.get("licence", "snippet public"),
            "date": p.get("date", ""),
            "type": p.get("type", "web_ext"),
            "couverture": round(couv, 2),
        })
    return chunks


def composer(reponse_outil, phrases, tentatives_echouees, online, requete):
    """Texte de synthèse locale au format natif gen3 :
    - outils d'abord (résultats exacts),
    - phrases clés citées [S1]..[Sn] avec source et date,
    - si rien : aveu d'incertitude explicite (jamais d'invention)."""
    lignes = []
    if reponse_outil:
        for r in reponse_outil:
            det = f" ({r['details']})" if r.get("details") else ""
            lignes.append(f"[Outil:{r['id']}] Résultat exact : "
                          f"{r['resultat']}{det}")
    for i, (ph, p) in enumerate(phrases, 1):
        src = p.get("titre") or p.get("source") or p.get("type")
        date_ = f" — {p['date']}" if p.get("date") else ""
        url = f" — {p['url']}" if p.get("url") else ""
        lignes.append(f"[S{i}] {ph} (source : {src}{date_}{url})")
    if not lignes:
        motif = ("recherche externe tentée mais aucune source fiable "
                 "retrouvée" if online and tentatives_echouees else
                 "mode hors-ligne : sources externes indisponibles"
                 if not online else "aucune connaissance trouvée")
        detail = (f" Sources tentées : {', '.join(sorted(set(tentatives_echouees)))}"
                  if tentatives_echouees else "")
        lignes.append(f"Incertitude : gen3 n'a pas trouvé de source fiable "
                      f"pour « {requete[:120]} » ({motif}).{detail} "
                      f"Aucune réponse n'est inventée.")
    return "\n".join(lignes)
