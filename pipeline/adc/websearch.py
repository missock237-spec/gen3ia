"""ADC 3/6 — Recherche web temps réel.

Adaptateur prioritaire : CLI `z-ai` (fonction web_search) si disponible,
sinon `ddgs` (DuckDuckGo). Normalisation : {titre, url, extrait}."""
import json
import shutil
import subprocess


def _zai(query, num, timeout):
    proc = subprocess.run(
        ["z-ai", "function", "-n", "web_search",
         "-a", json.dumps({"query": query, "num": num})],
        capture_output=True, text=True, timeout=timeout)
    out = proc.stdout.strip()
    i = min((j for j in (out.find("["), out.find("{")) if j >= 0),
            default=-1)
    if i < 0:
        raise ValueError("aucun JSON dans la sortie z-ai")
    data, _ = json.JSONDecoder().raw_decode(out[i:])
    items = data if isinstance(data, list) else (data.get("results")
                                                 or data.get("data") or [])
    res = []
    for it in items:
        if isinstance(it, dict):
            res.append({
                "titre": it.get("title") or it.get("name") or "",
                "url": it.get("url") or it.get("link") or "",
                "extrait": (it.get("snippet") or it.get("content")
                            or it.get("description") or "")[:400],
                "date": it.get("date") or "",
            })
    return [r for r in res if r["url"]]


def _ddgs(query, num):
    from ddgs import DDGS
    out = []
    with DDGS() as d:
        for r in d.text(query, max_results=num):
            out.append({"titre": r.get("title", ""), "url": r.get("href", ""),
                        "extrait": (r.get("body") or "")[:400]})
    return [r for r in out if r["url"]]


def search(query, num=4, timeout=30):
    """Retourne jusqu'à `num` résultats {titre, url, extrait} ; [] si échec."""
    try:
        if shutil.which("z-ai"):
            return _zai(query, num, timeout)[:num]
    except Exception as e:
        print(f"[websearch] adapter z-ai échec: {repr(e)[:120]}", flush=True)
    try:
        return _ddgs(query, num)[:num]
    except Exception as e:
        print(f"[websearch] adapter ddgs échec: {repr(e)[:120]}", flush=True)
    return []
