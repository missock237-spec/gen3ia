#!/usr/bin/env python3
"""Vague 3 HF : (1) cast Audio(decode=False) pour contourner torchcodec ;
(2) résolution des ids de datasets par l'API du Hub HF au lieu de deviner ;
(3) Aya/FLEURS/LibriSpeech/MLS avec le bon chemin ; (4) templates web MIT
(GitHub) corrigés ; (5) MTG/AudioCaps par variantes d'URL."""
import json
import os
import threading
import time

from common import C2, log, jlog, count, save_manifest, out

HF_TOKEN = os.environ.get("HF_TOKEN")
from datasets import load_dataset  # noqa: E402
from datasets.features import Audio  # noqa: E402

ERREURS = []
L = threading.Lock()
DEADLINE = time.time() + 1500  # 25 min max pour toute la vague


def fail(site, source, exc):
    with L:
        ERREURS.append(f"{source}: {type(exc).__name__}: {str(exc)[:150]}")
    log(f"[{site}] ÉCHEC {source}: {type(exc).__name__}: {str(exc)[:120]}")


def echantillon(ds, n, limite_s=240):
    it = iter(ds)
    res, t0 = [], time.time()
    while len(res) < n:
        if time.time() - t0 > limite_s:
            break
        try:
            res.append(next(it))
        except StopIteration:
            break
    return res


def ld_audio(*a, **k):
    """Charge et neutralise le décodage audio (torchcodec absent)."""
    ds = load_dataset(*a, token=HF_TOKEN, **k)
    try:
        ds = ds.cast_column("audio", Audio(decode=False))
    except Exception:
        pass
    return ds


def sauver_generique(rows, path, src, tipe, licence):
    n = 0
    for r in rows:
        obs = {}
        for k, v in list(r.items())[:10]:
            s = str(v)
            obs[k] = s[:300] if len(s) > 300 else s
        jlog(path, {"src": src, "type": tipe, "licence": licence, "obs": obs})
        n += 1
    return n


def resoudre(requete, n, path, tipe, licence, cfg=None, split="train"):
    """Trouve un dataset non-gated via l'API Hub et en extrait n enregistrements."""
    try:
        from huggingface_hub import HfApi
        api = HfApi(token=HF_TOKEN)
        cands = [d.id for d in api.list_datasets(search=requete, limit=8)]
    except Exception as e:
        fail("hf3", f"hub search {requete}", e)
        return 0
    for dsid in cands:
        if time.time() > DEADLINE:
            break
        try:
            ds = load_dataset(dsid, cfg, split=split, streaming=True,
                              token=HF_TOKEN) if cfg else \
                load_dataset(dsid, split=split, streaming=True, token=HF_TOKEN)
            rows = echantillon(ds, n)
            n_ok = sauver_generique(rows, path, dsid, tipe, licence)
            if n_ok >= min(n, 20):
                log(f"[hf3] {requete} -> {dsid}: {n_ok}")
                return n_ok
        except Exception:
            continue
    fail("hf3", f"hub search {requete}", Exception("aucun candidat viable"))
    return 0


# ------------------------------------------------------------ voix (fix audio)
def w_voix3():
    site = "hf_voix"
    try:
        ds = ld_audio("openslr/librispeech_asr", "clean", split="validation",
                      streaming=True)
        n = 0
        for r in echantillon(ds, 500):
            jlog(out(site, "librispeech.jsonl"),
                 {"src": "openslr/librispeech_asr", "type": "voix_transcript",
                  "licence": "CC-BY-4.0",
                  "texte": str(r.get("text", ""))[:300]})
            n += 1
        log(f"[hf3] librispeech clean: {n}")
    except Exception as e:
        fail(site, "librispeech", e)
    ok = False
    try:
        ds = ld_audio("facebook/multilingual_librispeech", "french",
                      split="test", streaming=True)
        n = 0
        for r in echantillon(ds, 500):
            jlog(out(site, "voix_fr.jsonl"),
                 {"src": "facebook/multilingual_librispeech (french)",
                  "type": "voix_transcript_fr", "licence": "CC-BY-4.0",
                  "texte": str(r.get("text", ""))[:300]})
            n += 1
        log(f"[hf3] MLS french: {n}")
        ok = n > 0
    except Exception as e:
        fail(site, "MLS french", e)
    if not ok:
        # Common Voice : config 13_0 test (17_0 réorganisé)
        for ver in ["common_voice_13_0", "common_voice_11_0-13_0"]:
            try:
                ds = ld_audio(f"mozilla-foundation/{ver}", "fr",
                              split="test", streaming=True)
                n = 0
                for r in echantillon(ds, 500):
                    jlog(out(site, "voix_fr.jsonl"),
                         {"src": ver, "type": "voix_transcript_fr",
                          "licence": "CC-0",
                          "texte": str(r.get("sentence", ""))[:300]})
                    n += 1
                if n:
                    log(f"[hf3] {ver} fr: {n}")
                    break
            except Exception as e:
                fail(site, ver, e)
    # LibriTTS / voix humaine via résolution Hub
    resoudre("libritts", 300, out(site, "libritts.jsonl"),
             "voix_transcript", "LibriTTS (recherche)", split="test")
    # FLEURS : français + langues africaines (fix decode)
    for cfg in ["fr_fr", "am_et", "ha_ng", "sw_ke", "yo_ng", "ig_ng"]:
        try:
            ds = ld_audio("google/fleurs", cfg, split="test", streaming=True)
            n = 0
            for r in echantillon(ds, 150):
                jlog(out(site, "fleurs.jsonl"),
                     {"src": "google/fleurs", "type": "voix_transcript_multi",
                      "licence": "CC-BY-4.0", "langue": cfg,
                      "texte": str(r.get("transcription", ""))[:300]})
                n += 1
            log(f"[hf3] fleurs/{cfg}: {n}")
        except Exception as e:
            fail(site, f"fleurs/{cfg}", e)
    # Aya
    langues = {"fra_Latn": 150, "amh_Ethi": 150, "hau_Latn": 150,
               "yor_Latn": 150, "swh_Latn": 150, "wol_Latn": 100,
               "ibo_Latn": 100}
    try:
        ds = load_dataset("CohereForAI/aya_collection", "aya_dataset",
                          split="train", streaming=True, token=HF_TOKEN)
        pris = {k: 0 for k in langues}
        for r in echantillon(ds, 30000, limite_s=300):
            l = str(r.get("language", ""))
            if l in langues and pris[l] < langues[l]:
                jlog(out(site, "aya.jsonl"),
                     {"src": "CohereForAI/aya_collection",
                      "type": "multilingue", "licence": "CC-BY-NC-4.0",
                      "langue": l,
                      "source": str(r.get("source", ""))[:400],
                      "target": str(r.get("target", ""))[:400]})
                pris[l] += 1
                if all(pris[k] >= v for k, v in langues.items()):
                    break
        log(f"[hf3] aya: {sum(pris.values())} ({pris})")
    except Exception as e:
        fail(site, "aya", e)


# ------------------------------------------------------------ vision/code/musique
def w_vision3():
    site = "hf_vision_robot"
    resoudre("coco captions", 1500, out(site, "captions_img.jsonl"),
             "vision_texte", "COCO/flickr (CC)")
    resoudre("coco object detection", 1500, out(site, "coco_detect.jsonl"),
             "vision_detection", "COCO (Flickr CC)")
    resoudre("flickr30k", 800, out(site, "blip_flickr.jsonl"),
             "vision_texte", "CC-BY-NC-2.0 (flickr30k)")


def w_code3():
    site = "hf_code"
    resoudre("code_search_net", 2400, out(site, "codesearchnet.jsonl"),
             "code_fonction", "MIT (CodeSearchNet)")
    # templates web MIT (GitHub) — corrigé
    try:
        import requests
        h = {"User-Agent": "gen3ia-collecte"}
        r = requests.get("https://api.github.com/repos/BlackrockDigital/"
                         "startbootstrap/contents/", headers=h, timeout=40)
        if r.status_code != 200 or not isinstance(r.json(), list):
            raise ValueError(f"GitHub API {r.status_code}")
        themes = [d["name"] for d in r.json() if d.get("type") == "dir"][:40]
        n_ok = 0
        import base64
        for t in themes:
            f = requests.get(f"https://api.github.com/repos/BlackrockDigital/"
                             f"startbootstrap/contents/{t}/dist/index.html",
                             headers=h, timeout=30)
            if f.status_code != 200:
                continue
            j = f.json()
            if j.get("content"):
                code = base64.b64decode(j["content"]).decode("utf-8", "ignore")
                if len(code) > 500:
                    jlog(out(site, "templates_web.jsonl"),
                         {"src": "startbootstrap (MIT)", "type":
                          "code_web_template", "licence": "MIT",
                          "theme": t, "code": code[:4000]})
                    n_ok += 1
        log(f"[hf3] templates web MIT: {n_ok}")
    except Exception as e:
        fail(site, "startbootstrap", e)


def w_musique3():
    site = "hf_musique"
    resoudre("audiocaps", 2000, out(site, "audiocaps.jsonl"), "son_desc",
             "AudioCaps (CC)")
    resoudre("nsynth", 300, out(site, "nsynth.jsonl"), "instrument_note",
             "CC-BY-4.0")
    # MTG-Jamendo : variantes d'URL
    import requests
    for path in ["/data/autotagging/moodtheme/train.tsv",
                 "/data/splits/autotagging/moodtheme/train.tsv",
                 "/data/autotagging/moodtheme/val.tsv",
                 "/data/autotagging/genre/train.tsv"]:
        try:
            t = requests.get("https://raw.githubusercontent.com/MTG/"
                             "mtg-jamendo-dataset/master" + path,
                             timeout=40).text
            if not t or "<" in t[:200] or "404" in t[:20]:
                raise ValueError("non-TSV")
            n = 0
            for line in t.splitlines()[1:40000]:
                parts = line.split()
                if len(parts) >= 3:
                    jlog(out(site, "mtg_jamendo.jsonl"),
                         {"src": "mtg-jamendo", "type": "musique_tags",
                          "licence": "CC (jamendo)", "track_id": parts[0][:40],
                          "tags": parts[2][:200]})
                    n += 1
            if n:
                log(f"[hf3] mtg-jamendo ({path}): {n}")
                break
        except Exception as e:
            fail(site, f"mtg {path}", e)


def collect():
    workers = {"voix3": w_voix3, "vision3": w_vision3, "code3": w_code3,
               "musique3": w_musique3}
    ths = {k: threading.Thread(target=f, daemon=True)
           for k, f in workers.items()}
    for t in ths.values():
        t.start()
    for t in ths.values():
        t.join()
    save_manifest("huggingface_v3", {"site": "huggingface_v3",
                                     "erreurs": ERREURS})
    return ERREURS


if __name__ == "__main__":
    collect()
