"""CLI gen3 vidéo-ciné.

Exemples :
  python3 -m gen3_video_cine --brief brief.json --mode eco --sortie /tmp/cine
  python3 -m gen3_video_cine --brief '{"titre":"Essai","theme":"...","duree":8}' --mode eco
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def main() -> int:
    analyse = argparse.ArgumentParser(prog="gen3-video-cine", description="Génération vidéo cinématographique gen3 (HF local, cap 90 s, énergie minimale).")
    analyse.add_argument("--brief", required=True, help="Chemin d'un fichier JSON de brief, ou chaîne JSON brute.")
    analyse.add_argument("--mode", default="eco", choices=["eco", "standard", "premium"], help="Mode d'énergie (défaut : eco).")
    analyse.add_argument("--sortie", default="/tmp/gen3-cine", help="Répertoire de sortie.")
    analyse.add_argument("--avec-lipsync", action="store_true", help="Synchro lèvres Wav2Lip (mode premium uniquement).")
    arguments = analyse.parse_args()

    from .pipeline import produire_cinematique
    from .storyboard import charger_brief

    brief = charger_brief(arguments.brief)
    if arguments.avec_lipsync and arguments.mode != "premium":
        print("REFUS : --avec-lipsync exige --mode premium (gouverneur d'énergie).", file=sys.stderr)
        return 2
    try:
        resultat = produire_cinematique(
            brief, Path(arguments.sortie), arguments.mode, avec_lipsync=arguments.avec_lipsync,
        )
    except ValueError as erreur:
        print(f"REFUS : {erreur}", file=sys.stderr)
        return 2

    print(json.dumps(resultat, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
