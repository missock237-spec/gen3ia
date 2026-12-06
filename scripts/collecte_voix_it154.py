"""COLLECTE VOIX it.154 v2 — banque de voix multi-catégories (datasets publics).

v2 : la v1 mourait au timeout (streaming HF ligne-à-ligne trop lent). Ici :
- ESC-50 : zip GitHub karolpiczak/ESC-50 (master) → traitement LOCAL, la
  catégorie est encodée dans le nom de fichier (fold-source-take-category.wav) ;
- FLEURS fr_fr : UN shard parquet de refs/convert/parquet via huggingface_hub,
  lu localement (pyarrow) — audio flac décodé par soundfile (pas torchcodec) ;
- Kaggle : recherche « child speech » (petit dataset si dispo).
Tout en cache disque, RAM ≈ 100 Mo, traitement local rapide.

Sorties : data/banque-voix/banque-voix-it154.json, data/echantillons/voix/*.wav,
lib/neural/tts/plages-voix-it154.ts, scripts/out/it154/voix-resume.json.
"""
import io
import json
import os
import wave
import zipfile

import numpy as np
import requests
import soundfile as sf

GEN3 = "/home/z/my-project/gen3ia"
OUT_JSON = f"{GEN3}/data/banque-voix/banque-voix-it154.json"
ECH = f"{GEN3}/data/echantillons/voix"
RESUME = "/home/z/my-project/scripts/out/it154/voix-resume.json"
TS_OUT = f"{GEN3}/lib/neural/tts/plages-voix-it154.ts"
TMP = "/home/z/my-project/scripts/out/it154"
KAGGLE_TOKEN = os.environ.get("KAGGLE_TOKEN", "")

FS = 16_000
FMIN, FMAX = 55, 900
ESC50_URL = "https://github.com/karolpiczak/ESC-50/archive/master.zip"
ESC_CIBLES = {
    "crying_baby": "bebe",
    "children_playing": "enfant_ambiance",
    "dog": "chien", "cat": "chat", "cow": "vache",
    "sheep": "mouton", "rooster": "coq", "frog": "grenouille",
}
PLAFOND_CLIPS = 14
PLAFOND_FLEURS = 18


def resampler(x: np.ndarray, fs_in: int, fs_out: int = FS) -> np.ndarray:
    if x.ndim > 1:
        x = x.mean(axis=1)
    if fs_in == fs_out:
        return x.astype(np.float32)
    n_out = int(round(len(x) * fs_out / fs_in))
    idx = np.linspace(0, len(x) - 1, n_out)
    return np.interp(idx, np.arange(len(x)), x).astype(np.float32)


def f0_frames(x: np.ndarray, fs: int = FS) -> list[float]:
    n = int(0.04 * fs)
    hop = int(0.02 * fs)
    lo, hi = int(fs / FMAX), min(int(fs / FMIN), n - 1)
    f0s: list[float] = []
    for i in range(0, len(x) - n, hop):
        fr = x[i: i + n]
        if float(np.sqrt(np.mean(fr ** 2))) < 0.012:
            continue
        fr = fr - fr.mean()
        ac = np.correlate(fr, fr, "full")[n - 1:]
        if ac[0] <= 0:
            continue
        ac = ac / ac[0]
        seg = ac[lo:hi]
        if len(seg) == 0:
            continue
        k = int(np.argmax(seg)) + lo
        if ac[k] > 0.35:
            f0s.append(fs / k)
    return f0s


def stats_f0(f0s: list[float]) -> dict | None:
    if len(f0s) < 8:
        return None
    a = np.array(f0s)
    return {
        "mediane": round(float(np.median(a)), 1),
        "p25": round(float(np.percentile(a, 25)), 1),
        "p75": round(float(np.percentile(a, 75)), 1),
        "trames_voisees": len(f0s),
    }


def ecrire_wav(chemin: str, x: np.ndarray, fs: int = FS) -> None:
    os.makedirs(os.path.dirname(chemin), exist_ok=True)
    with wave.open(chemin, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(fs)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def collecter_esc50(banque: dict) -> None:
    cible = f"{TMP}/esc50.zip"
    if not (os.path.exists(cible) and os.path.getsize(cible) > 1e6):
        print("  téléchargement ESC-50 (GitHub)…", flush=True)
        r = requests.get(ESC50_URL, timeout=420, stream=True)
        r.raise_for_status()
        recu = 0
        with open(cible, "wb") as f:
            for m in r.iter_content(1 << 20):
                f.write(m)
                recu += len(m)
        print(f"  téléchargé {recu/1e6:.0f} Mo", flush=True)
    recus: dict[str, list[dict]] = {}
    cat_par_fichier: dict[str, str] = {}
    with zipfile.ZipFile(cible) as z:
        # la catégorie réelle est dans data/esc50.csv (le nom de fichier porte
        # un NUMÉRO de cible, pas le nom — bug v2 : toutes les catégories
        # étaient ignorées).
        csv_noms = [n for n in z.namelist() if n.endswith("esc50.csv")]
        if csv_noms:
            import csv as csv_mod

            lecteur = csv_mod.DictReader(io.StringIO(z.read(csv_noms[0]).decode("utf-8")))
            for ligne in lecteur:
                cat_par_fichier[ligne["filename"]] = ligne["category"]
        wavs = [n for n in z.namelist() if n.endswith(".wav") and "/audio/" in n]
        print(f"  {len(wavs)} clips ESC-50 locaux, {len(cat_par_fichier)} catégories chargées", flush=True)
        for n in sorted(wavs):
            base = os.path.basename(n)
            cat = cat_par_fichier.get(base, "")
            cle = ESC_CIBLES.get(cat)
            if not cle or len(recus.get(cle, [])) >= PLAFOND_CLIPS:
                continue
            try:
                x, fs = sf.read(io.BytesIO(z.read(n)), dtype="float32")
            except Exception:
                continue
            x = resampler(x, fs)
            st = stats_f0(f0_frames(x))
            if not st:
                continue
            recus.setdefault(cle, []).append({"f0": st, "duree": round(len(x) / FS, 2), "id": base})
            if cle not in banque_echantillons and 1.5 <= len(x) / FS <= 5.0:
                seg = x[: int(min(4.0, len(x) / FS) * FS)]
                ecrire_wav(f"{ECH}/{cle}-1.wav", seg)
                banque_echantillons.add(cle)
                print(f"  échantillon {cle}: F0 {st['mediane']} Hz", flush=True)
    for cle, clips in recus.items():
        valides = [c for c in clips if c["f0"]]
        if not valides:
            continue
        f0s = [c["f0"]["mediane"] for c in valides]
        banque[cle] = {
            "source": "karolpiczak/ESC-50 (GitHub, split complet)",
            "licence": "CC-BY-NC-3.0 (usage interne d'entraînement)",
            "type": "son environnemental étiqueté",
            "clips_analyses": len(valides),
            "f0_mediane_population": round(float(np.median(f0s)), 1),
            "f0_p25_population": round(float(np.percentile(f0s, 25)), 1),
            "f0_p75_population": round(float(np.percentile(f0s, 75)), 1),
            "clips": valides,
        }
    print(f"  ESC-50 terminé: { {k: len(v) for k, v in recus.items()} }", flush=True)


banque_echantillons: set[str] = set()


def collecter_fleurs(banque: dict) -> None:
    """UN shard parquet de la conversion HF, lu localement (pyarrow)."""
    from huggingface_hub import HfApi, hf_hub_download

    print("  FLEURS: résolution du shard parquet…", flush=True)
    api = HfApi()
    try:
        fichiers = api.list_repo_files("google/fleurs", repo_type="dataset", revision="refs/convert/parquet")
    except Exception as exc:
        print(f"  listing parquet échec: {exc} — FLEURS ignoré", flush=True)
        return
    cands = [f for f in fichiers if "fr_fr/train" in f and f.endswith(".parquet")]
    if not cands:
        cands = [f for f in fichiers if "fr_fr" in f and "train" in f and f.endswith(".parquet")]
    if not cands:
        print(f"  aucun parquet fr_fr trouvé ({len(fichiers)} fichiers) — FLEURS ignoré", flush=True)
        return
    shard = sorted(cands)[0]
    print(f"  shard: {shard}", flush=True)
    local = hf_hub_download("google/fleurs", shard, repo_type="dataset", revision="refs/convert/parquet")
    import pyarrow.parquet as pq

    pf = pq.ParquetFile(local)
    cols = pf.schema_arrow.names
    print(f"  colonnes: {cols}", flush=True)
    if "gender" not in cols:
        print("  PAS de colonne gender — FLEURS ignoré (pas de classification arbitraire)", flush=True)
        return
    par_genre: dict[str, list[dict]] = {"femme": [], "homme": []}
    for batch in pf.iter_batches(batch_size=64, columns=["audio", "gender"]):
        d = batch.to_pydict()
        for brut_binaire, genre in zip(d["audio"], d["gender"]):
            g = str(genre).lower()
            # MAPPING VÉRIFIÉ PAR MESURE (v3) : le shard porte "0"/"1" ; les
            # clips "0" mesurent ~131 Hz (voix d'homme) et "1" ~232 Hz (voix
            # de femme) — l'assumption 0=female de la v1 était inversée.
            g = "homme" if g in ("male", "0") else ("femme" if g in ("female", "1") else "")
            if not g:
                continue
            if len(par_genre["femme"]) >= PLAFOND_FLEURS and len(par_genre["homme"]) >= PLAFOND_FLEURS:
                break
            if len(par_genre[g]) >= PLAFOND_FLEURS:
                continue
            octets = brut_binaire.get("bytes") if isinstance(brut_binaire, dict) else brut_binaire
            if not octets:
                continue
            try:
                x, fs = sf.read(io.BytesIO(octets), dtype="float32")
            except Exception:
                continue
            x = resampler(x, fs)
            if len(x) < 1.5 * FS:
                continue
            st = stats_f0(f0_frames(x))
            if not st:
                continue
            par_genre[g].append({"f0": st, "duree": round(len(x) / FS, 2)})
        if len(par_genre["femme"]) >= PLAFOND_FLEURS and len(par_genre["homme"]) >= PLAFOND_FLEURS:
            break
    for genre, cle in (("femme", "femme_francaise"), ("homme", "homme_francais")):
        clips = par_genre[genre]
        if not clips:
            continue
        f0s = [c["f0"]["mediane"] for c in clips]
        banque[cle] = {
            "source": f"google/fleurs (fr_fr, parquet shard {os.path.basename(shard)})",
            "licence": "CC-BY-4.0",
            "type": "parole adulte française (genre étiqueté par le dataset)",
            "clips_analyses": len(clips),
            "f0_mediane_population": round(float(np.median(f0s)), 1),
            "f0_p25_population": round(float(np.percentile(f0s, 25)), 1),
            "f0_p75_population": round(float(np.percentile(f0s, 75)), 1),
            "clips": clips,
        }
    print(f"  FLEURS terminé: femme={len(par_genre['femme'])}, homme={len(par_genre['homme'])}", flush=True)


def collecter_enfant_kaggle(banque: dict) -> None:
    if not KAGGLE_TOKEN:
        return
    try:
        r = requests.get(
            "https://www.kaggle.com/api/v1/datasets/list",
            params={"search": "child speech", "sortBy": "votes", "pageSize": 10},
            headers={"Authorization": f"Bearer {KAGGLE_TOKEN}"},
            timeout=30,
        )
        cible = None
        for x in r.json():
            mo = (x.get("totalBytes") or 0) / 1e6
            ref_l = x["ref"].lower()
            # filtre par NOM : la v2 avait ramassé une base de parole adulte
            # (« mexican-emotional-speech ») simplement parce qu'elle matchait
            # « speech » — le ref doit contenir child/kid/enfant.
            if 2 < mo <= 200 and any(m in ref_l for m in ("child", "kid", "enfant")):
                cible = x["ref"]
                break
        print(f"  Kaggle child speech: {cible}", flush=True)
        if not cible:
            return
        # VALIDATION PAR MESURE : un dataset d'enfants doit donner une F0
        # médiane dans la plage parole d'enfant (~220-380 Hz). La v2 avait
        # accepté une base de parole adulte mexicaine (240 Hz est du F0
        # d'adulte féminin) — rejet automatique hors plage.
        f0_du_dataset: list[float] = []
        def f0_mediane_dataset(clips_locaux: list[dict]) -> float | None:
            if not clips_locaux:
                return None
            return float(np.median([c["f0"]["mediane"] for c in clips_locaux]))
        cible_f = f"{TMP}/enfant-kaggle.zip"
        if not (os.path.exists(cible_f) and os.path.getsize(cible_f) > 1e5):
            resp = requests.get(
                f"https://www.kaggle.com/api/v1/datasets/download/{cible}",
                headers={"Authorization": f"Bearer {KAGGLE_TOKEN}"},
                timeout=300, stream=True,
            )
            if resp.status_code != 200:
                print(f"  HTTP {resp.status_code} — ignoré", flush=True)
                return
            recu = 0
            with open(cible_f, "wb") as f:
                for m in resp.iter_content(1 << 20):
                    f.write(m)
                    recu += len(m)
                    if recu > 200 * (1 << 20):
                        break
        clips: list[dict] = []
        with zipfile.ZipFile(cible_f) as z:
            wavs = [n for n in z.namelist() if n.lower().endswith(".wav") and not n.startswith("__MACOSX")][:40]
            for n in wavs:
                try:
                    x, fs = sf.read(io.BytesIO(z.read(n)), dtype="float32")
                except Exception:
                    continue
                x = resampler(x, fs)
                st = stats_f0(f0_frames(x))
                if not st:
                    continue
                clips.append({"f0": st, "duree": round(len(x) / FS, 2), "id": os.path.basename(n)})
                if len(clips) == 1 and len(x) / FS >= 1.5:
                    ecrire_wav(f"{ECH}/enfant_parole-1.wav", x[: int(min(4.0, len(x) / FS) * FS)])
                if len(clips) >= 16:
                    break
        med = f0_mediane_dataset(clips)
        if len(clips) >= 8 and med is not None and 250 <= med <= 350:
            f0s = [c["f0"]["mediane"] for c in clips]
            banque["enfant_parole"] = {
                "source": f"kaggle/{cible}",
                "licence": "métadonnées Kaggle (usage interne)",
                "type": "parole d'enfant (validée par F0)",
                "clips_analyses": len(clips),
                "f0_mediane_population": round(float(np.median(f0s)), 1),
                "f0_p25_population": round(float(np.percentile(f0s, 25)), 1),
                "f0_p75_population": round(float(np.percentile(f0s, 75)), 1),
                "clips": clips,
            }
        elif med is not None:
            print(f"  rejeté : F0 médiane {med:.0f} Hz hors plage enfant (220-380 Hz)", flush=True)
    except Exception as exc:
        print(f"  child speech échec: {type(exc).__name__}: {exc}", flush=True)


def ecrire_ts(banque: dict) -> None:
    lignes = [
        "/**",
        " * PLAGES F0 RÉELLES PAR CATÉGORIE DE VOIX — it.154 (GÉNÉRÉ).",
        " * Mesurées par autocorrélation sur les datasets publics consignés",
        " * dans data/banque-voix/banque-voix-it154.json. Le créateur de voix",
        " * échantillonne DANS ces plages : les voix créées restent dans la",
        " * plage acoustique réellement observée — connaissance du monde.",
        " */",
        "",
        "export interface PlageVoix {",
        "  f0Mediane: number;",
        "  f0P25: number;",
        "  f0P75: number;",
        "  echantillons: number;",
        "  source: string;",
        "  licence: string;",
        "  type: string;",
        "}",
        "",
        "export const PLAGES_VOIX_IT154: Record<string, PlageVoix> = {",
    ]
    for cle, v in sorted(banque.items()):
        lignes.append(
            f'  "{cle}": {{ f0Mediane: {v["f0_mediane_population"]}, f0P25: {v["f0_p25_population"]}, '
            f'f0P75: {v["f0_p75_population"]}, echantillons: {v["clips_analyses"]}, '
            f'source: {json.dumps(v["source"])}, licence: {json.dumps(v["licence"])}, type: {json.dumps(v["type"])} }},'
        )
    lignes.append("} as const;")
    os.makedirs(os.path.dirname(TS_OUT), exist_ok=True)
    with open(TS_OUT, "w") as f:
        f.write("\n".join(lignes) + "\n")
    print(f"TS écrit: {TS_OUT} ({len(banque)} catégories)", flush=True)


def main() -> None:
    os.makedirs(TMP, exist_ok=True)
    os.makedirs(ECH, exist_ok=True)
    banque: dict = {}
    collecter_esc50(banque)
    collecter_fleurs(banque)
    collecter_enfant_kaggle(banque)
    if "enfant_parole" not in banque:
        banque["enfant_parole"] = {
            "source": "hypothèse de littérature (F0 enfant 250-350 Hz) — AUCUNE donnée réelle récoltée",
            "licence": "n/a",
            "type": "HYPOTHÈSE (non-mesurée)",
            "clips_analyses": 0,
            "f0_mediane_population": 290.0,
            "f0_p25_population": 250.0,
            "f0_p75_population": 350.0,
            "clips": [],
        }
    banque_meta = {
        "date": "2026-12-06",
        "methode": "F0 par autocorrélation (trames 40 ms, seuil 0.35), 16 kHz mono",
        "categories": banque,
    }
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, "w") as f:
        json.dump(banque_meta, f, ensure_ascii=False, indent=1)
    resume = {c: {"mediane": b["f0_mediane_population"], "clips": b["clips_analyses"], "source": b["source"]} for c, b in banque.items()}
    with open(RESUME, "w") as f:
        json.dump(resume, f, ensure_ascii=False, indent=1)
    ecrire_ts(banque)
    print("BANQUE:", json.dumps(resume, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
