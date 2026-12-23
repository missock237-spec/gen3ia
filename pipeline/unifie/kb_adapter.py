"""GEN3-UNI — Adaptateur de la KB produit (architecture A : SQLite FTS5,
~8 000 entrées sourcées et datées, vit sur la machine de l'utilisateur).

La fusion n'impose AUCUNE réécriture du produit : tant que la base n'est pas
fournie dans config_unifie.json, le canal `kb_produit` est simplement inactif.
Schéma paramétrable (table + colonnes) ; repli LIKE si FTS5 absent."""
import os
import sqlite3


def search(db_path, query, kws, k=4, table="connaissances",
           colonnes=("titre", "contenu", "source", "date")):
    """Retourne jusqu'à k chunks {canal:'kb_produit', ...} ; [] si inactif."""
    if not db_path or not os.path.exists(db_path):
        return []
    t, c, s, d = colonnes
    con = sqlite3.connect(db_path)
    try:
        try:
            rows = con.execute(
                f"SELECT {t}, {c}, {s}, {d} FROM {table} WHERE {table} "
                f"MATCH ? LIMIT ?", (query, k)).fetchall()
        except sqlite3.OperationalError:
            q0 = kws[0] if kws else query[:20]
            rows = con.execute(
                f"SELECT {t}, {c}, {s}, {d} FROM {table} WHERE {t} LIKE ? "
                f"OR {c} LIKE ? LIMIT ?", (f"%{q0}%", f"%{q0}%", k)).fetchall()
    except sqlite3.Error:
        return []
    finally:
        con.close()
    out = []
    for titre, contenu, source, date in rows:
        texte = " ".join(f"{titre or ''}. {contenu or ''}".split())[:420]
        if len(texte) < 40:
            continue
        out.append({"texte": texte, "canal": "kb_produit",
                    "priorite": 2, "source": source or "KB gen3",
                    "url": "", "licence": "interne", "date": date or ""})
    return out
