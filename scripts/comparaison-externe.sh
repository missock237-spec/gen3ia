#!/bin/bash
# COMPARAISON EXTERNE — appels RÉELS aux modèles via la CLI z-ai (POST-MISSION).
# Produit : texte/externe.json, image/externe-*.png, audio/externe-*.wav.
# Chaque appel est réel (réseau) — un échec est consigné, jamais simulé.

set -u
DOSSIER="/home/z/my-project/gen3ia/var/comparaison"
mkdir -p "$DOSSIER/texte" "$DOSSIER/image" "$DOSSIER/audio"

QUESTIONS=(
  "Qu'est-ce que la photosynthèse ?"
  "Qu'est-ce que le DNS ?"
  "Qu'est-ce que la chlorophylle ?"
  "À quoi sert la cryothérapie ?"
  "Qu'est-ce que la viticulture ?"
  "Qu'est-ce que le compost ?"
  "Qu'est-ce que la photosynthèse au sens large ?"
  "Qu'est-ce qu'un serveur ?"
  "Qu'est-ce que la marée ?"
  "Qu'est-ce que la luminothérapie ?"
  "Qu'est-ce que la pédologie ?"
  "Qu'est-ce que la télépathie numérique ?"
)

IMAGES=(
  "Un phare sur une falaise au coucher de soleil"
  "Une forêt sous la pluie"
  "Un désert en plein soleil"
  "Une ville la nuit sous la neige"
  "Un lac de montagne au lever du jour"
  "Une prairie au printemps"
)

AUDIOS=(
  "Le phare est une tour maritime. Il guide les navires la nuit."
  "La forêt est un écosystème sous la pluie. Elle abrite de nombreuses espèces."
  "Le vent souffle dans les montagnes. Il façonne les paysages."
)

echo "== 1. TEXTE : chat externe (12 questions) =="
python3 - "$DOSSIER" "${QUESTIONS[@]}" <<'PYEOF'
import json, subprocess, sys, time
dossier = sys.argv[1]
questions = sys.argv[2:]
reponses = []
for i, q in enumerate(questions):
    debut = time.time()
    try:
        out = subprocess.run(
            ["z-ai", "chat", "-p", q, "-o", f"{dossier}/texte/_tmp_{i}.json"],
            capture_output=True, text=True, timeout=120,
        )
        with open(f"{dossier}/texte/_tmp_{i}.json") as f:
            data = json.load(f)
        contenu = data.get("choices", [{}])[0].get("message", {}).get("content", "") or str(data)[:2000]
        reponses.append({"question": q, "reponse": contenu, "latenceMs": round((time.time() - debut) * 1000), "statut": "ok"})
    except Exception as e:
        reponses.append({"question": q, "reponse": "", "latenceMs": round((time.time() - debut) * 1000), "statut": f"echec: {e}"})
    print(f"  [{i+1}/{len(questions)}] {q[:35]} → {len(reponses[-1]['reponse'])} car.")
with open(f"{dossier}/texte/externe.json", "w") as f:
    json.dump({"moteur": "z-ai-chat (GLM)", "horodatage": time.strftime("%Y-%m-%dT%H:%M:%S"), "reponses": reponses}, f, ensure_ascii=False, indent=2)
print("texte/externe.json écrit")
PYEOF

echo "== 2. IMAGE : génération externe (6 prompts) =="
for i in "${!IMAGES[@]}"; do
  if z-ai image -p "${IMAGES[$i]}" -o "$DOSSIER/image/externe-$i.png" >/dev/null 2>&1; then
    echo "  image $i OK ($(stat -c%s "$DOSSIER/image/externe-$i.png" 2>/dev/null || echo 0) octets)"
  else
    echo "  image $i ÉCHEC (consigné)"
  fi
done

echo "== 3. AUDIO : TTS externe (3 textes) =="
for i in "${!AUDIOS[@]}"; do
  if z-ai tts -i "${AUDIOS[$i]}" -o "$DOSSIER/audio/externe-$i.wav" >/dev/null 2>&1; then
    echo "  audio $i OK ($(stat -c%s "$DOSSIER/audio/externe-$i.wav" 2>/dev/null || echo 0) octets)"
  else
    echo "  audio $i ÉCHEC (consigné)"
  fi
done

echo "== 4. VISION : notation croisée des images (fidélité au prompt, 0-10) =="
python3 - "$DOSSIER" "${IMAGES[@]}" <<'PYEOF'
import json, subprocess, sys, time
dossier = sys.argv[1]
prompts = sys.argv[2:]
scores = []
for i, prompt in enumerate(prompts):
    entry = {"prompt": prompt, "gen3": None, "externe": None}
    for moteur, nom in (("gen3", f"gen3-{i}.png"), ("externe", f"externe-{i}.png")):
        chemin = f"{dossier}/image/{nom}"
        try:
            out = subprocess.run(
                ["z-ai", "vision", "-i", chemin, "-p",
                 f"Note la FIDÉLITÉ de cette image au prompt suivant, de 0 à 10 (réponds uniquement par le nombre) : « {prompt} ». Une image abstraite/structurelle non photoréaliste doit être notée selon ce qu'elle représente réellement."],
                capture_output=True, text=True, timeout=120,
            )
            txt = out.stdout.strip()
            chiffre = [float(tok.replace(",", ".")) for tok in txt.split() if tok.replace(",", ".").replace(".", "", 1).isdigit()]
            entry[moteur] = {"note": chiffre[0] if chiffre else None, "brut": txt[:200], "fichier": nom}
        except Exception as e:
            entry[moteur] = {"note": None, "brut": f"echec: {e}", "fichier": nom}
    scores.append(entry)
    print(f"  [{i+1}/{len(prompts)}] {prompt[:35]} → gen3={entry['gen3']['note']} externe={entry['externe']['note']}")
with open(f"{dossier}/image/vision-scores.json", "w") as f:
    json.dump({"horodatage": time.strftime("%Y-%m-%dT%H:%M:%S"), "scores": scores}, f, ensure_ascii=False, indent=2)
print("image/vision-scores.json écrit")
PYEOF

echo "== 5. VIDÉO : génération externe (1 essai réel, async) =="
if z-ai video --help >/dev/null 2>&1; then
  echo "  commande vidéo disponible — essai réel :"
  timeout 240 z-ai video -p "Un phare sur une falaise au coucher de soleil, vagues lentes" 2>&1 | tail -3 || echo "  génération vidéo non terminée en 240 s (consigné honnêtement)"
else
  echo "  commande vidéo indisponible sur cette CLI (consigné)"
fi
echo "== FIN COMPARAISON EXTERNE =="
