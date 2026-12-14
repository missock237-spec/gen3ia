#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Vérification E2E du moteur-vision : décode la réponse JSON de /generer,
écrit le PNG et imprime la traçabilité complète (scores, essais, moteur)."""

import base64
import json
import sys

SOURCE = sys.argv[1] if len(sys.argv) > 1 else "/tmp/moteur-vision-e2e.json"
PNG_SORTIE = sys.argv[2] if len(sys.argv) > 2 else "/tmp/moteur-vision-e2e.png"

d = json.load(open(SOURCE))
if "png_base64" not in d:
    print("ECHEC E2E:", json.dumps(d, ensure_ascii=False)[:600])
    sys.exit(1)

png = base64.b64decode(d["png_base64"])
open(PNG_SORTIE, "wb").write(png)
meta = d.get("meta", {})
print("PNG octets:", len(png))
print("moteur:", meta.get("moteur"))
print("score_final:", meta.get("score_final"), "| essai_retenu:", meta.get("essai_retenu"))
boucle = meta.get("boucle", {})
print("seuil_atteint:", boucle.get("seuil_atteint"))
for e in boucle.get("essais", []):
    print("  essai", e.get("essai"), "| pas", e.get("pas"), "| score", e.get("score"),
          "| duree_base_s", e.get("duree_base_s"), "| duree_real_esrgan_s", e.get("duree_real_esrgan_s"))
    print("    details:", e.get("details"))
    print("    profondeur:", e.get("profondeur"))
    print("    clip:", e.get("clip"))
