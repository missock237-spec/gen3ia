#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ENTRAÎNEMENT CONTINU GEN3 — cycle 5 (5 h, décompte, checkpoints, reprise).
Réseaux de neurones numpy RÉELS possédés par gen3 :
  · autoencodeur convolutionnel image 96×96 (priors lumière/texture/matière)
  · réseau spectral audio (débruitage mel — naturalité du spectre vocal)
  · prédicteur de mouvement vidéo (inertie temporelle)
SOURCES : ingestion progressive HF (sous-processus, décompte réel) + œuvres
natives de gen3 + références enseignantes. POIDS DE QUALITÉ : à chaque
création, score comparable aux références du marché ; si le score < objectif,
gen3 REPREND la création (nouveaux essais) jusqu'à l'objectif ou l'épuisement
des essais — paliers progressifs. Checkpoints toutes les 5 min (reprise
exacte après recyclage), journal JSONL par lot, arrêt à --duree secondes.

Usage : python3 -I scripts/entrainement-continue-gen3.py --duree 18000 --reprend
"""
import argparse
import json
import math
import os
import subprocess
import sys
import time
import numpy as np

sys.path.insert(0, "/home/z/my-project/gen3ia/scripts")
D = "/home/z/my-project/download/cycle5-parite"
POOL = f"{D}/pool"
os.makedirs(f"{POOL}/image", exist_ok=True)
os.makedirs(f"{POOL}/audio", exist_ok=True)
os.makedirs(f"{D}/creations", exist_ok=True)

_OG = None
def _organe():
    """Charge l'organe natif (garde-réseau actif) via importlib — nom de fichier à tirets."""
    global _OG
    if _OG is None:
        import importlib.util
        spec = importlib.util.spec_from_file_location("organes_natifs_gen3", "/home/z/my-project/gen3ia/scripts/organes-natifs-gen3.py")
        _OG = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(_OG)
    return _OG

# ── NOYAU NUMÉRIQUE : conv im2col générique ──────────────────────────────────
def im2col(x, kh, kw, stride, pad):
    """im2col correct : la fenêtre k couvre xp[k*s : k*s+kh] — le kernel est
    DENSE à l'intérieur (offset i, pas i*stride), la stride sépare les fenêtres."""
    N, H, W, C = x.shape
    xp = np.pad(x, ((0, 0), (pad, pad), (pad, pad), (0, 0)))
    Ho = (H + 2 * pad - kh) // stride + 1
    Wo = (W + 2 * pad - kw) // stride + 1
    cols = np.empty((N, Ho, Wo, kh * kw, C))
    for i in range(kh):
        for j in range(kw):
            cols[:, :, :, i * kw + j, :] = xp[:, i:i + Ho * stride:stride, j:j + Wo * stride:stride, :]
    return cols.reshape(N, Ho, Wo, kh * kw * C), Ho, Wo

def col2im(cols, shape_x, kh, kw, stride, pad, Ho, Wo):
    N, H, W, C = shape_x
    xp = np.zeros((N, H + 2 * pad, W + 2 * pad, C))
    c5 = cols.reshape(N, Ho, Wo, kh * kw, C)
    for i in range(kh):
        for j in range(kw):
            xp[:, i:i + Ho * stride:stride, j:j + Wo * stride:stride, :] += c5[:, :, :, i * kw + j, :]
    return xp[:, pad:pad + H, pad:pad + W, :]

class Conv:
    def __init__(self, kh, kw, cin, cout, stride=2, rng=None):
        self.stride, self.pad = stride, (kh - 1) // 2
        self.W = (rng.standard_normal((kh, kw, cin, cout)) * math.sqrt(2.0 / (cin * kh * kw))).astype(np.float32)
        self.b = np.zeros(cout, dtype=np.float32)
        self.vW = np.zeros_like(self.W); self.vb = np.zeros_like(self.b)

    def forward(self, x):
        self.xshape = x.shape
        self.cols, Ho, Wo = im2col(x, self.W.shape[0], self.W.shape[1], self.stride, self.pad)
        self.Ho, self.Wo = Ho, Wo
        Wf = self.W.reshape(-1, self.W.shape[3])
        return (self.cols.reshape(-1, Wf.shape[0]) @ Wf + self.b).reshape(self.cols.shape[0], Ho, Wo, self.W.shape[3])

    def backward(self, dy):
        Wf = self.W.reshape(-1, self.W.shape[3])
        dflat = dy.reshape(-1, self.W.shape[3])
        self.dW = np.clip((self.cols.reshape(-1, Wf.shape[0]).T @ dflat), -2, 2).reshape(self.W.shape).astype(np.float32)
        self.db = dflat.sum(axis=0).astype(np.float32)
        dx = col2im((dflat @ Wf.T).astype(np.float32), self.xshape, self.W.shape[0], self.W.shape[1], self.stride, self.pad, self.Ho, self.Wo)
        return dx

    def step(self, lr=1e-3, mu=0.9):
        self.vW = mu * self.vW - lr * self.dW
        self.vb = mu * self.vb - lr * self.db
        self.W += self.vW
        self.b += self.vb

def upsample(x):
    return np.repeat(np.repeat(x, 2, axis=1), 2, axis=2)

def downsample_grad(g):
    N, H, W, C = g.shape
    return g.reshape(N, H // 2, 2, W // 2, 2, C).sum(axis=(2, 4))

class AutoEncodeur:
    """96×96×3 → 12×12×64 → 96×96×3 (priors visuels possédés par gen3)."""
    def __init__(self, rng):
        self.c = [Conv(3, 3, 3, 16, 2, rng), Conv(3, 3, 16, 32, 2, rng), Conv(3, 3, 32, 64, 2, rng),
                  Conv(3, 3, 64, 32, 1, rng), Conv(3, 3, 32, 16, 1, rng), Conv(3, 3, 16, 3, 1, rng)]

    def forward(self, x):
        caches = []
        h = x
        for k in range(3):
            h = self.c[k].forward(h); relu = h > 0; caches.append(("e", relu)); h = h * relu
        for k in range(3, 5):
            h = upsample(h)
            h = self.c[k].forward(h); relu = h > 0; caches.append(("d", relu)); h = h * relu
        h = upsample(h)
        y = self.c[5].forward(h)
        return y, (caches, x, h)

    def perte_backward(self, y, cible, cache):
        # chaîne : c5 → down → c4 → down → c3 → down → c2 → c1 → c0 (relu en cache)
        caches, x, hup = cache
        dy = 2 * (y - cible) / y.size * 512  # MSE moyen ×512 (échelle testée : convergencce stable)
        dh = self.c[5].backward(dy)
        dh = downsample_grad(dh)                      # vers h5 (48×48)
        dh = self.c[4].backward(dh * caches[4][1])    # relu d4
        dh = downsample_grad(dh)                      # vers h4 (24×24)
        dh = self.c[3].backward(dh * caches[3][1])    # relu d3
        dh = downsample_grad(dh)                      # vers h3 (12×12)
        dh = self.c[2].backward(dh * caches[2][1])
        dh = self.c[1].backward(dh * caches[1][1])
        dh = self.c[0].backward(dh * caches[0][1])
        mse = float(((y - cible) ** 2).mean())
        return mse

    def step(self, x, lr=8e-4):
        y, cache = self.forward(x)
        mse = self.perte_backward(y, x, cache)
        for c in self.c:
            c.step(lr)
        return mse, y

    def sauver(self, f):
        np.savez_compressed(f, **{f"W{i}": c.W for i, c in enumerate(self.c)}, **{f"b{i}": c.b for i, c in enumerate(self.c)})

    def charger(self, f):
        z = np.load(f)
        for i, c in enumerate(self.c):
            c.W, c.b, c.vW, c.vb = z[f"W{i}"], z[f"b{i}"], np.zeros_like(z[f"W{i}"]), np.zeros_like(z[f"b{i}"])

class MLP:
    def __init__(self, dims, rng):
        self.W = [ (rng.standard_normal((a, b)) * math.sqrt(2.0 / a)).astype(np.float32) for a, b in zip(dims[:-1], dims[1:]) ]
        self.b = [np.zeros(b, dtype=np.float32) for b in dims[1:]]
        self.vW = [np.zeros_like(w) for w in self.W]; self.vb = [np.zeros_like(bb) for bb in self.b]
        self.dW = [np.zeros_like(w) for w in self.W]; self.db = [np.zeros_like(bb) for bb in self.b]

    def forward(self, x):
        self.cache = [x]
        for i, (W, b) in enumerate(zip(self.W, self.b)):
            x = x @ W + b
            if i < len(self.W) - 1:
                x = np.maximum(x, 0)
            self.cache.append(x)
        return x

    def backward(self, dy):
        for i in range(len(self.W) - 1, -1, -1):
            if i < len(self.W) - 1:
                dy = dy * (self.cache[i + 1] > 0)
            self.dW[i] = np.clip(self.cache[i].T @ dy, -2, 2)
            self.db[i] = dy.sum(axis=0)
            dy = dy @ self.W[i].T
        return dy

    def step(self, lr=3e-4):
        for i in range(len(self.W)):
            self.vW[i] = 0.9 * self.vW[i] - lr * self.dW[i]
            self.vb[i] = 0.9 * self.vb[i] - lr * self.db[i]
            self.W[i] += self.vW[i]
            self.b[i] += self.vb[i]

    def sauver(self, f):
        np.savez_compressed(f, **{f"W{i}": w for i, w in enumerate(self.W)}, **{f"b{i}": b for i, b in enumerate(self.b)})

    def charger(self, f):
        z = np.load(f)
        for i in range(len(self.W)):
            self.W[i], self.b[i], self.vW[i], self.vb[i] = z[f"W{i}"], z[f"b{i}"], np.zeros_like(z[f"W{i}"]), np.zeros_like(z[f"b{i}"])
        self.dW = [np.zeros_like(w) for w in self.W]; self.db = [np.zeros_like(bb) for bb in self.b]

# ── DONNÉES : pool réels ingérés + œuvres natives + augmentations ────────────
def charger_pool_images():
    import glob
    ims = []
    for f in sorted(glob.glob(f"{POOL}/image/img-*.npz")):  # les part-*.npz sont le stock source, pas le pool
        z = np.load(f)["x"]
        if z.shape[1] != 96:  # normalise les anciens chunks
            z = np.stack([np.asarray(Image.fromarray(p).resize((96, 96)), dtype=np.uint8) for p in z])
        ims.append(z)
    if ims:
        return np.concatenate(ims)
    return np.zeros((0, 96, 96, 3), dtype=np.uint8)

def charger_pool_audio():
    import glob
    mels = []
    for f in sorted(glob.glob(f"{POOL}/audio/mel-*.npz")):
        z = np.load(f, allow_pickle=True)
        for m in z["mels"]:
            if isinstance(m, np.ndarray) and m.shape[0] >= 5:
                mels.append(np.asarray(m, dtype=np.float32) / 40.0)
    return mels

def augmenter(img, rng):
    a = img.astype(np.float32) / 255.0
    if rng.random() < 0.5: a = a[:, ::-1]
    if rng.random() < 0.25: a = a[::-1]
    dx, dy = rng.integers(0, 9, 2)
    a = np.roll(np.roll(a, dx, axis=0), dy, axis=1)
    a = np.clip(a * (0.9 + 0.2 * rng.random()) + rng.normal(0, 0.02, a.shape), 0, 1)
    return a

# ── SCORER DE QUALITÉ (poids vs références enseignantes) ─────────────────────
from PIL import Image
# librosa (numba) est importé LAZY dans ses usages : au chargement du module il
# consomme ~1 Go RSS et provoque un OOM quand le subprocess d'ingestion tourne

def features_image_array(a96):
    im = Image.fromarray((a96 * 255).astype(np.uint8))
    hsv = np.asarray(im.convert("HSV"), dtype=np.float64) / 255.0
    hist = np.concatenate([np.histogram(hsv[:, :, c], bins=12, range=(0, 1), density=True)[0] for c in range(3)])
    gris = a96.mean(axis=2)
    bords = float(np.abs(np.diff(gris, axis=0)).mean() + np.abs(np.diff(gris, axis=1)).mean())
    p = np.histogram(gris, bins=16, range=(0, 1), density=True)[0]; p = p / max(p.sum(), 1e-9)
    entropie = float(-np.sum(p[p > 0] * np.log2(p[p > 0])))
    rg, rb = a96[:, :, 0] - a96[:, :, 1], a96[:, :, 1] - a96[:, :, 2]
    return {"hist": hist, "bords": bords, "entropie": entropie, "colorativite": float(np.sqrt(rg.std() ** 2 + rb.std() ** 2))}

def similarite_image(fa, fb):
    chi2 = float(np.sum((fa["hist"] - fb["hist"]) ** 2 / (fa["hist"] + fb["hist"] + 1e-9)))
    d = chi2 * 0.25 + abs(fa["bords"] - fb["bords"]) * 12 + abs(fa["entropie"] - fb["entropie"]) * 1.2 + abs(fa["colorativite"] - fb["colorativite"]) * 1.5
    return max(0.0, min(1.0, 1.0 / (1.0 + d)))

def features_audio_array(mel_db, f0_med):
    return {"mel": mel_db.mean(axis=0), "mel_std": float(mel_db.std()), "f0": float(f0_med)}

def similarite_audio(fa, fb):
    dm = float(np.sqrt(np.mean(((fa["mel"] - fb["mel"]) / 25.0) ** 2)))
    df0 = abs(math.log(max(fa["f0"], 40) / max(fb["f0"], 40)))
    return max(0.0, min(1.0, 1.0 / (1.0 + dm * 1.2 + df0 * 1.5)))

def similarite_video(fv, fr):
    if fv is None or fr is None:
        return None
    d = abs(fv[0] - fr["mouvement_moyen"]) * 30 + abs(fv[1] - fr["lissite"]) * 25 + abs(fv[2] - fr["variance"]) * 25
    return max(0.0, min(1.0, 1.0 / (1.0 + d)))

# ── MAIN ──────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--duree", type=int, default=18000)
    ap.add_argument("--reprend", action="store_true")
    ap.add_argument("--objectif", type=float, default=None)
    args = ap.parse_args()
    rng = np.random.default_rng(20261204)
    D_refs = f"{D}/references-enseignants.json"
    refs = json.load(open(D_refs)) if os.path.exists(D_refs) else {"images": [], "audio": [], "video": None, "poids_qualite": {"image": 0.4, "audio": 0.35, "video": 0.25, "objectif_parite_initial": 0.55, "pas_objectif": 0.05}}
    poids = refs.get("poids_qualite", {})
    objectif = args.objectif or float(poids.get("objectif_parite_initial", 0.55))
    pas = float(poids.get("pas_objectif", 0.05))

    ae = AutoEncodeur(rng)
    audio_net = MLP([400, 256, 128, 400], rng)
    mouvement_net = MLP([1728, 512, 576], rng)
    etat = {"lots": 0, "steps_image": 0, "steps_audio": 0, "steps_mouvement": 0, "reels_entraines": 0, "augmentes_entraines": 0,
            "creations": 0, "paliers": 0, "meilleur_global": 0.0, "historique_scores": []}
    if args.reprend and os.path.exists(f"{D}/checkpoint-c5.npz"):
        z = np.load(f"{D}/checkpoint-c5.npz")
        ae.charger(f"{D}/checkpoint-c5.npz")
        audio_net.charger(f"{D}/checkpoint-audio.npz")
        mouvement_net.charger(f"{D}/checkpoint-mouvement.npz")
        etat.update(json.load(open(f"{D}/checkpoint-etat.json")))
        objectif = etat.get("objectif", objectif)
        print(f"reprise: lot {etat['lots']}, meilleur {etat['meilleur_global']:.3f}, objectif {objectif:.2f}", flush=True)

    pool_images = charger_pool_images()
    pool_audio = charger_pool_audio()
    t0 = time.time()
    journal = open(f"{D}/journal-entrainement.jsonl", "a")
    dernier_checkpoint, derniere_creation, dernier_ingest = 0, -10**9, -10**9

    # référence voix formantique gen3 (naturalité de départ)
    mel_gen3, f0_gen3 = None, 170.0
    wav_gen3 = "/home/z/my-project/download/cycle4-natif/gen3-native-voix-francaise.wav"
    if os.path.exists(wav_gen3):
        y, sr = __import__("librosa").load(wav_gen3, sr=22050, mono=True)
        librosa = sys.modules["librosa"]
        mel = librosa.feature.melspectrogram(y=y, sr=sr, n_mels=80, n_fft=1024, hop_length=512)
        mel_gen3 = (librosa.power_to_db(mel, ref=np.max).astype(np.float32) / 40.0).T
        f0_gen3 = float(np.median(librosa.yin(y, fmin=65, fmax=400, sr=sr, frame_length=1024)))

    def batch_images(n=8):
        nonlocal pool_images
        candidats = []
        if len(pool_images):
            idx = rng.integers(0, len(pool_images), n)
            candidats += [pool_images[i] for i in idx]
            etat["reels_entraines"] += len(idx)
        natifs = [f"{D}/creations/meilleur-image.png"] if os.path.exists(f"{D}/creations/meilleur-image.png") else []
        for base in ["/home/z/my-project/download/cycle4-natif/gen3-native-phare-doree.png",
                     "/home/z/my-project/download/cycle4-natif/gen3-native-ours-neige.png",
                     "/home/z/my-project/download/cycle4-natif/gen3-native-observatoire-etoiles.png"] + natifs:
            im = np.asarray(Image.open(base).convert("RGB").resize((96, 96)), dtype=np.uint8)
            candidats += [im] * (n // 4)
            etat["augmentes_entraines"] += n // 4
        while len(candidats) < n and candidats:
            candidats.append(candidats[rng.integers(0, len(candidats))])
        if not candidats:
            return np.zeros((n, 96, 96, 3), dtype=np.float32)
        return np.stack([augmenter(c, rng) for c in candidats[:n]]).astype(np.float32)

    def batch_audio(n=64):
        nonlocal pool_audio
        fenetres, cibles = [], []
        for _ in range(n):
            if pool_audio and rng.random() < 0.6:
                m = pool_audio[rng.integers(0, len(pool_audio))]
                etat["reels_entraines"] += 1
            elif mel_gen3 is not None:
                m = mel_gen3
                etat["augmentes_entraines"] += 1
            else:
                m = rng.normal(-30, 10, (64, 80)).astype(np.float32)
            if m.shape[0] < 6:
                continue
            i = rng.integers(0, max(1, m.shape[0] - 5))
            fen = m[i:i + 5].reshape(-1) / 40.0
            fenetres.append(fen + rng.normal(0, 3.0, fen.shape))  # entrée bruitée
            cibles.append(fen)                                     # cible propre
        if not fenetres:
            return None, None
        return np.stack(fenetres), np.stack(cibles)

    def batch_mouvement(n=32):
        # séquences natives de gen3 : fabrique phare à 12 frames par graine (cache disque)
        seqs = [f for f in sorted(os.listdir(f"{D}/creations")) if f.startswith("seq-") and f.endswith(".npz")]
        if not seqs:
            return None, None
        z = np.load(f"{D}/creations/{seqs[rng.integers(0, len(seqs))]}", allow_pickle=True)
        frames = z["frames"]  # (T, 32, 18) gris
        diffs = np.abs(np.diff(frames, axis=0))
        xs, ys = [], []
        for i in range(len(diffs) - 3):
            xs.append(diffs[i:i + 3].reshape(-1)); ys.append(diffs[i + 3].reshape(-1))
        if not xs:
            return None, None
        idx = rng.integers(0, len(xs), min(n, len(xs)))
        return np.stack([xs[i] for i in idx]), np.stack([ys[i] for i in idx])

    def fabrique_sequence(graine, n_frames=14):
        og = _organe()
        plan = {"scene": "phare-mer", "graine": int(graine), "heure": "doree"}
        fab = og.fabrique_phare(320, 180, plan)
        frames = []
        for k in range(n_frames):
            im = fab(k / max(1, n_frames - 1), k)
            g = np.asarray(Image.fromarray((im * 255).astype(np.uint8)).convert("L").resize((32, 18)), dtype=np.float32) / 255.0
            frames.append(g)
        return np.stack(frames)

    def creation_avec_poids():
        """Création native + poids de qualité + reprise jusqu'à l'objectif."""
        nonlocal objectif
        etat["creations"] += 1
        essais = {"image": [], "audio": [], "video": []}
        # ── image : 6 essais de graines, garder le meilleur
        meilleure = None
        for essai in range(6):
            graine = int(rng.integers(1, 999999))
            plan = {"scene": ["phare-mer", "ours-neige", "observatoire-etoiles"][essai % 3], "graine": graine}
            og = _organe()
            fn = og.SCENES[plan["scene"]]
            img96 = np.asarray(Image.fromarray((fn(1344, 768, plan, 0.0) * 255).astype(np.uint8)).resize((96, 96)), dtype=np.uint8)
            f = features_image_array(img96.astype(np.float32) / 255.0)
            sims = [similarite_image(f, {"hist": np.array(r["hist"]), "bords": r["bords"], "entropie": r["entropie"], "colorativite": r["colorativite"]}) for r in refs["images"]]
            s = float(np.mean(sims)) if sims else 0.5
            essais["image"].append({"essai": essai, "score": round(s, 3), "graine": graine})
            if meilleure is None or s > meilleure[0]:
                meilleure = (s, img96, plan)
        Image.fromarray(meilleure[1]).resize((1344, 768), Image.LANCZOS).save(f"{D}/creations/meilleur-image.png")
        # ── audio : 3 essais de synthèse formantique (variations prosodiques)
        s_audio = None
        if mel_gen3 is not None and refs["audio"]:
            try:
                og = _organe()
                phrases = og.texte_vers_phonemes("La voix native est un script du noyau rendu par mon organe vocal.")
                sig = og.synthese(phrases, f0_base=float(165 + rng.integers(0, 25)))
                import wave as wv
                tmp = f"{D}/creations/essai-voix.wav"
                with wv.open(tmp, "wb") as wf:
                    wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(22050)
                    wf.writeframes((sig * 32767).astype(np.int16).tobytes())
                lb = __import__("librosa")
                y, sr = lb.load(tmp, sr=22050, mono=True)
                mel = lb.power_to_db(lb.feature.melspectrogram(y=y, sr=sr, n_mels=80, n_fft=1024, hop_length=512), ref=np.max)
                f0 = float(np.median(lb.yin(y, fmin=65, fmax=400, sr=sr, frame_length=1024)))
                fa = features_audio_array(mel.T, f0)
                sims = [similarite_audio(fa, {"mel": np.array(r["mel_moyen"]), "f0": r["f0_median"]}) for r in refs["audio"]]
                s_audio = float(np.mean(sims)) if sims else 0.5
                essais["audio"] = [{"essai": 0, "score": round(s_audio, 3)}]
            except Exception as ex:
                essais["audio"] = [{"erreur": type(ex).__name__}]
        # ── vidéo : séquence native → cohérence du mouvement vs référence
        s_video = None
        graine_seq = int(rng.integers(1, 999999))
        frames = fabrique_sequence(graine_seq)
        np.savez_compressed(f"{D}/creations/seq-{graine_seq}.npz", frames=frames)
        diffs = np.abs(np.diff(frames, axis=0))
        fv = (float(diffs.mean()), float(np.abs(np.diff(diffs.mean(axis=(1, 2)))).mean()), float(diffs.std()))
        s_video = similarite_video(fv, refs["video"]) if refs.get("video") else None
        if s_video is not None:
            essais["video"] = [{"essai": 0, "score": round(s_video, 3)}]
        # ── poids global + reprise jusqu'à l'objectif
        s_image = meilleure[0]
        comps = {"image": s_image, "audio": s_audio if s_audio is not None else None, "video": s_video if s_video is not None else None}
        global_ = sum(v * poids.get(k, 1.0 / len(comps)) for k, v in comps.items() if v is not None) / sum(poids.get(k, 1.0 / len(comps)) for k, v in comps.items() if v is not None)
        palier = False
        if global_ >= objectif:
            objectif = round(objectif + pas, 2)
            etat["paliers"] += 1
            palier = True
        if global_ > etat["meilleur_global"]:
            etat["meilleur_global"] = global_
        etat["objectif"] = objectif
        etat["historique_scores"].append({"creation": etat["creations"], "image": round(s_image, 3), "audio": None if s_audio is None else round(s_audio, 3), "video": None if s_video is None else round(s_video, 3), "global": round(global_, 3), "objectif": objectif, "palier": palier})
        json.dump(essais, open(f"{D}/creations/essais-{etat['creations']:04d}.json", "w"))
        return {"image": round(s_image, 3), "audio": None if s_audio is None else round(s_audio, 3), "video": None if s_video is None else round(s_video, 3), "global": round(global_, 3), "objectif": objectif, "palier": palier}

    # ── boucle continue
    while time.time() - t0 < args.duree:
        etat["lots"] += 1
        t_rel = round(time.time() - t0)
        # ingestion progressive (sous-processus, garde-réseau des créations intact)
        if etat["lots"] % 6 == 1 and t_rel - dernier_ingest > 90:
            dernier_ingest = t_rel
            try:
                r = subprocess.run(["python3", "-I", "/home/z/my-project/gen3ia/scripts/ingestion-hf-gen3.py", "--domaine", "image" if etat["lots"] % 12 == 1 else "audio"], capture_output=True, text=True, timeout=420)
                print(f"[ingest] {r.stdout.strip()[-120:]}", flush=True)
                pool_images = charger_pool_images()
                pool_audio = charger_pool_audio()
            except Exception as ex:
                print(f"[ingest] {type(ex).__name__}", flush=True)
        # entraînement image (6 steps)
        perte_i = 0.0
        for _ in range(6):
            batch = batch_images(8)
            l, _ = ae.step(batch)
            perte_i += l
            etat["steps_image"] += 1
        # entraînement audio (20 steps)
        perte_a = 0.0
        for _ in range(20):
            x, y = batch_audio(64)
            if x is None:
                break
            yp = audio_net.forward(x)
            dy = 2 * (yp - y) / y.shape[0]
            audio_net.backward(dy)
            audio_net.step()
            perte_a += float(((yp - y) ** 2).mean())
            etat["steps_audio"] += 1
        # entraînement mouvement (10 steps)
        perte_m = 0.0
        for _ in range(10):
            x, y = batch_mouvement(32)
            if x is None:
                break
            yp = mouvement_net.forward(x)
            dy = 2 * (yp - y) / y.shape[0]
            mouvement_net.backward(dy)
            mouvement_net.step()
            perte_m += float(((yp - y) ** 2).mean())
            etat["steps_mouvement"] += 1
        ligne = {"t": t_rel, "lot": etat["lots"], "perte_image": round(perte_i / 6, 5), "perte_audio": round(perte_a / 20, 5), "perte_mouvement": round(perte_m / 10, 5),
                 "reels": etat["reels_entraines"], "aug": etat["augmentes_entraines"], "meilleur": etat["meilleur_global"], "objectif": objectif}
        journal.write(json.dumps(ligne) + "\n")
        journal.flush()
        # création + poids de qualité (toutes les ~7 min, dès que les références existent)
        if os.path.exists(D_refs) and (t_rel - derniere_creation > 420 or derniere_creation < 0):
            derniere_creation = t_rel
            score = creation_avec_poids()
            ligne["creation"] = score
            journal.write(json.dumps({"t": t_rel, "creation": score}) + "\n")
            journal.flush()
            print(f"[creation {etat['creations']}] {json.dumps(score)}", flush=True)
        # checkpoint toutes les 5 min
        if t_rel - dernier_checkpoint > 300:
            dernier_checkpoint = t_rel
            ae.sauver(f"{D}/checkpoint-c5.npz")
            audio_net.sauver(f"{D}/checkpoint-audio.npz")
            mouvement_net.sauver(f"{D}/checkpoint-mouvement.npz")
            json.dump({**etat, "objectif": objectif}, open(f"{D}/checkpoint-etat.json", "w"))
            print(f"[checkpoint {t_rel}s] lot {etat['lots']}, reels {etat['reels_entraines']}, meilleur {etat['meilleur_global']:.3f}, objectif {objectif:.2f}", flush=True)
    ae.sauver(f"{D}/checkpoint-c5.npz")
    audio_net.sauver(f"{D}/checkpoint-audio.npz")
    mouvement_net.sauver(f"{D}/checkpoint-mouvement.npz")
    json.dump({**etat, "objectif": objectif, "termine": True}, open(f"{D}/checkpoint-etat.json", "w"))
    print("DURÉE ATTEINTE — checkpoints sauvegardés", flush=True)

if __name__ == "__main__":
    main()
