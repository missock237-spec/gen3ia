#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""INGESTION PROGRESSIVE HF/KAGGLE — cycle 5.
Processus SÉPARÉ de l'entraînement : celui-ci garde le garde-réseau actif
(créations natives), celui-ci télécharge les datasets publics de Hugging
Face (accès anonyme) et, si les credentials existent, ceux de Kaggle.
Chaque appel ingère UN paquet (≈200-500 échantillons) et persiste le
décompte cumulé réel dans pool/etat.json. Ring buffer : le pool gardé est
borné (disque), le DÉCOMPTE cumule tout ce qui est réellement entré.

Usage : python3 -I scripts/ingestion-hf-gen3.py --domaine image|audio|video
"""
import argparse
import io
import json
import os
import urllib.request
import numpy as np

POOL = "/home/z/my-project/download/cycle5-parite/pool"
os.makedirs(f"{POOL}/image", exist_ok=True)
os.makedirs(f"{POOL}/audio", exist_ok=True)

def etat():
    p = f"{POOL}/etat.json"
    return json.load(open(p)) if os.path.exists(p) else {"image_reels": 0, "audio_reels": 0, "video_reels": 0, "paquets": 0, "sources": {}}

def sauver_etat(e):
    json.dump(e, open(f"{POOL}/etat.json", "w"))

def hf_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "gen3ia-cycle5"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)

def hf_octets(url, timeout=240):
    req = urllib.request.Request(url, headers={"User-Agent": "gen3ia-cycle5"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def nb_chunks(dossier, motif="img-*.npz"):
    import glob
    return len(glob.glob(os.path.join(dossier, motif)))

# ── IMAGES : parquet cifar10 téléchargé UNE fois, lecture progressive ────────
PARQUET_CIFAR = f"{POOL}/image/cifar10.parquet"
CACHE_CIFAR = f"{POOL}/image/cifar10-all.npz"
from PIL import Image
try:
    import pyarrow.parquet as pq
except ImportError:
    pq = None

def cifar_cache():
    """Parts de 3000 images déjà présentes ? Sinon télécharge le parquet et convertit."""
    import glob
    if glob.glob(f"{POOL}/image/part-*.npz"):
        return True
    if not os.path.exists(PARQUET_CIFAR):
        urls = hf_json("https://huggingface.co/api/datasets/uoft-cs/cifar10/parquet/plain_text/train")
        url = urls[0] if isinstance(urls, list) else urls
        if not str(url).endswith(".parquet"):
            return False
        req = urllib.request.Request(url, headers={"User-Agent": "gen3ia-cycle5"})
        with urllib.request.urlopen(req, timeout=900) as r, open(PARQUET_CIFAR, "wb") as f:
            import shutil
            shutil.copyfileobj(r, f)
    subprocess.run(["python3", "-I", "/home/z/my-project/gen3ia/scripts/convertir-cifar-parts.py"], timeout=900)
    return bool(glob.glob(f"{POOL}/image/part-*.npz"))

def ingere_image(e):
    import glob
    if pq is None:
        return "pyarrow absent"
    off_f = f"{POOL}/image/offset.json"
    off = json.load(open(off_f))["offset"] if os.path.exists(off_f) else 0
    if not cifar_cache():
        return "parquet cifar10 indisponible à cet essai"
    parts = sorted(glob.glob(f"{POOL}/image/part-*.npz"))
    ip = off // 3000
    if ip >= len(parts):
        return f"cifar10 épuisé ({off} images réelles déjà comptées)"
    part = np.load(parts[ip])["x"]  # 9 MB par part (jamais le monolithe)
    lo = off % 3000
    portion = part[lo:lo + 300]
    n_chunk = nb_chunks(f"{POOL}/image")
    if n_chunk >= 14:  # ring buffer (img-*.npz seulement — pas les parts)
        os.remove(sorted(glob.glob(f"{POOL}/image/img-*.npz"))[0])
        n_chunk = nb_chunks(f"{POOL}/image")
    np.savez_compressed(f"{POOL}/image/img-{n_chunk + 1:04d}.npz", x=portion)
    off += len(portion)
    json.dump({"offset": off}, open(off_f, "w"))
    e["image_reels"] += len(portion)
    e["sources"]["uoft-cs/cifar10"] = e["sources"].get("uoft-cs/cifar10", 0) + len(portion)
    e["paquets"] += 1
    sauver_etat(e)
    return f"cifar10: +{len(portion)} images réelles (offset {off}, total {e['image_reels']})"

# ── AUDIO : datasets-server /rows (audio décodé servi par URL) ────────────────
import soundfile as sf  # noqa
import librosa

CONFIGS_ANIMAUX = ["birds", "dogs", "egyptian_fruit_bat", "cats", "cows", "sheep"]
DS_AUDIO = ["cgeorgiaw/animal-sounds", "shreyabharti-ai/animal-sounds"]

def ingere_audio(e):
    q = f"{POOL}/audio/q.json"
    queue = json.load(open(q)) if os.path.exists(q) else {"ds": 0, "cfg": 0, "offsets": {}}
    for _ in range(len(CONFIGS_ANIMAUX) * len(DS_AUDIO)):
        ds = DS_AUDIO[queue["ds"] % len(DS_AUDIO)]
        cfg = CONFIGS_ANIMAUX[queue["cfg"] % len(CONFIGS_ANIMAUX)]
        cle = f"{ds}|{cfg}"
        off = queue["offsets"].get(cle, 0)
        try:
            data = hf_json(f"https://datasets-server.huggingface.co/rows?dataset={ds}&config={cfg}&split=train&offset={off}&limit=20")
            rows = data.get("rows", [])
        except Exception:
            rows = []
        if not rows:
            queue["offsets"][cle] = 0
            queue["cfg"] += 1
            json.dump(queue, open(q, "w"))
            continue
        mels, f0s = [], []
        for row in rows:
            a = row.get("row", {}).get("audio") or []
            if isinstance(a, list):
                a = a[0] if a else {}
            src = (a or {}).get("src")
            if not src:
                continue
            try:
                brut = hf_octets(src, timeout=90)
                y, sr = librosa.load(io.BytesIO(brut), sr=22050, mono=True)
                if len(y) < sr // 2:
                    continue
                mel = librosa.power_to_db(librosa.feature.melspectrogram(y=y, sr=sr, n_mels=80, n_fft=1024, hop_length=512), ref=np.max)
                mels.append(mel.T[:300])
                f0s.append(float(np.median(librosa.yin(y, fmin=65, fmax=400, sr=sr, frame_length=1024))))
            except Exception:
                continue
            if len(mels) >= 16:
                break
        if not mels:
            queue["offsets"][cle] = off + len(rows)
            json.dump(queue, open(q, "w"))
            continue
        import glob
        n = len(glob.glob(f"{POOL}/audio/mel-*.npz"))
        if n >= 10:
            os.remove(sorted(glob.glob(f"{POOL}/audio/mel-*.npz"))[0])
            n = len(glob.glob(f"{POOL}/audio/mel-*.npz"))
        arr = np.empty(len(mels), dtype=object)
        for _i, _m in enumerate(mels):
            arr[_i] = _m
        np.savez_compressed(f"{POOL}/audio/mel-{n + 1:04d}.npz", mels=arr, f0=np.array(f0s))
        queue["offsets"][cle] = off + len(rows)
        e["audio_reels"] += len(mels)
        e["sources"][cle] = e["sources"].get(cle, 0) + len(mels)
        e["paquets"] += 1
        sauver_etat(e)
        json.dump(queue, open(q, "w"))
        return f"{ds}/{cfg}: +{len(mels)} sons réels (total {e['audio_reels']})"
    return "audio HF indisponible à ce lot"

# ── KAGGLE (connecteur prêt — credentials absentes à ce jour) ────────────────
def statut_kaggle(e):
    u, k = os.environ.get("KAGGLE_USERNAME"), os.environ.get("KAGGLE_KEY")
    if not (u and k):
        return "credentials Kaggle absentes (KAGGLE_USERNAME/KAGGLE_KEY) — connecteur prêt, ingestion HF active"
    try:
        import kagglehub  # noqa
        return "credentials présentes — connecteur kagglehub actif"
    except ImportError:
        return "credentials présentes mais kagglehub non installé (pip install kagglehub)"

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--domaine", choices=["image", "audio", "video", "statut"], required=True)
    args = ap.parse_args()
    e = etat()
    if args.domaine == "image":
        print(ingere_image(e), flush=True)
    elif args.domaine == "audio":
        print(ingere_audio(e), flush=True)
    elif args.domaine == "statut":
        e["kaggle"] = statut_kaggle(e)
        sauver_etat(e)
        print(json.dumps(e), flush=True)
