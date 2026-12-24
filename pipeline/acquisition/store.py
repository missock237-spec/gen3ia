"""Cache / apprentissage contrôlé — SQLite, avec filet de qualité à l'écriture.

Règles d'enregistrement (aucun contenu non vérifié n'entre) :
  - seule une source AUTORISÉE (wikipedia/rss/rest whitelistés) est stockée ;
  - score de couverture ≥ seuil score_store_min ;
  - longueur minimale du texte ;
  - déduplication par hash normalisé sha1 (une même info = une entrée, TTL
    rafraîchi) ;
  - TTL : expiration lue à la lecture ET purgée à l'écriture ;
  - révocation possible par source ou par URL (oublie_source).
Le DuckDuckGo (snippet fragile) n'est PAS stocké par défaut : il sert à la
session en cours seulement."""
import hashlib
import json
import os
import re
import sqlite3
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))

_STORABLE = {"wikipedia", "rss", "rest", "doc_local"}
_WORD = re.compile(r"[a-zà-ÿ0-9]{3,}")


def _con(db_rel):
    db = os.path.join(REPO, db_rel)
    os.makedirs(os.path.dirname(db), exist_ok=True)
    con = sqlite3.connect(db)
    con.execute(
        "CREATE TABLE IF NOT EXISTS cache (id INTEGER PRIMARY KEY,"
        " hash TEXT UNIQUE, titre TEXT, texte TEXT, url TEXT, source TEXT,"
        " type TEXT, licence TEXT, date_recup REAL, date_pub TEXT,"
        " score REAL, requete TEXT, ttl_expires REAL)")
    return con


def _hash(texte):
    return hashlib.sha1(" ".join(texte.lower().split()).encode()).hexdigest()


def chercher(a, cfg, k=4):
    """Passages non expirés couvrant les mots-clés (lecture)."""
    ccfg = cfg.get("cache", {})
    if not ccfg.get("active", True):
        return []
    now = time.time()
    con = _con(ccfg["db"])
    try:
        rows = con.execute(
            "SELECT titre, texte, url, source, type, licence, date_pub, score"
            " FROM cache WHERE ttl_expires > ? ORDER BY score DESC LIMIT 2000",
            (now,)).fetchall()
    finally:
        con.close()
    kws = a.get("mots_cles", [])
    min_c = cfg.get("seuils", {}).get("score_store_min", 0.3)
    out = []
    for titre, texte, url, source, type_, licence, date_pub, score in rows:
        t = texte.lower()
        couv = sum(1 for kw in kws if kw in t) / max(len(kws), 1)
        if couv >= min_c:
            out.append({"titre": titre, "texte": texte, "url": url,
                        "source": source, "type": type_,
                        "licence": licence or "interne",
                        "date": date_pub or "",
                        "couverture_cache": round(couv, 2)})
    out.sort(key=lambda p: -p["couverture_cache"])
    return out[:k]


def enregistrer(passages, requete, a, cfg, compteur=None):
    """Écriture filtrée. Retourne le nombre d'entrées réellement stockées."""
    ccfg = cfg.get("cache", {})
    if not ccfg.get("active", True):
        return 0
    seuils = cfg.get("seuils", {})
    score_min = seuils.get("score_store_min", 0.3)
    len_min = seuils.get("longueur_min_source", 80)
    kws = a.get("mots_cles", [])
    ttl_s = ccfg.get("ttl_heures", 720) * 3600
    now = time.time()
    con = _con(ccfg["db"])
    n = 0
    try:
        con.execute("DELETE FROM cache WHERE ttl_expires <= ?", (now,))
        for p in passages:
            if p.get("type") not in _STORABLE:
                continue
            texte = " ".join(p.get("texte", "").split())
            if len(texte) < len_min:
                continue
            couv = sum(1 for kw in kws if kw in texte.lower()) / max(len(kws), 1)
            if couv < score_min:
                continue
            h = _hash(texte)
            con.execute(
                "INSERT INTO cache (hash, titre, texte, url, source, type,"
                " licence, date_recup, date_pub, score, requete, ttl_expires)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
                " ON CONFLICT(hash) DO UPDATE SET ttl_expires=excluded.ttl_expires",
                (h, p.get("titre", ""), texte, p.get("url", ""),
                 p.get("source", ""), p.get("type", ""),
                 p.get("licence", "interne"), now, p.get("date", ""),
                 round(couv, 3), requete[:200], now + ttl_s))
            n += 1
        # plafond doux : garde les N meilleures entrées
        max_e = ccfg.get("max_entrees", 5000)
        con.execute("DELETE FROM cache WHERE id NOT IN (SELECT id FROM cache"
                    " ORDER BY score DESC LIMIT ?)", (max_e,))
        con.commit()
    finally:
        con.close()
    if compteur is not None:
        compteur["stores"] += n
    return n


def oublie_source(source_ou_url, cfg):
    """Révocation : supprime toutes les entrées d'une source ou d'une URL."""
    con = _con(cfg.get("cache", {})["db"])
    try:
        cur = con.execute("DELETE FROM cache WHERE source=? OR url=?",
                          (source_ou_url, source_ou_url))
        con.commit()
        return cur.rowcount
    finally:
        con.close()


def statistiques(cfg):
    ccfg = cfg.get("cache", {})
    if not os.path.exists(os.path.join(REPO, ccfg.get("db", "x"))):
        return {"entrees": 0}
    con = _con(ccfg["db"])
    try:
        n = con.execute("SELECT COUNT(*) FROM cache").fetchone()[0]
        types = dict(con.execute(
            "SELECT type, COUNT(*) FROM cache GROUP BY type").fetchall())
        return {"entrees": n, "par_type": types}
    finally:
        con.close()


if __name__ == "__main__":
    print(json.dumps(statistiques(json.load(open(
        os.path.join(HERE, "config.json"), encoding="utf-8"))),
        ensure_ascii=False))
