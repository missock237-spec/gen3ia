#!/usr/bin/env python3
"""
ORCHESTRATEUR DE DISTILLATION MULTI-PROFESSEURS (socle commun 5.1).

Ce qui est RÉEL ici :
  · journalisation de chaque run (seed, hyperparamètres, métriques,
    empreinte mémoire, checksum sha256 des poids) dans
    models/distilled/{modalite}/manifest.json — versionné, reproductible ;
  · vérification des poids (existence, checksum, budget VRAM par modalité) ;
  · orchestration du run TEXTE réel : lance l'entraînement du décodeur
    masqué (tests/decodeur-masque.test.ts, graine fixe) puis journalise le
    résultat publié par le test (resultat-dernier-run.json).

Ce qui est HONNÊTEMENT ABSENT : les professeurs géants (GPT-5.x, Veo 3.1,
Suno v6, SD 3.5 Large) ne sont PAS accessibles hors ligne dans cet
environnement — aucun run « distillé depuis un géant » n'est journalisé ;
les professeurs locaux (corpus supervisé) sont déclarés comme tels dans le
manifeste. Aucun score n'est fabriqué.

Usage :
  python training/gen3-core/distill_orchestrator.py orchestrer-texte
  python training/gen3-core/distill_orchestrator.py journal --modalite texte \
      --seed 42 --hyper '{"lr":0.1}' --metriques '{"perte":1.4}' \
      --poids models/distilled/texte/decodeur-w-fp32.f32 --professeur corpus-supervise-local
  python training/gen3-core/distill_orchestrator.py verifier --modalite texte
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
MODELES = RACINE / "models" / "distilled"

# Budgets VRAM cibles du plan (octets) — garde-fou par modalité.
BUDGETS_OCTETS = {
    "texte": 4 * (1 << 30),
    "image": 4 * (1 << 30),
    "audio": 8 * (1 << 30),
    "video": 12 * (1 << 30),
}


def sha256(fichier: Path) -> str:
    h = hashlib.sha256()
    with open(fichier, "rb") as f:
        for bloc in iter(lambda: f.read(1 << 20), b""):
            h.update(bloc)
    return h.hexdigest()


def chemin_manifeste(modalite: str) -> Path:
    return MODELES / modalite / "manifest.json"


def journal(modalite: str, seed: int | None, hyper: dict, metriques: dict,
            poids: str | None, professeur: str, octets: int | None) -> dict:
    dossier = MODELES / modalite
    dossier.mkdir(parents=True, exist_ok=True)
    manifeste = json.loads(chemin_manifeste(modalite).read_text()) if chemin_manifeste(modalite).exists() else {"runs": []}
    poids_path = Path(poids) if poids else None
    entree = {
        "run_id": f"{modalite}-{time.strftime('%Y%m%d-%H%M%S')}",
        "date": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "professeur": professeur,
        "seed": seed,
        "hyper": hyper,
        "metriques": metriques,
        "octets": octets,
        "budget_octets": BUDGETS_OCTETS.get(modalite),
        "reproductible": seed is not None,
    }
    if poids_path and poids_path.exists():
        entree["poids"] = str(poids_path.relative_to(RACINE))
        entree["sha256"] = sha256(poids_path)
        if octets is None:
            entree["octets"] = poids_path.stat().st_size
    elif poids:
        entree["poids_manquant"] = poids
    manifeste["runs"].append(entree)
    chemin_manifeste(modalite).write_text(json.dumps(manifeste, indent=2, ensure_ascii=False) + "\n")
    print(f"JOURNALISÉ: {entree['run_id']} professeur={professeur} seed={seed} runs_total={len(manifeste['runs'])}")
    return entree


def verifier(modalite: str) -> int:
    m = chemin_manifeste(modalite)
    if not m.exists():
        print(f"AUCUN RUN pour {modalite} (honnête : rien journalisé, rien inventé)")
        return 0
    manifeste = json.loads(m.read_text())
    budget = BUDGETS_OCTETS.get(modalite, 0)
    problemes = 0
    for run in manifeste["runs"]:
        statut = []
        if "poids" in run:
            f = RACINE / run["poids"]
            if not f.exists():
                statut.append("POIDS-MANQUANT")
                problemes += 1
            elif sha256(f) != run.get("sha256"):
                statut.append("CHECKSUM-DIVERGENT")
                problemes += 1
            else:
                statut.append("checksum-ok")
        octets = run.get("octets")
        if octets is not None:
            if octets <= (run.get("budget_octets") or budget):
                statut.append(f"budget-ok({octets} ≤ {run.get('budget_octets') or budget})")
            else:
                statut.append("BUDGET-DÉPASSÉ")
                problemes += 1
        if not run.get("reproductible", False):
            statut.append("NON-REPRODUCTIBLE(seed absente)")
            problemes += 1
        print(f"  {run['run_id']}: {' | '.join(statut) or 'journalisé'}")
    print(f"VERIFICATION {modalite}: {len(manifeste['runs'])} run(s), {problemes} problème(s)")
    return problemes


def orchestrer_texte() -> int:
    """Run TEXTE réel : entraînement du décodeur masqué puis journalisation."""
    print("ORCHESTRATION texte: entraînement du décodeur masqué (graine 42, hyper du banc)…")
    r = subprocess.run(
        ["npx", "vitest", "run", "tests/decodeur-masque.test.ts"],
        cwd=RACINE, capture_output=True, text=True, timeout=900,
    )
    if r.returncode != 0:
        print("ÉCHEC vitest (extrait):", r.stdout[-2000:], r.stderr[-800:], file=sys.stderr)
        return 2
    resultat = MODELES / "texte" / "resultat-dernier-run.json"
    if not resultat.exists():
        print("ABSENT: models/distilled/texte/resultat-dernier-run.json — rien journalisé (pas d'invention)", file=sys.stderr)
        return 3
    info = json.loads(resultat.read_text())
    entree = journal(
        modalite="texte",
        seed=info.get("graine"),
        hyper=info.get("hyper", {}),
        metriques=info.get("metriques", {}),
        poids=str(MODELES / "texte" / "decodeur-w-fp32.f32"),
        professeur=info.get("professeur", "inconnu"),
        octets=info.get("metriques", {}).get("octetsFp32"),
    )
    # Les biais sont journalisés par checksum du run (deuxième fichier de poids).
    b = MODELES / "texte" / "decodeur-b-fp32.f32"
    if b.exists():
        entree["sha256_biais"] = sha256(b)
        m = chemin_manifeste("texte")
        manifeste = json.loads(m.read_text())
        manifeste["runs"][-1] = entree
        m.write_text(json.dumps(manifeste, indent=2, ensure_ascii=False) + "\n")
    return verifier("texte")


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    sous = p.add_subparsers(dest="commande", required=True)

    pj = sous.add_parser("journal", help="journaliser un run de distillation")
    pj.add_argument("--modalite", required=True, choices=list(BUDGETS_OCTETS))
    pj.add_argument("--seed", type=int, default=None)
    pj.add_argument("--hyper", default="{}")
    pj.add_argument("--metriques", default="{}")
    pj.add_argument("--poids", default=None)
    pj.add_argument("--professeur", default="non-declare")

    pv = sous.add_parser("verifier", help="vérifier checksums + budgets d'une modalité")
    pv.add_argument("--modalite", required=True, choices=list(BUDGETS_OCTETS))

    sous.add_parser("orchestrer-texte", help="run texte réel (entraînement + journal)")

    a = p.parse_args()
    if a.commande == "journal":
        journal(a.modalite, a.seed, json.loads(a.hyper), json.loads(a.metriques), a.poids, a.professeur, None)
        return 0
    if a.commande == "verifier":
        return 0 if verifier(a.modalite) == 0 else 1
    if a.commande == "orchestrer-texte":
        return orchestrer_texte()
    return 1


if __name__ == "__main__":
    sys.exit(main())
