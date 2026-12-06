#!/usr/bin/env python3
# it.153 — Curation du dépôt awesomedata/awesome-public-datasets (README.rst)
# → corpus gen3 traçable : 1 paire par dataset (extrait, jamais inventé)
#   + 1 paire par catégorie. Manifeste JSONL commité.
# Garde numérique it.86-b : toute séquence chiffre-séparateur-chiffre des
# descriptions est neutralisée ("-" → " à ", "/" → " ou ").
import json
import re
import sys
from pathlib import Path

SRC = Path("/home/z/my-project/scripts/out/awesomedata/repo/README.rst")
OUT_TS = Path("/home/z/my-project/gen3ia/lib/neural/generation/corpus-awesomedata-it153.ts")
OUT_MANIFEST = Path("/home/z/my-project/gen3ia/data/awesomedata/manifest.jsonl")

PLAFOND_PAR_CATEGORIE = 14  # équilibre entre catégories
PLAFOND_TOTAL = 560


def sanitize(txt: str) -> str:
    """Neutralise les patterns chiffre-opérande-chiffre (garde it.86-b)."""
    t = txt.replace("…", "...").strip()
    t = re.sub(r"(\d)\s*[-\u2013]\s*(\d)", r"\1 à \2", t)
    t = re.sub(r"(\d)\s*/\s*(\d)", r"\1 ou \2", t)
    t = re.sub(r"(\d)\s*[×x]\s*(\d)", r"\1 multiplié par \2", t, flags=re.I)
    return t


def parse(rst: str):
    """Extrait (catégorie, [(name, desc, url, status)])."""
    categories = []
    current = None
    lines = rst.split("\n")
    i = 0
    while i < len(lines):
        line = lines[i]
        # Section : titre puis ligne de soulignement '---'
        if (
            i + 1 < len(lines)
            and (m := re.match(r"^-{3,}\s*$", lines[i + 1]))
            and line.strip()
            and not line.startswith(("*", "-", " ", "=", ".", "|"))
        ):
            current = {"titre": line.strip(), "entries": []}
            categories.append(current)
            i += 2
            continue
        m = re.match(
            r"^\*\s+\|(OK|FIXME)_ICON\|\s+`([^<]+?)\s+-\s+(.*?)\s+<(\S+?)>`_",
            line,
        )
        if m and current is not None:
            name, desc, url, status = m.group(2), m.group(3), m.group(4), m.group(1)
            desc = re.sub(r"\s*\[\.\.\.\]\s*$", "", desc).strip()
            current["entries"].append(
                {"name": name.strip(), "desc": desc, "url": url, "status": status}
            )
        i += 1
    return categories


def main() -> None:
    rst = SRC.read_text(encoding="utf-8")
    categories = parse(rst)
    total_entries = sum(len(c["entries"]) for c in categories)
    print(f"catégories: {len(categories)}, entrées brutes: {total_entries}")

    paires = []
    manifest = []
    for cat in categories:
        titre = cat["titre"]
        if not cat["entries"] or len(titre) < 3 or titre.lower() == "table of contents":
            continue
        entries = sorted(
            cat["entries"], key=lambda e: (e["status"] != "OK", len(e["desc"]) < 40)
        )[:PLAFOND_PAR_CATEGORIE]
        # 1 paire par catégorie : panorama traçable
        exemples = ", ".join(e["name"] for e in entries[:5])
        paires.append(
            {
                "motif": f"quels datasets publics pour {titre.lower()}",
                "reponse": sanitize(
                    f"Le catalogue public awesomedata référence {len(cat['entries'])} jeux de données "
                    f"en {titre} : {exemples}. Chaque entrée est un dépôt ou une source officielle "
                    f"référencée avec son URL et son état de vérification (OK ou à corriger)."
                ),
                "theme": f"datasets-public:{titre.lower().replace(' ', '-')}",
            }
        )
        # 1 paire par dataset
        for e in entries:
            nom = e["name"]
            if len(nom) < 4 or len(e["desc"]) < 25:
                continue
            reponse = sanitize(
                f"{nom} — {e['desc']}. Catégorie : {titre}. État dans le catalogue : "
                f"{e['status']}. Source : {e['url']}. Référencé par le dépôt "
                f"awesomedata/awesome-public-datasets (catalogue de sources publiques)."
            )
            motif = f"c'est quoi le dataset {nom.lower()}"
            paires.append(
                {
                    "motif": motif,
                    "reponse": reponse,
                    "theme": f"datasets-public:{titre.lower().replace(' ', '-')}",
                }
            )
            manifest.append(
                {
                    "nom": nom,
                    "categorie": titre,
                    "url": e["url"],
                    "statut": e["status"],
                    "source": "awesomedata/awesome-public-datasets (README.rst, commit cloné 2026-12-05)",
                    "paire": motif,
                }
            )
        if len(paires) >= PLAFOND_TOTAL:
            break

    paires = paires[:PLAFOND_TOTAL]
    print(f"paires retenues: {len(paires)}, manifeste: {len(manifest)} entrées")

    # Anti-doublon de clés (cleMotif = tokens triés) : motifs uniques
    vus = set()
    uniques = []
    for p in paires:
        cle = " ".join(sorted(set(re.findall(r"[a-z0-9]+", p["motif"].lower()))))
        if cle in vus:
            continue
        vus.add(cle)
        uniques.append(p)
    print(f"après dédoublonnage de clés: {len(uniques)}")

    # Garde numérique : aucune séquence chiffre-séparateur-chiffre restante
    suspects = [p for p in uniques if re.search(r"\d\s*[-/×x]\s*\d", p["reponse"])]
    for s in suspects:
        print("SUSPECT NUMÉRIQUE:", s["motif"][:60])
    if suspects:
        sys.exit("descriptions numériques non neutralisées")

    OUT_MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    with OUT_MANIFEST.open("w", encoding="utf-8") as f:
        for m in manifest:
            f.write(json.dumps(m, ensure_ascii=False) + "\n")

    tpl = (
        """/**
 * CORPUS DATASETS PUBLICS — it.153 (ingestion awesomedata/awesome-public-datasets).
 *
 * Paires EXTRAITES (jamais inventées) du catalogue awesomedata
 * (README.rst cloné 2026-12-05 — liste de sources publiques, projet OMNILab) :
 * nom + description + catégorie + URL + état de vérification de chaque
 * dataset, et un panorama par catégorie. Manifeste traçable commité :
 * data/awesomedata/manifest.jsonl. Descriptions neutralisées pour la garde
 * numérique it.86-b (aucune séquence chiffre-séparateur-chiffre).
 *
 * Module PUR — aucune dépendance Node.
 */

import type { PaireLangage } from "./corpus";

export interface DatasetPublic {
  nom: string;
  categorie: string;
  url: string;
  statut: "OK" | "FIXME";
}

export const DATASETS_PUBLICS_IT153: readonly DatasetPublic[] = %MANIFEST_CONDENSE%;

export const CORPUS_AWESOMEDATA_IT153: readonly PaireLangage[] = [
%PAIRES%
];

export const TAILLE_AWESOMEDATA_IT153 = CORPUS_AWESOMEDATA_IT153.length;
"""
    )
    manifest_condense = json.dumps(
        [
            {"nom": m["nom"], "categorie": m["categorie"], "url": m["url"], "statut": m["statut"]}
            for m in manifest
        ],
        ensure_ascii=False,
    )
    tpl = tpl.replace("%MANIFEST_CONDENSE%", manifest_condense)
    corps = ",\n".join(
        '  { motif: ' + json.dumps(p["motif"], ensure_ascii=False)
        + ', reponse: ' + json.dumps(p["reponse"], ensure_ascii=False)
        + ', theme: ' + json.dumps(p["theme"], ensure_ascii=False) + ' }'
        for p in uniques
    )
    tpl = tpl.replace("%PAIRES%", corps)
    OUT_TS.write_text(tpl, encoding="utf-8")
    print(f"TS: {OUT_TS} {OUT_TS.stat().st_size} octets")
    print(f"manifeste: {OUT_MANIFEST} {OUT_MANIFEST.stat().st_size} octets")


if __name__ == "__main__":
    main()
