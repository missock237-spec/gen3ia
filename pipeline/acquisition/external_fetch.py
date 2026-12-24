"""Sources externes NON-IA : Wikipedia (API REST MediaWiki), DuckDuckGo
(extraction HTML), flux RSS/Atom, REST JSON générique whitelisté.

Chaque fetcher est protégé par noai_guard.assert_url_ok (aucune URL d'API IA),
un timeout court, et retourne des passages normalisés :
  {titre, url, texte, date, type}. En cas d'échec : liste d'erreurs (repli
honnête côté synthesize), jamais d'exception remontée au moteur."""
import html
import json
import re
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from pipeline.acquisition import noai_guard

UA = {"User-Agent": "gen3ia-acquisition/1.0 (assistant local; documents "
                    "non-IA uniquement)"}
_BALISE = re.compile(r"<[^>]+>")


def _get(url, timeout=8):
    noai_guard.assert_url_ok(url)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def _passage(titre, url, texte, type_, date_=""):
    texte = " ".join(_BALISE.sub(" ", html.unescape(texte or "")).split())
    if len(texte) < 60:
        return None
    return {"titre": titre[:150], "url": url, "texte": texte[:900],
            "type": type_, "date": date_}


def fetch_wikipedia(query, compteur=None, timeout=8, langues=("fr", "en")):
    """API MediaWiki (action=query) — REST, documents encyclopédiques non-IA."""
    out = []
    for lang in langues:
        if compteur is not None:
            compteur["net"] += 1
        try:
            api = (f"https://{lang}.wikipedia.org/w/api.php?action=query"
                   f"&list=search&srsearch={urllib.parse.quote(query)}"
                   f"&srlimit=3&format=json")
            data = json.loads(_get(api, timeout))
            titres = [s["title"] for s in
                      (data.get("query", {}).get("search") or [])[:2]]
        except Exception:
            continue
        for titre in titres:
            if compteur is not None:
                compteur["net"] += 1
            try:
                ex = (f"https://{lang}.wikipedia.org/w/api.php?action=query"
                      f"&prop=extracts&exintro&explaintext&format=json&titles="
                      f"{urllib.parse.quote(titre)}")
                d2 = json.loads(_get(ex, timeout))
                pages = d2.get("query", {}).get("pages", {})
                for p in pages.values():
                    extrait = p.get("extract", "")
                    url = (f"https://{lang}.wikipedia.org/wiki/"
                           + urllib.parse.quote(titre.replace(" ", "_")))
                    pc = _passage(titre, url, extrait, "wikipedia")
                    if pc:
                        out.append(pc)
            except Exception:
                continue
    return out


def fetch_duckduckgo(query, compteur=None, timeout=8, num=4):
    """Scraping HTML du endpoint /html/ de DuckDuckGo (aucune IA derrière :
    index de liens). Fragile par conception → erreurs silencieuses."""
    if compteur is not None:
        compteur["net"] += 1
    out = []
    try:
        page = _get("https://html.duckduckgo.com/html/?q="
                    + urllib.parse.quote(query), timeout)
        liens = re.findall(
            r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>',
            page, re.S)[:num]
        extraits = re.findall(
            r'class="result__snippet"[^>]*>(.*?)</a>', page, re.S)
        for i, (href, titre) in enumerate(liens):
            m = re.search(r"uddg=([^&]+)", href)
            url = urllib.parse.unquote(m.group(1)) if m else href
            if not url.startswith("http"):
                continue
            noai_guard.assert_url_ok(url)
            texte = extraits[i] if i < len(extraits) else titre
            pc = _passage(html.unescape(re.sub("<[^>]+>", "", titre)),
                          url, texte, "duckduckgo")
            if pc:
                out.append(pc)
    except Exception:
        return out
    return out


def fetch_rss(url, compteur=None, timeout=8, num=4):
    """Flux RSS/Atom (stdlib ElementTree) — titres + résumés bruts."""
    if compteur is not None:
        compteur["net"] += 1
    out = []
    try:
        noai_guard.assert_url_ok(url)
        page = _get(url, timeout)
        racine = ET.fromstring(page)
        items = (racine.findall(".//item") or
                 racine.findall(".//{http://www.w3.org/2005/Atom}entry"))
        for it in items[:num]:
            titre = (it.findtext("title") or
                     it.findtext(".//{http://www.w3.org/2005/Atom}title") or "")
            desc = (it.findtext("description") or
                    it.findtext(".//{http://www.w3.org/2005/Atom}summary") or
                    it.findtext(".//{http://www.w3.org/2005/Atom}content") or "")
            lien = (it.findtext("link") or
                    next((l.get("href") for l in
                          it.findall(".//{http://www.w3.org/2005/Atom}link")),
                         ""))
            date_ = it.findtext("pubDate") or ""
            noai_guard.assert_url_ok(lien or url)
            pc = _passage(titre, lien or url, desc, "rss", date_)
            if pc:
                out.append(pc)
    except Exception:
        return out
    return out


def fetch_rest(url, compteur=None, timeout=8):
    """REST JSON générique — uniquement des hôtes whitelistés dans la config.
    Extrait les champs textuels significatifs."""
    if compteur is not None:
        compteur["net"] += 1
    try:
        noai_guard.assert_url_ok(url)
        data = json.loads(_get(url, timeout))
    except Exception:
        return []
    morceaux = []

    def visiter(v, chemin=""):
        if isinstance(v, str) and 60 < len(v) < 900:
            morceaux.append(_passage(chemin or "REST", url, v, "rest"))
        elif isinstance(v, dict):
            for k, x in v.items():
                visiter(x, k)
        elif isinstance(v, list):
            for x in v[:20]:
                visiter(x, chemin)
    visiter(data)
    return [m for m in morceaux if m][:6]


def rechercher(query, cfg_reseau, compteur=None, filtres=None):
    """Point d'entrée : interroge TOUTES les sources autorisées de la config.
    Retourne (passages, erreurs). Filtre par sources si `filtres` fourni."""
    t = cfg_reseau.get("timeout_s", 8)
    passages, erreurs = [], []
    sources = filtres or cfg_reseau.get("sources_autorisees", [])
    if "wikipedia" in sources:
        try:
            p = fetch_wikipedia(query, compteur, t,
                                tuple(cfg_reseau.get("wikipedia_langues",
                                                     ("fr", "en"))))
            passages += p
            if not p:
                erreurs.append("wikipedia: aucun résultat")
        except Exception as e:
            erreurs.append(f"wikipedia: {type(e).__name__}")
    if "duckduckgo" in sources and cfg_reseau.get("ddg_active", True):
        try:
            p = fetch_duckduckgo(query, compteur, t)
            passages += p
            if not p:
                erreurs.append("duckduckgo: aucun résultat")
        except Exception as e:
            erreurs.append(f"duckduckgo: {type(e).__name__}")
    for flux in cfg_reseau.get("flux_rss", []):
        try:
            passages += fetch_rss(flux, compteur, t)
        except Exception as e:
            erreurs.append(f"rss: {type(e).__name__}")
    for hote in cfg_reseau.get("hosts_rest_autorises", []):
        try:
            passages += fetch_rest(hote.format(q=urllib.parse.quote(query)),
                                   compteur, t)
        except Exception as e:
            erreurs.append(f"rest: {type(e).__name__}")
    return passages, erreurs
