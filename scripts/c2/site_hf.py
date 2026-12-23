#!/usr/bin/env python3
"""Site 1 — Hugging Face : 4 workers parallèles sur UN SEUL site.
  worker 1 vision/robotique : droid, open_x_embodiment (lerobot bridge),
          COCO, BLIP/flickr30k, mini-imagenet
  worker 2 code             : the-stack (v2→v1→smol), code_search_net,
          CodeAlpaca-20k, Rico
  worker 3 voix             : LibriSpeech, Common Voice fr, LibriTTS,
          Aya (fr + langues africaines)
  worker 4 musique          : MusicCaps, MTG-Jamendo, NSynth, AudioCaps,
          AudioSet (métadonnées Google)
Chaque source : candidats en chaîne, compte exact, licence par enregistrement.
Les sources indisponibles (gated/auth requise) sont journalisées honnêtement."""
import io
import json
import os
import threading

import requests

from common import C2, log, jlog, count, save_manifest, out

HF_TOKEN = os.environ.get("HF_TOKEN")
import soundfile as sf  # noqa: E402
from datasets import load_dataset  # noqa: E402

ERREURS = []
LOCKS = threading.Lock()


def ld(*a, **k):
    k.setdefault("token", HF_TOKEN)
    return load_dataset(*a, **k)


def fail(site, source, exc, alt=""):
    msg = f"{source}: {type(exc).__name__}: {str(exc)[:160]} {alt}".strip()
    with LOCKS:
        ERREURS.append(msg)
    log(f"[{site}] ÉCHEC {msg}")


def echantillon(ds, n):
    """Premiers n éléments d'un dataset (éventuellement streaming)."""
    it = iter(ds)
    return [next(it) for _ in range(n)]


# ---------------------------------------------------------------- worker 1
def w_vision_robot():
    site = "hf_vision_robot"
    # 1) DROID (priorité utilisateur) — contrôles robots
    try:
        ds = ld("droid/droid-100k", split="train", streaming=True)
        for r in echantillon(ds, 300):
            jlog(out(site, "droid.jsonl"),
                 {"src": "droid/droid-100k", "type": "robotique_episode",
                  "licence": "voir fiche droid", "episode": {k: str(v)[:120]
                  for k, v in list(r.items())[:12]}})
        log(f"[{site}] droid OK: {count(out(site,'droid.jsonl'))}")
    except Exception as e:
        fail(site, "droid/droid-100k", e, "(accès probablement gated)")
    # 2) Open X-Embodiment via lerobot (bridge_orig = Bridge data d'OxE)
    for dsid, n in [("lerobot/bridge_orig", 1500),
                    ("lerobot/aloha_sim_insertion_human", 300)]:
        try:
            ds = ld(dsid, split="train", streaming=True)
            tag = dsid.split("/")[-1]
            for r in echantillon(ds, n):
                jlog(out(site, f"oxe_{tag}.jsonl"),
                     {"src": dsid, "type": "robotique_traj",
                      "licence": "open_x_embodiment/lerobot",
                      "obs": {k: str(v)[:100] for k, v in
                              list(r.items())[:10]}})
            log(f"[{site}] {dsid} OK: {count(out(site, f'oxe_{tag}.jsonl'))}")
        except Exception as e:
            fail(site, dsid, e)
    # 3) COCO — détection d'objets + légendes
    try:
        ds = ld("HuggingFaceM4/COCO", split="train", streaming=True)
        for r in echantillon(ds, 2000):
            caps = r.get("captions") or r.get("sentids") or []
            jlog(out(site, "coco.jsonl"),
                 {"src": "HuggingFaceM4/COCO", "type": "vision_texte",
                  "licence": "COCO (Flickr CC)",
                  "image_id": str(r.get("image_id", r.get("img_id", ""))),
                  "captions": [str(c)[:200] for c in
                               (caps if isinstance(caps, list)
                                else [str(r.get("caption", ""))][:1])]})
        log(f"[{site}] coco OK: {count(out(site,'coco.jsonl'))}")
    except Exception as e:
        fail(site, "HuggingFaceM4/COCO", e)
    # 4) BLIP / flickr30k — image + texte
    try:
        ds = ld("nlphuji/flickr30k", split="test", streaming=True)
        for r in echantillon(ds, 1500):
            jlog(out(site, "blip_flickr.jsonl"),
                 {"src": "nlphuji/flickr30k", "type": "vision_texte",
                  "licence": "CC-BY-NC-2.0 (flickr30k)",
                  "caption": str(r.get("caption", ""))[:300],
                  "sentids": [str(s)[:200] for s in
                              (r.get("sentids") or [])[:2]]})
        log(f"[{site}] flickr30k OK: {count(out(site,'blip_flickr.jsonl'))}")
    except Exception as e:
        fail(site, "nlphuji/flickr30k", e)
    # 5) mini-ImageNet (vision générale) + spéc ImageNet-1k complet
    try:
        ds = ld("timm/mini-imagenet", split="train", streaming=True)
        for r in echantillon(ds, 1000):
            jlog(out(site, "imagenet_mini.jsonl"),
                 {"src": "timm/mini-imagenet", "type": "vision_classif",
                  "licence": "ImageNet (research, gated 1.4M imgs)",
                  "label": str(r.get("label", ""))})
        log(f"[{site}] mini-imagenet OK: "
            f"{count(out(site,'imagenet_mini.jsonl'))}")
    except Exception as e:
        fail(site, "timm/mini-imagenet", e)


# ---------------------------------------------------------------- worker 2
def w_code():
    site = "hf_code"
    # 1) The Stack v2 → v1 → smol (HTML/CSS/JS/React/Next.js)
    ok = False
    for dsid, cfg, n, lic in [
            ("bigcode/the-stack-v2", None, 1200, "stack-v2 (voir licences)"),
            ("bigcode/the-stack", "javascript", 800, "the-stack v1 (opt-out)"),
            ("bigcode/the-stack-smol", "javascript", 800, "the-stack-smol")]:
        try:
            kw = dict(split="train", streaming=True)
            if cfg:
                ds = ld(dsid, cfg, **kw)
            else:
                ds = ld(dsid, **kw)
                keep = {"html", "css", "javascript", "typescript", "jsx",
                        "tsx"}
                ds = (r for r in ds
                      if (r.get("language") or "").lower() in keep)
            for r in echantillon(ds, n):
                code = str(r.get("content") or r.get("hexsha") or "")[:1200]
                if len(code) < 80:
                    continue
                jlog(out(site, "stack.jsonl"),
                     {"src": dsid, "type": "code_web",
                      "licence": lic,
                      "lang": str(r.get("language") or cfg or ""),
                      "repo": str(r.get("repo_name", ""))[:120],
                      "code": code})
            c = count(out(site, "stack.jsonl"))
            if c:
                log(f"[{site}] {dsid} OK: {c}")
                ok = True
                break
        except Exception as e:
            fail(site, dsid, e)
    if not ok:
        fail(site, "the-stack (tous candidats)", Exception("aucun accessible"))
    # 2) CodeSearchNet — fonctions + docstrings (python, js, php, go, java, ruby)
    for cfg, n in [("python", 600), ("javascript", 600), ("php", 400),
                   ("go", 300), ("java", 300), ("ruby", 200)]:
        try:
            ds = ld("code_search_net", cfg, split="train", streaming=True)
            n_ok = 0
            for r in echantillon(ds, n * 2):
                doc = str(r.get("docstring") or "")
                if len(doc) < 40:
                    continue
                jlog(out(site, "codesearchnet.jsonl"),
                     {"src": "code_search_net", "type": "code_fonction",
                      "licence": "MIT (CodeSearchNet)", "lang": cfg,
                      "docstring": doc[:400],
                      "code": str(r.get("func_code_string", ""))[:1000]})
                n_ok += 1
                if n_ok >= n:
                    break
            log(f"[{site}] csn/{cfg}: {n_ok}")
        except Exception as e:
            fail(site, f"code_search_net/{cfg}", e)
    # 3) CodeAlpaca-20k — instructions -> code
    try:
        ds = ld("sahil2801/CodeAlpaca-20k", split="train")
        for r in ds:
            jlog(out(site, "codealpaca.jsonl"),
                 {"src": "sahil2801/CodeAlpaca-20k", "type": "code_instruction",
                  "licence": "Apache-2.0",
                  "instruction": str(r.get("instruction", ""))[:400],
                  "sortie": str(r.get("output", ""))[:1200]})
        log(f"[{site}] codealpaca OK: {count(out(site,'codealpaca.jsonl'))}")
    except Exception as e:
        fail(site, "sahil2801/CodeAlpaca-20k", e)
    # 4) Rico — captures d'écran apps + UI (candidats HF, sinon URL Columbia)
    for dsid in ["Yuxiang007/rico", "smartcat/Rico"]:
        try:
            ds = ld(dsid, split="train", streaming=True)
            for r in echantillon(ds, 300):
                jlog(out(site, "rico.jsonl"),
                     {"src": dsid, "type": "ui_ecran",
                      "licence": "Rico (research)",
                      "obs": {k: str(v)[:120] for k, v in
                              list(r.items())[:8]}})
            log(f"[{site}] rico ({dsid}): {count(out(site,'rico.jsonl'))}")
            break
        except Exception as e:
            fail(site, dsid, e)


# ---------------------------------------------------------------- worker 3
def w_voix():
    site = "hf_voix"
    # 1) LibriSpeech clean100 — voix anglaise propre
    try:
        ds = ld("openslr/librispeech_asr", "clean100", split="validation",
                streaming=True)
        n = 0
        for r in echantillon(ds, 500):
            jlog(out(site, "librispeech.jsonl"),
                 {"src": "openslr/librispeech_asr", "type": "voix_transcript",
                  "licence": "CC-BY-4.0",
                  "texte": str(r.get("text", ""))[:300],
                  "id": str(r.get("id", ""))})
            n += 1
            if n == 10:
                a = r.get("audio")
                if a and a.get("array") is not None:
                    try:
                        sf.write(out(site, f"ls_{n}.wav"),
                                 a["array"], a["sampling_rate"])
                    except Exception:
                        pass
        log(f"[{site}] librispeech OK: {count(out(site,'librispeech.jsonl'))}")
    except Exception as e:
        fail(site, "openslr/librispeech_asr/clean100", e)
    # 2) Common Voice FR — Mozilla (gated) -> miroirs publics
    ok = False
    for dsid, cfg in [("mozilla-foundation/common_voice_17_0", "fr"),
                      ("fsicoli/common_voice_17_0", "fr"),
                      ("mozilla-foundation/common_voice_11_0", "fr")]:
        try:
            ds = ld(dsid, cfg, split="train", streaming=True)
            n = 0
            for r in echantillon(ds, 500):
                jlog(out(site, "common_voice_fr.jsonl"),
                     {"src": dsid, "type": "voix_transcript_fr",
                      "licence": "CC-0",
                      "texte": str(r.get("sentence", r.get("text", "")))[:300],
                      "accent": str(r.get("accent", ""))})
                n += 1
                if n == 10:
                    a = r.get("audio")
                    if a and a.get("array") is not None:
                        try:
                            sf.write(out(site, f"cv_{n}.wav"),
                                     a["array"], a["sampling_rate"])
                        except Exception:
                            pass
            if n:
                log(f"[{site}] common_voice fr ({dsid}): {n}")
                ok = True
                break
        except Exception as e:
            fail(site, f"{dsid}/fr", e)
    if not ok:
        fail(site, "common_voice_fr", Exception("aucun candidat accessible"))
    # 3) LibriTTS — parole humaine pour la voix de gen3
    try:
        ds = ld("ylacombe/libritts", split="test_clean", streaming=True)
        n = 0
        for r in echantillon(ds, 300):
            jlog(out(site, "libritts.jsonl"),
                 {"src": "ylacombe/libritts", "type": "voix_transcript",
                  "licence": "LibriTTS (CC-BY-4.0-like)",
                  "texte": str(r.get("text_original", ""))[:300],
                  "speaker": str(r.get("speaker_id", ""))})
            n += 1
            if n == 10:
                a = r.get("audio")
                if a and a.get("array") is not None:
                    try:
                        sf.write(out(site, f"lt_{n}.wav"),
                                 a["array"], a["sampling_rate"])
                    except Exception:
                        pass
        log(f"[{site}] libritts OK: {count(out(site,'libritts.jsonl'))}")
    except Exception as e:
        fail(site, "ylacombe/libritts", e)
    # 4) Aya — 100+ langues dont le français et langues africaines
    langues = {"fra_Latn": 150, "amh_Ethi": 150, "hau_Latn": 150,
               "yor_Latn": 150, "swh_Latn": 150, "wol_Latn": 100,
               "ibo_Latn": 100}
    try:
        ds = ld("CohereForAI/aya_collection", split="train", streaming=True)
        pris = {k: 0 for k in langues}
        for r in ds:
            l = str(r.get("language", ""))
            if l in langues and pris[l] < langues[l]:
                jlog(out(site, "aya.jsonl"),
                     {"src": "CohereForAI/aya_collection", "type": "multilingue",
                      "licence": "CC-BY-NC-4.0 (aya)",
                      "langue": l,
                      "source_lang": str(r.get("source_language", ""))[:80],
                      "target_lang": str(r.get("target_language", ""))[:80]})
                pris[l] += 1
                if all(pris[k] >= v for k, v in langues.items()):
                    break
        log(f"[{site}] aya OK: {sum(pris.values())} ({pris})")
    except Exception as e:
        fail(site, "CohereForAI/aya_collection", e)


# ---------------------------------------------------------------- worker 4
def w_musique():
    site = "hf_musique"
    # 1) MusicCaps — 5 500 musiques avec descriptions
    try:
        ds = ld("google/musiccaps", split="train")
        for r in ds:
            jlog(out(site, "musiccaps.jsonl"),
                 {"src": "google/musiccaps", "type": "musique_desc",
                  "licence": "musiccaps (YouTube IDs + captions)",
                  "ytid": str(r.get("ytid", "")),
                  "caption": str(r.get("caption", ""))[:300],
                  "aspects": str(r.get("aspect_list", ""))[:200]})
        log(f"[{site}] musiccaps OK: {count(out(site,'musiccaps.jsonl'))}")
    except Exception as e:
        fail(site, "google/musiccaps", e)
    # 2) MTG-Jamendo — 55k musiques libre de droits + tags (TSV GitHub)
    for tag in ["moodtheme", "genre"]:
        try:
            url = ("https://raw.githubusercontent.com/MTG/mtg-jamendo-dataset/"
                   f"master/data/autotagging/{tag}/train.tsv")
            t = requests.get(url, timeout=60).text
            n = 0
            for line in t.splitlines()[1:40000]:
                parts = line.split()
                if len(parts) >= 3:
                    jlog(out(site, f"mtg_{tag}.jsonl"),
                         {"src": "mtg-jamendo", "type": "musique_tags",
                          "licence": "CC (jamendo libre de droits)",
                          "track_id": parts[0][:40],
                          "tags": parts[2][:200]})
                    n += 1
            log(f"[{site}] mtg/{tag}: {n}")
        except Exception as e:
            fail(site, f"mtg-jamendo/{tag}", e)
    # 3) NSynth — 300k notes d'instruments
    try:
        ds = ld("salesforce/nsynth", "validation", split="test",
                streaming=True)
        n = 0
        for r in echantillon(ds, 300):
            jlog(out(site, "nsynth.jsonl"),
                 {"src": "salesforce/nsynth", "type": "instrument_note",
                  "licence": "CC-BY-4.0",
                  "instrument": str(r.get("instrument_family_str", "")),
                  "pitch": str(r.get("pitch", "")),
                  "velocity": str(r.get("velocity", ""))})
            n += 1
            if n == 10:
                a = r.get("audio")
                if a and a.get("array") is not None:
                    try:
                        sf.write(out(site, f"ns_{n}.wav"),
                                 a["array"], a["sampling_rate"])
                    except Exception:
                        pass
        log(f"[{site}] nsynth OK: {count(out(site,'nsynth.jsonl'))}")
    except Exception as e:
        fail(site, "salesforce/nsynth", e)
    # 4) AudioCaps — sons de la vie réelle décrits
    ok = False
    for dsid, cfg in [("Doehyun/audiocaps", None), ("panoyo9828/audiocaps", None)]:
        try:
            kw = dict(split="train", streaming=True)
            ds = ld(dsid, cfg, **kw) if cfg else ld(dsid, **kw)
            for r in echantillon(ds, 2000):
                jlog(out(site, "audiocaps.jsonl"),
                     {"src": dsid, "type": "son_desc",
                      "licence": "AudioCaps (CC)",
                      "caption": str(r.get("caption", r.get("text", "")))[:300]})
            log(f"[{site}] audiocaps ({dsid}): "
                f"{count(out(site,'audiocaps.jsonl'))}")
            ok = True
            break
        except Exception as e:
            fail(site, dsid, e)
    if not ok:
        fail(site, "audiocaps", Exception("aucun candidat accessible"))
    # 5) AudioSet (Google) — ontologie + segments (métadonnées publiques)
    try:
        r = requests.get("https://raw.githubusercontent.com/audioset/ontology/"
                         "master/ontology.json", timeout=60)
        for o in r.json():
            jlog(out(site, "audioset_ontologie.jsonl"),
                 {"src": "audioset/ontology", "type": "son_ontologie",
                  "licence": "CC-BY-4.0 (Google)",
                  "id": str(o.get("id", ""))[:40],
                  "nom": str(o.get("name", ""))[:120]})
        log(f"[{site}] audioset ontologie OK: "
            f"{count(out(site,'audioset_ontologie.jsonl'))}")
    except Exception as e:
        fail(site, "audioset/ontology", e)
    try:
        t = requests.get("http://storage.googleapis.com/us_audioset/"
                         "youtube_corpus/v1.0/balanced_train_segments.csv",
                         timeout=90).text
        n = 0
        for line in t.splitlines()[3:15003]:
            jlog(out(site, "audioset_segments.jsonl"),
                 {"src": "audioset/balanced_train", "type": "son_clip_meta",
                  "licence": "AudioSet (YouTube IDs)",
                  "ligne": line[:200]})
            n += 1
        log(f"[{site}] audioset segments: {n}")
    except Exception as e:
        fail(site, "audioset/balanced_train_segments", e)


def collect():
    os.makedirs(C2, exist_ok=True)
    workers = {"vision_robot": w_vision_robot, "code": w_code,
               "voix": w_voix, "musique": w_musique}
    ths = {k: threading.Thread(target=f, daemon=True)
           for k, f in workers.items()}
    for t in ths.values():
        t.start()
    for t in ths.values():
        t.join()
    manifest = {"site": "huggingface", "workers": list(workers),
                "erreurs": ERREURS}
    save_manifest("huggingface", manifest)
    return manifest


if __name__ == "__main__":
    m = collect()
    print(json.dumps(m, ensure_ascii=False, indent=2))
