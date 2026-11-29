#!/usr/bin/env python3
"""RE-NOTATION VISION (POST-MISSION) : capture complète de la réponse CLI
z-ai vision, extraction du contenu JSON puis de la note (formats « 8 », « 8/10 »,
« note : 8 »). Remplace la première passe (tronquée à 200 caractères — les
notes étaient inexploitables). Chaque appel est un vrai appel vision."""

import json
import re
import subprocess
import sys
import time

DOSSIER = "/home/z/my-project/gen3ia/var/comparaison"

PROMPTS = [
    "Un phare sur une falaise au coucher de soleil",
    "Une forêt sous la pluie",
    "Un désert en plein soleil",
    "Une ville la nuit sous la neige",
    "Un lac de montagne au lever du jour",
    "Une prairie au printemps",
]


def noteDepuisTexte(texte: str):
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*/\s*10", texte)
    if m:
        return float(m.group(1).replace(",", "."))
    m = re.search(r"\b(10|[0-9](?:[.,]\d+)?)\b", texte)
    if m:
        return float(m.group(1).replace(",", "."))
    return None


def contenuVision(chemin_image: str, prompt: str) -> str:
    out = subprocess.run(
        ["z-ai", "vision", "-i", chemin_image, "-p",
         (f"Note la FIDÉLITÉ de cette image au prompt « {prompt} » de 0 à 10. "
          "Réponds UNIQUEMENT par « X/10 » suivi d'une courte justification d'une phrase.")],
        capture_output=True, text=True, timeout=180,
    )
    brut = out.stdout
    # Le CLI affiche un bandeau puis un JSON — extraire depuis la 1ère accolade.
    debut = brut.find("{")
    if debut >= 0:
        try:
            data = json.loads(brut[debut:])
            return str(data["choices"][0]["message"]["content"])
        except Exception:
            pass
    return brut[:400]


scores = []
for i, prompt in enumerate(PROMPTS):
    entry = {"prompt": prompt}
    for moteur, nom in (("gen3", f"gen3-{i}.png"), ("externe", f"externe-{i}.png")):
        chemin = f"{DOSSIER}/image/{nom}"
        try:
            contenu = contenuVision(chemin, prompt)
            entry[moteur] = {"note": noteDepuisTexte(contenu), "contenu": contenu[:300], "fichier": nom}
        except Exception as e:
            entry[moteur] = {"note": None, "contenu": f"echec: {e}", "fichier": nom}
        time.sleep(1)
    scores.append(entry)
    print(f"[{i+1}/{len(PROMPTS)}] {prompt[:35]} → gen3={entry['gen3']['note']} externe={entry['externe']['note']}")

with open(f"{DOSSIER}/image/vision-scores.json", "w") as f:
    json.dump({"horodatage": time.strftime("%Y-%m-%dT%H:%M:%S"), "scores": scores}, f, ensure_ascii=False, indent=2)
print("vision-scores.json réécrit")
