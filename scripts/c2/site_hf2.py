#!/usr/bin/env python3
"""Remédiation HF : corrige les échecs de la vague 1 avec les bons ids/configs
(gated stack -> alternatives publiques, scripts non supportés -> parquets,
configs renommées) + nouvelles sources MIT/GitHub pour les templates web."""
import json
import os
import threading

import requests

from common import C2, log, jlog, count, save_manifest, out

HF_TOKEN = os.environ.get("HF_TOKEN")
from datasets import load_dataset  # noqa: E402

ERREURS = []
L = threading.Lock()


def ld(*a, **k):
    k.setdefault("token", HF_TOKEN)
    return load_dataset(*a, **k)


def fail(site, source, exc):
    with L:
        ERREURS.append(f"{source}: {type(exc).__name__}: {str(exc)[:150]}")
    log(f"[{site}] ÉCHEC {source}: {type(exc).__name__}: {str(exc)[:120]}")


def echantillon(ds, n):
    it = iter(ds)
    return [next(it) for _ in range(n)]


# ------------------------------------------------ vision/robot (corrections)
def w_vision2():
    site = "hf_vision_robot"
    # droid : autre id + honnêteté si gated
    try:
        ds = ld("droid/droid", split="train", streaming=True)
        for r in echantillon(ds, 300):
            jlog(out(site, "droid.jsonl"),
                 {"src": "droid/droid", "type": "robotique_episode",
                  "licence": "voir fiche droid",
                  "episode": {k: str(v)[:120] for k, v in
                              list(r.items())[:12]}})
        log(f"[{site}] droid OK: {count(out(site,'droid.jsonl'))}")
    except Exception as e:
        fail(site, "droid/droid", e)
    # COCO en parquet (le script COCO.py n'est plus supporté)
    for dsid, tag, n in [("detection-datasets/coco", "coco_detect", 2000)]:
        try:
            ds = ld(dsid, split="train", streaming=True)
            for r in echantillon(ds, n):
                objs = r.get("objects") or {}
                jlog(out(site, f"{tag}.jsonl"),
                     {"src": dsid, "type": "vision_detection",
                      "licence": "COCO (Flickr CC)",
                      "categories": [str(c) for c in
                                     (objs.get("category") or [])[:8]],
                     "taille": str(r.get("image", {}).get("size", ""))[:60]})
            log(f"[{site}] {dsid} OK: {count(out(site, f'{tag}.jsonl'))}")
        except Exception as e:
            fail(site, dsid, e)
    # légendes d'images (BLIP/flickr/COCO captions en parquet)
    ok = False
    for dsid, n in [("nlphuji/coco_captions_25k", 1500),
                    ("Multimodal-Fatima/COCO_train", 1500),
                    ("sayakpaul/coco-30-val-2014", 1500)]:
        try:
            ds = ld(dsid, split="train", streaming=True)
            for r in echantillon(ds, n):
                cap = (r.get("caption") or r.get("captions") or
                       r.get("sentences") or "")
                if isinstance(cap, list):
                    cap = cap[0]
                jlog(out(site, "captions_img.jsonl"),
                     {"src": dsid, "type": "vision_texte",
                      "licence": "COCO/flickr (CC)",
                      "caption": str(cap)[:300]})
            log(f"[{site}] {dsid}: {count(out(site,'captions_img.jsonl'))}")
            ok = True
            break
        except Exception as e:
            fail(site, dsid, e)
    if not ok:
        fail(site, "captions d'images", Exception("aucun candidat"))


# ------------------------------------------------ code (corrections)
def w_code2():
    site = "hf_code"
    # CodeSearchNet : miroir neulab (l'id officiel a un .huggingface.yaml cassé)
    for cfg, n in [("python", 600), ("javascript", 600), ("php", 400),
                   ("go", 300), ("java", 300), ("ruby", 200)]:
        try:
            ds = ld("neulab/code_search_net", cfg, split="train",
                    streaming=True)
            n_ok = 0
            for r in echantillon(ds, n * 2):
                doc = str(r.get("docstring") or "")
                if len(doc) < 40:
                    continue
                jlog(out(site, "codesearchnet.jsonl"),
                     {"src": "neulab/code_search_net", "type": "code_fonction",
                      "licence": "MIT (CodeSearchNet)", "lang": cfg,
                      "docstring": doc[:400],
                      "code": str(r.get("func_code_string", ""))[:1000]})
                n_ok += 1
                if n_ok >= n:
                    break
            log(f"[{site}] csn/{cfg}: {n_ok}")
        except Exception as e:
            fail(site, f"neulab/csn/{cfg}", e)
    # The Stack gated -> alternatives publiques de code avec descriptions
    for dsid, n, tag in [("nampdn-ai/tiny-codes", 1500, "tiny_codes"),
                         ("nickrosh/Evol-Instruct-Code-80k-v1", 1500,
                          "evol_code")]:
        try:
            ds = ld(dsid, split="train", streaming=True)
            for r in echantillon(ds, n):
                jlog(out(site, f"{tag}.jsonl"),
                     {"src": dsid, "type": "code_instruction",
                      "licence": "voir fiche (public)",
                      "instruction": str(r.get("prompt") or
                                         r.get("instruction") or "")[:400],
                      "sortie": str(r.get("response") or
                                    r.get("output") or "")[:1200]})
            log(f"[{site}] {dsid}: {count(out(site, f'{tag}.jsonl'))}")
        except Exception as e:
            fail(site, dsid, e)
    # templates web MIT (startbootstrap) via GitHub API publique
    try:
        h = {"User-Agent": "gen3ia-collecte"}
        r = requests.get("https://api.github.com/repos/StartBootstrap/"
                         "startbootstrap/contents/", headers=h, timeout=40)
        themes = [d["name"] for d in r.json() if d.get("type") == "dir"][:40]
        n_ok = 0
        for t in themes:
            try:
                f = requests.get(f"https://api.github.com/repos/StartBootstrap/"
                                 f"startbootstrap/contents/{t}/dist/index.html",
                                 headers=h, timeout=30).json()
                if f.get("content"):
                    import base64
                    code = base64.b64decode(f["content"]).decode("utf-8",
                                                                 "ignore")
                    if len(code) > 500:
                        jlog(out(site, "templates_web.jsonl"),
                             {"src": "StartBootstrap/startbootstrap (MIT)",
                              "type": "code_web_template",
                              "licence": "MIT",
                              "theme": t, "code": code[:4000]})
                        n_ok += 1
            except Exception:
                continue
        log(f"[{site}] templates web MIT: {n_ok}")
    except Exception as e:
        fail(site, "startbootstrap", e)


# ------------------------------------------------ voix (corrections)
def w_voix2():
    site = "hf_voix"
    # LibriSpeech : bonne config "clean"
    try:
        ds = ld("openslr/librispeech_asr", "clean", split="validation",
                streaming=True)
        n = 0
        for r in echantillon(ds, 500):
            jlog(out(site, "librispeech.jsonl"),
                 {"src": "openslr/librispeech_asr", "type": "voix_transcript",
                  "licence": "CC-BY-4.0",
                  "texte": str(r.get("text", ""))[:300]})
            n += 1
        log(f"[{site}] librispeech clean OK: {n}")
    except Exception as e:
        fail(site, "librispeech clean", e)
    # Common Voice fr : split "test" (train vide) ; sinon MLS french
    ok = False
    try:
        ds = ld("mozilla-foundation/common_voice_17_0", "fr", split="test",
                streaming=True)
        n = 0
        for r in echantillon(ds, 500):
            jlog(out(site, "common_voice_fr.jsonl"),
                 {"src": "mozilla-foundation/common_voice_17_0",
                  "type": "voix_transcript_fr", "licence": "CC-0",
                  "texte": str(r.get("sentence", ""))[:300],
                  "accent": str(r.get("accent", ""))})
            n += 1
        log(f"[{site}] common_voice_17 fr test OK: {n}")
        ok = True
    except Exception as e:
        fail(site, "cv17 fr test", e)
    if not ok:
        try:
            ds = ld("facebook/multilingual_librispeech", "french",
                    split="test", streaming=True)
            n = 0
            for r in echantillon(ds, 500):
                jlog(out(site, "common_voice_fr.jsonl"),
                     {"src": "facebook/multilingual_librispeech (fr)",
                      "type": "voix_transcript_fr", "licence": "CC-BY-4.0",
                      "texte": str(r.get("text", ""))[:300]})
                n += 1
            log(f"[{site}] MLS french OK: {n}")
        except Exception as e:
            fail(site, "MLS french", e)
    # LibriTTS : candidats
    for dsid in ["ylacombe/libritts_cleaned", "lepoolssd/libritts",
                 "abdusahin/libritts_cleaned"]:
        try:
            ds = ld(dsid, split="test_clean", streaming=True)
            n = 0
            for r in echantillon(ds, 300):
                jlog(out(site, "libritts.jsonl"),
                     {"src": dsid, "type": "voix_transcript",
                      "licence": "LibriTTS (recherche)",
                      "texte": str(r.get("text_original") or
                                   r.get("text", ""))[:300]})
                n += 1
            log(f"[{site}] libritts ({dsid}): {n}")
            break
        except Exception as e:
            fail(site, dsid, e)
    # FLEURS (Google) : français + langues africaines, parquet public
    for cfg in ["fr_fr", "am_et", "ha_ng", "sw_ke", "yo_ng", "ig_ng"]:
        try:
            ds = ld("google/fleurs", cfg, split="test", streaming=True)
            n = 0
            for r in echantillon(ds, 150):
                jlog(out(site, "fleurs.jsonl"),
                     {"src": "google/fleurs", "type": "voix_transcript_multi",
                      "licence": "CC-BY-4.0", "langue": cfg,
                      "texte": str(r.get("transcription", ""))[:300]})
                n += 1
            log(f"[{site}] fleurs/{cfg}: {n}")
        except Exception as e:
            fail(site, f"fleurs/{cfg}", e)
    # Aya : config "aya_dataset"
    langues = {"fra_Latn": 150, "amh_Ethi": 150, "hau_Latn": 150,
               "yor_Latn": 150, "swh_Latn": 150, "wol_Latn": 100,
               "ibo_Latn": 100}
    try:
        ds = ld("CohereForAI/aya_collection", "aya_dataset", split="train",
                streaming=True)
        pris = {k: 0 for k in langues}
        for r in ds:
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
        log(f"[{site}] aya OK: {sum(pris.values())} ({pris})")
    except Exception as e:
        fail(site, "aya_dataset", e)


# ------------------------------------------------ musique (corrections)
def w_musique2():
    site = "hf_musique"
    # NSynth candidats
    for dsid, cfg in [("tanganke/nsynth", None), ("chriskhanhahn/nsynth", None),
                      ("salesforce/nsynth", "validation")]:
        try:
            kw = dict(split="test", streaming=True)
            ds = ld(dsid, cfg, **kw) if cfg else ld(dsid, **kw)
            n = 0
            for r in echantillon(ds, 300):
                jlog(out(site, "nsynth.jsonl"),
                     {"src": dsid, "type": "instrument_note",
                      "licence": "CC-BY-4.0",
                      "instrument": str(r.get("instrument_family_str", "")),
                      "pitch": str(r.get("pitch", ""))})
                n += 1
            log(f"[{site}] nsynth ({dsid}): {n}")
            break
        except Exception as e:
            fail(site, dsid, e)
    # AudioCaps candidats HF + CSV GitHub
    ok = False
    for dsid in ["endrerk/audiocaps", "cvendor/audiocaps",
                 "Biggers/audiocaps", "lucadiliello/audiocaps"]:
        try:
            ds = ld(dsid, split="train", streaming=True)
            n = 0
            for r in echantillon(ds, 2000):
                jlog(out(site, "audiocaps.jsonl"),
                     {"src": dsid, "type": "son_desc", "licence": "AudioCaps",
                      "caption": str(r.get("caption") or r.get("text",
                                                               ""))[:300]})
                n += 1
            log(f"[{site}] audiocaps ({dsid}): {n}")
            ok = True
            break
        except Exception as e:
            fail(site, dsid, e)
    if not ok:
        for url in ["https://raw.githubusercontent.com/XinhaoMei/"
                    "audio-text_pretrain/master/data/AudioCaps/v1/"
                    "audio_caps.csv",
                    "https://raw.githubusercontent.com/xiaomi-ralf/"
                    "tango2/main/data/audiocaps/train.csv"]:
            try:
                t = requests.get(url, timeout=40).text
                n = 0
                for line in t.splitlines()[:46000]:
                    parts = line.split(",")
                    if len(parts) >= 3:
                        jlog(out(site, "audiocaps.jsonl"),
                             {"src": url.rsplit("/", 1)[-1], "type": "son_desc",
                              "licence": "AudioCaps (CC)",
                              "caption": parts[-1][:300],
                              "ytid": parts[0][:40]})
                        n += 1
                if n:
                    log(f"[{site}] audiocaps CSV: {n}")
                    ok = True
                    break
            except Exception as e:
                fail(site, f"audiocaps csv {url[-40:]}", e)
    # MTG-Jamendo : variantes de chemins du dépôt
    for path in ["/data/autotagging/moodtheme/train.tsv",
                 "/data/splits/autotagging/moodtheme/train.tsv",
                 "/splits/autotagging/moodtheme/train.tsv"]:
        try:
            t = requests.get("https://raw.githubusercontent.com/MTG/"
                             "mtg-jamendo-dataset/master" + path,
                             timeout=40).text
            if not t or "<" in t[:200]:
                raise ValueError("contenu non-TSV")
            n = 0
            for line in t.splitlines()[1:40000]:
                parts = line.split()
                if len(parts) >= 3:
                    jlog(out(site, "mtg_jamendo.jsonl"),
                         {"src": "mtg-jamendo", "type": "musique_tags",
                          "licence": "CC (jamendo libre de droits)",
                          "track_id": parts[0][:40], "tags": parts[2][:200]})
                    n += 1
            if n:
                log(f"[{site}] mtg-jamendo: {n}")
                break
        except Exception as e:
            fail(site, f"mtg {path}", e)


def collect():
    workers = {"vision2": w_vision2, "code2": w_code2, "voix2": w_voix2,
               "musique2": w_musique2}
    ths = {k: threading.Thread(target=f, daemon=True)
           for k, f in workers.items()}
    for t in ths.values():
        t.start()
    for t in ths.values():
        t.join()
    save_manifest("huggingface_v2", {"site": "huggingface_v2",
                                     "erreurs": ERREURS})
    return ERREURS


if __name__ == "__main__":
    collect()
