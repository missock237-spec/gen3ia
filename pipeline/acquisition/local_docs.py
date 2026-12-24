"""Indexation incrémentale des documents locaux (TXT/MD/JSON/JSONL/CSV/PDF/
SQLite) dans une base SQLite, chunking par paragraphes, recherche BM25 locale.

Incrémental : un fichier n'est réindexé que si son mtime/taille ont changé.
PDF via pypdf (optionnel — ignoré proprement si absent). Les bases SQLite
annexes sont lues en lecture seule (colonnes texte). Aucun réseau, aucune IA.
"""
import json
import os
import sqlite3
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))

from pipeline.adc.memory import BM25, tokens  # BM25 local réutilisé


def _chunk_text(texte, taille=420):
    paras = [p.strip() for p in texte.split("\n\n") if len(p.strip()) > 30]
    if not paras:
        paras = [texte]
    out, cur = [], ""
    for p in paras:
        p = " ".join(p.split())
        if len(cur) + len(p) + 1 <= taille:
            cur = f"{cur} {p}".strip()
        else:
            if cur:
                out.append(cur)
            cur = p[:taille]
    if cur:
        out.append(cur)
    return out


def _extraire(path, fmt, max_chunks):
    try:
        if fmt in (".txt", ".md"):
            return _chunk_text(open(path, encoding="utf-8",
                                    errors="replace").read(), max_chunks)
        if fmt == ".json":
            data = json.load(open(path, encoding="utf-8"))
            morceaux = []

            def visiter(v):
                if isinstance(v, str) and len(v) > 40:
                    morceaux.extend(_chunk_text(v, max_chunks))
                elif isinstance(v, dict):
                    for x in v.values():
                        visiter(x)
                elif isinstance(v, list):
                    for x in v:
                        visiter(x)
            visiter(data)
            return morceaux[:400]
        if fmt == ".jsonl":
            morceaux = []
            with open(path, encoding="utf-8") as f:
                for ligne in f:
                    try:
                        rec = json.loads(ligne)
                    except Exception:
                        continue
                    t = rec.get("text") or " ".join(
                        m.get("content", "") for m in rec.get("messages", []))
                    if t and len(t) > 40:
                        morceaux.extend(_chunk_text(t, max_chunks))
                    if len(morceaux) >= 400:
                        break
            return morceaux
        if fmt == ".csv":
            import csv as _csv
            lignes = []
            with open(path, encoding="utf-8", errors="replace") as f:
                for i, row in enumerate(_csv.reader(f)):
                    lignes.append(" | ".join(str(c) for c in row))
                    if i >= 300:
                        break
            return _chunk_text("\n\n".join(lignes), max_chunks)
        if fmt == ".pdf":
            try:
                from pypdf import PdfReader
                pages = []
                for pg in PdfReader(path).pages[:60]:
                    try:
                        pages.append(pg.extract_text() or "")
                    except Exception:
                        pages.append("")
                return _chunk_text("\n\n".join(pages), max_chunks)
            except Exception:  # PDF corrompu/illisible → ignoré proprement
                return []
        if fmt in (".sqlite", ".db"):
            try:
                con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
                tables = [r[0] for r in con.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'")]
                morceaux = []
                for t in tables[:20]:
                    try:
                        cols = [c[1] for c in con.execute(
                            f"PRAGMA table_info({t})")]
                        textcols = [c for c in cols
                                    if any(k in c.lower() for k in
                                           ("text", "contenu", "titre",
                                            "content", "desc", "body"))]
                        if not textcols:
                            continue
                        sel = ", ".join(textcols[:3])
                        for row in con.execute(
                                f"SELECT {sel} FROM {t} LIMIT 200"):
                            s = " — ".join(str(x) for x in row
                                           if x and len(str(x)) > 20)
                            if s:
                                morceaux.extend(_chunk_text(s, max_chunks))
                    except sqlite3.Error:
                        continue
                    if len(morceaux) >= 400:
                        break
                con.close()
                return morceaux
            except sqlite3.Error:
                return []
    except Exception:  # tout format illisible → 0 chunk, jamais de crash
        return []
    return []


def _db(db_path):
    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    con = sqlite3.connect(db_path)
    con.execute("CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY,"
                " mtime REAL, taille INTEGER, n_chunks INTEGER, ts REAL)")
    con.execute("CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY,"
                " path TEXT, ordre INTEGER, texte TEXT)")
    return con


def indexer(cfg_docs, compteur=None, exclure=()):
    """Indexation incrémentale. Retourne {scannes, indexes, inchanges, chunks}.
    `exclure` : chemins absolus à ignorer (ex. la base du cache elle-même)."""
    con = _db(os.path.join(REPO, cfg_docs["db"]))
    exclus = {os.path.abspath(e) for e in exclure}
    exclus.add(os.path.abspath(os.path.join(REPO, cfg_docs["db"])))
    connus = {r[0]: (r[1], r[2]) for r in
              con.execute("SELECT path, mtime, taille FROM docs")}
    stats = {"scannes": 0, "indexes": 0, "inchanges": 0, "chunks": 0}
    formats = set(cfg_docs["formats"])
    for racine in cfg_docs["chemins"]:
        racine_abs = racine if os.path.isabs(racine) else os.path.join(REPO, racine)
        if not os.path.isdir(racine_abs):
            continue
        for dirpath, _dirs, files in os.walk(racine_abs):
            for name in files:
                fmt = os.path.splitext(name)[1].lower()
                if fmt not in formats:
                    continue
                path = os.path.join(dirpath, name)
                if os.path.abspath(path) in exclus:
                    continue
                try:
                    st = os.stat(path)
                except OSError:
                    continue
                stats["scannes"] += 1
                if path in connus and connus[path] == (st.st_mtime, st.st_size):
                    stats["inchanges"] += 1
                    continue
                morceaux = _extraire(path, fmt,
                                     cfg_docs.get("chunk_chars", 420))
                morceaux = morceaux[:cfg_docs.get("max_chunks_par_doc", 400)]
                con.execute("DELETE FROM chunks WHERE path=?", (path,))
                for i, m in enumerate(morceaux):
                    con.execute("INSERT INTO chunks(path, ordre, texte)"
                                " VALUES (?,?,?)", (path, i, m))
                con.execute("INSERT OR REPLACE INTO docs VALUES (?,?,?,?,?)",
                            (path, st.st_mtime, st.st_size, len(morceaux),
                             time.time()))
                stats["indexes"] += 1
                stats["chunks"] += len(morceaux)
    con.commit()
    con.close()
    if compteur is not None:
        compteur["docs_indexes"] = stats["indexes"]
    return stats


def chercher(query, cfg_docs, k=5):
    """BM25 sur les chunks indexés (rechargé à chaque appel — déterministe)."""
    db = os.path.join(REPO, cfg_docs["db"])
    if not os.path.exists(db):
        return []
    con = sqlite3.connect(db)
    rows = con.execute("SELECT path, texte FROM chunks LIMIT 50000").fetchall()
    con.close()
    if not rows:
        return []
    idx = BM25()
    for i, (_path, texte) in enumerate(rows):
        idx.add(i, texte)
    hits = idx.search(query, k=k)
    return [{"chemin": rows[i][0], "texte": rows[i][1], "score": round(s, 3)}
            for i, s in hits]
