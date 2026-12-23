#!/usr/bin/env python3
"""Vague 4 — séquentielle (les threads parallèles meurent silencieusement sur
le streaming HF) : Aya, FLEURS (decode=False), resolvers AudioCaps/NSynth/
LibriTTS/COCO-detection/flickr, templates web MIT via archive tar.gz."""
import json
import os
import tarfile
import time

import requests

from common import C2, log, jlog, count, save_manifest, out

HF_TOKEN = os.environ.get("HF_TOKEN")
from datasets import load_dataset  # noqa: E402
from datasets.features import Audio  # noqa: E402

DEADLINE = time.time() + 1500


def ld_audio(*a, **k):
    ds = load_dataset(*a, token=HF_TOKEN, **k)
    try:
        ds = ds.cast_column("audio", Audio(decode=False))
    except Exception:
        pass
    return ds


def echantillon(ds, n, limite_s=240):
    it, res, t0 = iter(ds), [], time.time()
    while len(res) < n:
        if time.time() - t0 > limite_s or time.time() > DEADLINE:
            break
        try:
            res.append(next(it))
        except StopIteration:
            break
    return res


def sauver(rows, path, src, tipe, licence):
    n = 0
    for r in rows:
        obs = {k: (str(v)[:300]) for k, v in list(r.items())[:10]}
        jlog(path, {"src": src, "type": tipe, "licence": licence, "obs": obs})
        n += 1
    return n


def resoudre(requete, n, path, tipe, licence, cfg=None, split="train"):
    from huggingface_hub import HfApi
    try:
        cands = [d.id for d in HfApi(token=HF_TOKEN)
                 .list_datasets(search=requete, limit=8)]
    except Exception as e:
        log(f"[hf4] ÉCHEC hub search {requete}: {str(e)[:120]}")
        return 0
    for dsid in cands:
        if time.time() > DEADLINE:
            break
        try:
            ds = load_dataset(dsid, cfg, split=split, streaming=True,
                              token=HF_TOKEN) if cfg else \
                load_dataset(dsid, split=split, streaming=True, token=HF_TOKEN)
            n_ok = sauver(echantillon(ds, n), path, dsid, tipe, licence)
            if n_ok >= min(n, 20):
                log(f"[hf4] {requete} -> {dsid}: {n_ok}")
                return n_ok
        except Exception:
            continue
    log(f"[hf4] ÉCHEC {requete}: aucun candidat viable")
    return 0


def main():
    site = "hf_voix"
    # ---- Aya (fr + langues africaines) ----
    langues = {"fra_Latn": 150, "amh_Ethi": 150, "hau_Latn": 150,
               "yor_Latn": 150, "swh_Latn": 150, "wol_Latn": 100,
               "ibo_Latn": 100}
    try:
        ds = load_dataset("CohereForAI/aya_collection", "aya_dataset",
                          split="train", streaming=True, token=HF_TOKEN)
        r0 = next(iter(ds))
        lang_key = ("language" if "language" in r0 else
                    "source_language" if "source_language" in r0 else
                    "sub_dataset_name")
        pris = {k: 0 for k in langues}
        for r in echantillon(ds, 30000, limite_s=420):
            l = str(r.get(lang_key, ""))
            if l in langues and pris[l] < langues[l]:
                jlog(out(site, "aya.jsonl"),
                     {"src": "CohereForAI/aya_collection",
                      "type": "multilingue", "licence": "CC-BY-NC-4.0",
                      "langue": l,
                      "source": str(r.get("inputs", ""))[:400],
                      "target": str(r.get("targets", ""))[:400]})
                pris[l] += 1
                if all(pris[k] >= v for k, v in langues.items()):
                    break
        log(f"[hf4] aya: {sum(pris.values())} ({pris})")
    except Exception as e:
        log(f"[hf4] ÉCHEC aya: {type(e).__name__}: {str(e)[:140]}")
    # ---- FLEURS ----
    for cfg in ["fr_fr", "am_et", "sw_ke", "yo_ng", "ig_ng", "ha_ng"]:
        try:
            ds = ld_audio("google/fleurs", cfg, split="test", streaming=True)
            n = 0
            for r in echantillon(ds, 150):
                jlog(out(site, "fleurs.jsonl"),
                     {"src": "google/fleurs", "type": "voix_transcript_multi",
                      "licence": "CC-BY-4.0", "langue": cfg,
                      "texte": str(r.get("transcription", ""))[:300]})
                n += 1
            log(f"[hf4] fleurs/{cfg}: {n}")
        except Exception as e:
            log(f"[hf4] ÉCHEC fleurs/{cfg}: {type(e).__name__}: "
                f"{str(e)[:120]}")
    # ---- resolvers restants ----
    resoudre("audiocaps", 2000, out("hf_musique", "audiocaps.jsonl"),
             "son_desc", "AudioCaps (CC)")
    resoudre("nsynth", 300, out("hf_musique", "nsynth.jsonl"),
             "instrument_note", "CC-BY-4.0")
    resoudre("libritts", 300, out("hf_voix", "libritts.jsonl"),
             "voix_transcript", "LibriTTS (recherche)", split="test")
    resoudre("coco detection", 1500, out("hf_vision_robot", "coco_detect.jsonl"),
             "vision_detection", "COCO (Flickr CC)")
    resoudre("flickr30k", 800, out("hf_vision_robot", "blip_flickr.jsonl"),
             "vision_texte", "CC-BY-NC-2.0 (flickr30k)")
    # ---- templates web MIT via tarball (contourne l'API 403) ----
    try:
        tgz = os.path.join(C2, "startbootstrap.tar.gz")
        r = requests.get("https://codeload.github.com/BlackrockDigital/"
                         "startbootstrap/tar.gz/refs/heads/master",
                         timeout=120)
        r.raise_for_status()
        with open(tgz, "wb") as f:
            f.write(r.content)
        n_ok = 0
        with tarfile.open(tgz, "r:gz") as tf:
            for m in tf.getmembers():
                if m.name.count("/") == 2 and m.name.endswith(
                        ("/dist/index.html")) and m.size > 500:
                    theme = m.name.split("/")[1]
                    code = tf.extractfile(m).read().decode("utf-8", "ignore")
                    if len(code) > 500:
                        jlog(out("hf_code", "templates_web.jsonl"),
                             {"src": "startbootstrap (MIT)",
                              "type": "code_web_template", "licence": "MIT",
                              "theme": theme, "code": code[:4000]})
                        n_ok += 1
                if n_ok >= 40 or time.time() > DEADLINE:
                    break
        log(f"[hf4] templates web MIT: {n_ok}")
    except Exception as e:
        log(f"[hf4] ÉCHEC templates: {type(e).__name__}: {str(e)[:140]}")
    save_manifest("huggingface_v4", {"site": "hf4", "fin": True})


if __name__ == "__main__":
    main()
