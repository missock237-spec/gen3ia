#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CYCLE 5 — PARITÉ AVEC LES ENSEIGNANTS DU MARCHÉ.
Le propriétaire autorise les API comme ENSEIGNANTES et références cibles
(z-ai image/vidéo/TTS, Agnès) — mais les créations de gen3 restent 100 %
natives (garde-réseau du cycle 4 inchangé). Ce script produit :
  1. les références du marché (images, voix, vidéo) sur les MÊMES sujets
     que gen3 → vecteurs de caractéristiques pour la comparaison ;
  2. les paires d'enseignement Agnès (français, qualité) pour le noyau ;
  3. refs-enseignants.json : les vecteurs de référence + les poids de
     qualité par domaine (image / audio / vidéo).
ElevenLabs : clé absente du sandbox (perdue au recyclage) — la référence
voix du marché est l'organe TTS neuronal du sandbox jusqu'à réinjection.
"""
import json
import math
import os
import subprocess
import sys
import numpy as np

D = "/home/z/my-project/download/cycle5-parite"
os.makedirs(f"{D}/refs/images", exist_ok=True)
os.makedirs(f"{D}/refs/audio", exist_ok=True)
os.makedirs(f"{D}/refs/video", exist_ok=True)

def zai(*args, timeout=300):
    return subprocess.run(["z-ai", *args], capture_output=True, text=True, timeout=timeout)

def run(cmd, timeout=300):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)

# ── 1. IMAGES DE RÉFÉRENCE (mêmes sujets que les créations de gen3) ─────────
SUJETS = [
    ("phare-doree", "Cinematic photograph of a white lighthouse on a rocky Atlantic coast at golden hour, warm sunset light, gentle sea waves with sun glitter, volumetric light beam, photorealistic, shallow depth of field"),
    ("ours-neige", "Photorealistic polar bear walking on an arctic snow plain at dusk, soft falling snowflakes with depth blur, dark fir tree line, subtle rim light on fur, cinematic wildlife photography"),
    ("observatoire-nuit", "Astrophotography of an observatory dome on a hill under a deep starry sky, milky way band, sharp stars with diffraction spikes, warm slit light on the dome, long exposure realism"),
]
refs_images = []
for nom, prompt in SUJETS:
    sortie = f"{D}/refs/images/ref-{nom}.png"
    if not os.path.exists(sortie):
        r = zai("image", "-p", prompt, "-s", "1344x768", "-o", sortie, timeout=180)
        if not os.path.exists(sortie):
            print(f"image {nom}: indisponible ({r.stderr[-80:] if r.stderr else ''})", flush=True)
            continue
    refs_images.append({"nom": nom, "fichier": sortie})
    print(f"image {nom}: {os.path.getsize(sortie)//1024} Ko", flush=True)

# ── 2. VOIX DE RÉFÉRENCE (organe TTS neuronal du sandbox) ───────────────────
VOIX = [
    ("ref-femme", "tongtong", "Un phare est une tour élevée sur la côte. Il sert à guider les navires dans la nuit. La lumière tourne lentement et porte loin sur la mer."),
    ("ref-narrateur", "tongtong", "L'ours blanc traverse la plaine de neige sans bruit. Le vent porte de fines poudrettes. Chaque pas laisse une trace ronde dans la neige fraîche."),
    ("ref-haute", "tongtong", "Regarde les étoiles au-dessus du dôme ! La voie lactée traverse le ciel comme un fleuve clair. Quelle nuit magnifique pour observer."),
]
refs_audio = []
for nom, voix, texte in VOIX:
    sortie = f"{D}/refs/audio/{nom}.wav"
    if not os.path.exists(sortie):
        try:
            r = zai("tts", "-i", texte, "-o", sortie, "-v", voix, "-s", "0.95", timeout=120)
        except subprocess.TimeoutExpired:
            r = None
        if not os.path.exists(sortie):
            print(f"tts {nom}: indisponible", flush=True)
            continue
    refs_audio.append({"nom": nom, "fichier": sortie})
    print(f"tts {nom}: {os.path.getsize(sortie)//1024} Ko", flush=True)

# ── 3. VIDÉO DE RÉFÉRENCE (même scène que le film natif de gen3) ────────────
ref_video = f"{D}/refs/video/ref-phare-mer.mp4"
if not os.path.exists(ref_video):
    resultat = f"{D}/refs/video/video-result.json"
    r = zai("video", "-p", "Cinematic aerial shot of a lighthouse on a rocky ocean coast at golden hour, warm light, gentle waves, slow dolly forward, photorealistic",
            "-q", "quality", "-s", "1920x1080", "--fps", "30", "-d", "5", "--with-audio", "--poll", "--poll-interval", "8", "--max-polls", "45", "-o", resultat, timeout=480)
    if os.path.exists(resultat):
        res = json.load(open(resultat))
        url = (res.get("video_result") or [{}])[0].get("url")
        if url:
            run(["curl", "-sL", url, "-o", ref_video], timeout=240)
if os.path.exists(ref_video) and os.path.getsize(ref_video) > 100_000:
    run(["ffmpeg", "-y", "-i", ref_video, "-vf", "scale=320:-1", f"{D}/refs/video/frame-%04d.png"], timeout=180)
    n_frames = len([f for f in os.listdir(f"{D}/refs/video") if f.startswith("frame-")])
    print(f"video ref: {os.path.getsize(ref_video)//1024} Ko, {n_frames} frames", flush=True)
else:
    n_frames = 0
    print("video ref: indisponible à cet essai", flush=True)

# ── 4. PAIRES D'ENSEIGNEMENT AGNÈS (français, qualité, thèmes multimodaux) ──
THEMES = [
    ("lumière photoréaliste", "Donne 4 paires question-réponse en français sur comment la direction de la lumière, les ombres portées et le contre-jour créent le photoréalisme d'une photo. Format strict: liste JSON de {\"motif\": question, \"reponse\": réponse}."),
    ("texture et matière", "Donne 4 paires question-réponse en français sur la rendu des textures (eau, neige, pierre, étoiles) en image réaliste: granularité, micro-contraste, bruit. Format strict: liste JSON de {\"motif\": question, \"reponse\": réponse}."),
    ("voix naturelle", "Donne 4 paires question-réponse en français sur ce qui rend une voix synthétique naturelle: prosodie, respiration, débit variable, intonation émotionnelle. Format strict: liste JSON de {\"motif\": question, \"reponse\": réponse}."),
    ("mouvement vidéo", "Donne 4 paires question-réponse en français sur le réalisme d'un mouvement de caméra au cinéma: vitesse constante, inertie, parallaxe, motion blur. Format strict: liste JSON de {\"motif\": question, \"reponse\": réponse}."),
    ("qualité commerciale", "Donne 4 paires question-réponse en français sur les critères d'un artefact multimédia commercialisable: résolution, métadonnées, licence, reproductibilité. Format strict: liste JSON de {\"motif\": question, \"reponse\": réponse}."),
    ("critique de rendu", "Donne 4 paires question-réponse en français sur comment détecter les défauts d'un rendu d'image (horizon flou, silhouette plate, ciel sans matière) et les corriger. Format strict: liste JSON de {\"motif\": question, \"reponse\": réponse}."),
]
paires_agnes = []
def extraire_paires(txt):
    """Sortie z-ai chat = bannières + enveloppe JSON {choices:[{message:{content}}]} ;
    le content contient parfois une clôture ```json [...]```."""
    try:
        i_env = txt.find("{")
        if i_env < 0:
            return []
        env = json.loads(txt[i_env:])
        contenu = env.get("choices", [{}])[0].get("message", {}).get("content", "")
        i, j = contenu.find("["), contenu.rfind("]")
        if i >= 0 and j > i:
            return json.loads(contenu[i:j + 1])
    except Exception:
        return []
    return []

for theme, consigne in THEMES:
    try:
        r = zai("chat", "-p", consigne, timeout=120)
        bloc = extraire_paires(r.stdout)
        for p in bloc:
            if isinstance(p, dict) and p.get("motif") and p.get("reponse"):
                paires_agnes.append({"motif": str(p["motif"])[:200], "reponse": str(p["reponse"])[:400], "theme": f"agnes-c5-{theme}"})
        print(f"agnes {theme}: cumul {len(paires_agnes)}", flush=True)
    except Exception as e:
        print(f"agnes {theme}: échec {type(e).__name__}", flush=True)
json.dump(paires_agnes, open(f"{D}/paires-agnes-c5.json", "w"), ensure_ascii=False, indent=1)

# ── 5. VECTEURS DE RÉFÉRENCE + POIDS DE QUALITÉ ──────────────────────────────
sys.path.insert(0, "/home/z/my-project/gen3ia/scripts")
import importlib
organes = importlib.import_module("organes-natifs-gen3".replace("-", "_")) if False else None
# (features réimplémentées ici pour rester indépendant du garde-réseau socket)
from PIL import Image
import librosa

def features_image(chemin):
    im = Image.open(chemin).convert("RGB").resize((96, 96))
    a = np.asarray(im, dtype=np.float64) / 255.0
    hsv = np.asarray(im.convert("HSV"), dtype=np.float64) / 255.0
    hist = np.concatenate([np.histogram(hsv[:, :, c], bins=12, range=(0, 1), density=True)[0] for c in range(3)])
    gris = a.mean(axis=2)
    bords = float(np.abs(np.diff(gris, axis=0)).mean() + np.abs(np.diff(gris, axis=1)).mean())
    lum = np.histogram(gris, bins=16, range=(0, 1), density=True)[0]
    p = lum / max(lum.sum(), 1e-9)
    entropie = float(-np.sum(p[p > 0] * np.log2(p[p > 0])))
    rg, rb = a[:, :, 0] - a[:, :, 1], a[:, :, 1] - a[:, :, 2]
    colorativite = float(np.sqrt(rg.std() ** 2 + rb.std() ** 2))
    return {"hist": hist.tolist(), "bords": bords, "entropie": entropie, "colorativite": colorativite}

def features_audio(chemin):
    y, sr = librosa.load(chemin, sr=22050, mono=True)
    mel = librosa.feature.melspectrogram(y=y, sr=sr, n_mels=80, n_fft=1024, hop_length=512)
    mel_db = librosa.power_to_db(mel, ref=np.max)
    f0 = librosa.yin(y, fmin=65, fmax=400, sr=sr, frame_length=1024)
    return {"mel_moyen": [float(v) for v in mel_db.mean(axis=1)], "mel_std": float(mel_db.std(axis=1).mean()), "f0_median": float(np.median(f0)),
            "f0_std": float(f0.std()), "duree": float(len(y) / sr)}

def features_video(dossier_frames, n_max=40):
    noms = sorted(n for n in os.listdir(dossier_frames) if n.endswith(".png"))[:n_max]
    mouvements = []
    prec = None
    for n in noms:
        im = np.asarray(Image.open(os.path.join(dossier_frames, n)).convert("L").resize((64, 36)), dtype=np.float64) / 255.0
        if prec is not None:
            mouvements.append(float(np.abs(im - prec).mean()))
        prec = im
    if len(mouvements) < 3:
        return None
    m = np.array(mouvements)
    return {"mouvement_moyen": float(m.mean()), "lissite": float(np.abs(np.diff(m)).mean()), "variance": float(m.std())}

refs = {"date": __import__("datetime").datetime.now().isoformat(), "images": [], "audio": [], "video": None, "paires_agnes": len(paires_agnes), "enseignants": {}}
for r in refs_images:
    refs["images"].append({"nom": r["nom"], **features_image(r["fichier"])})
for r in refs_audio:
    refs["audio"].append({"nom": r["nom"], **features_audio(r["fichier"])})
if n_frames > 0:
    refs["video"] = features_video(f"{D}/refs/video")
refs["enseignants"] = {
    "image": "z-ai image (diffusion 1344×768) — 3 sujets identiques aux créations natifs de gen3",
    "audio": "z-ai tts (neuronal) — clé ElevenLabs absente du sandbox, réinjecter ELEVENLABS_API_KEY pour cette référence",
    "video": "z-ai video cogvideox 1080p — même scène que le film natif" if n_frames else "indisponible à cet essai",
    "agnes": f"{len(paires_agnes)} paires d'enseignement français",
}
refs["poids_qualite"] = {"image": 0.40, "audio": 0.35, "video": 0.25, "objectif_parite_initial": 0.55, "pas_objectif": 0.05}
json.dump(refs, open(f"{D}/references-enseignants.json", "w"), ensure_ascii=False, default=float)
print(f"RÉFÉRENCES PRÊTES : {len(refs['images'])} images, {len(refs['audio'])} voix, vidéo {'✓' if refs['video'] else '✗'}, {len(paires_agnes)} paires Agnès", flush=True)
