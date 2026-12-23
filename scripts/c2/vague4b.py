import os, time, json
from common import out, log, jlog, save_manifest
from datasets import load_dataset
HF_TOKEN = os.environ.get("HF_TOKEN")
PARTIE = os.environ.get("PARTIE", "1")

def echantillon(ds, n, limite_s=300):
    it, res, t0 = iter(ds), [], time.time()
    while len(res) < n and time.time()-t0 < limite_s:
        try: res.append(next(it))
        except StopIteration: break
    return res

if PARTIE == "1":  # aya + fleurs (colonnes audio supprimées)
    try:
        ds = load_dataset("CohereForAI/aya_collection","aya_dataset",split="train",streaming=True,token=HF_TOKEN)
        r0 = next(iter(ds))
        lk = "language" if "language" in r0 else "sub_dataset_name"
        log(f"[hf4b] aya colonnes: {list(r0.keys())} lang_key={lk} exemple={str(r0.get(lk))[:40]}")
        langues = {"fra_Latn":150,"amh_Ethi":150,"hau_Latn":150,"yor_Latn":150,"swh_Latn":150,"wol_Latn":100,"ibo_Latn":100}
        pris = {k:0 for k in langues}
        for r in echantillon(ds, 40000, 400):
            l = str(r.get(lk,""))
            if l in langues and pris[l] < langues[l]:
                jlog(out("hf_voix","aya.jsonl"), {"src":"CohereForAI/aya_collection","type":"multilingue","licence":"CC-BY-NC-4.0","langue":l,"source":str(r.get("inputs",""))[:400],"target":str(r.get("targets",""))[:400]})
                pris[l]+=1
                if all(pris[k]>=v for k,v in langues.items()): break
        log(f"[hf4b] aya: {sum(pris.values())} ({pris})")
    except Exception as e:
        log(f"[hf4b] ÉCHEC aya: {type(e).__name__}: {str(e)[:120]}")
    for cfg in ["am_et","sw_ke","yo_ng","ig_ng","ha_ng"]:
        try:
            ds = load_dataset("google/fleurs",cfg,split="test",streaming=True,token=HF_TOKEN)
            cols = [c for c in ds.column_names if c not in ("transcription","id","language")]
            ds = ds.remove_columns(cols)
            n=0
            for r in echantillon(ds,150,120):
                jlog(out("hf_voix","fleurs.jsonl"), {"src":"google/fleurs","type":"voix_transcript_multi","licence":"CC-BY-4.0","langue":cfg,"texte":str(r.get("transcription",""))[:300]})
                n+=1
            log(f"[hf4b] fleurs/{cfg}: {n}")
        except Exception as e:
            log(f"[hf4b] ÉCHEC fleurs/{cfg}: {type(e).__name__}: {str(e)[:100]}")
elif PARTIE == "2":  # resolvers un par un
    import sys
    sys.path.insert(0,".")
    from site_hf4 import resoudre
    resoudre("audiocaps", 2000, out("hf_musique","audiocaps.jsonl"), "son_desc", "AudioCaps (CC)")
    resoudre("nsynth", 300, out("hf_musique","nsynth.jsonl"), "instrument_note", "CC-BY-4.0")
    resoudre("libritts", 300, out("hf_voix","libritts.jsonl"), "voix_transcript", "LibriTTS (recherche)", split="test")
    resoudre("coco detection", 1200, out("hf_vision_robot","coco_detect.jsonl"), "vision_detection", "COCO (Flickr CC)")
    resoudre("flickr30k", 800, out("hf_vision_robot","blip_flickr.jsonl"), "vision_texte", "CC-BY-NC-2.0")
elif PARTIE == "3":  # templates web MIT
    import requests, tarfile
    tgz = os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..","data","c2","startbootstrap.tar.gz")
    r = requests.get("https://codeload.github.com/BlackrockDigital/startbootstrap/tar.gz/refs/heads/master", timeout=120)
    r.raise_for_status(); open(tgz,"wb").write(r.content)
    n_ok=0
    with tarfile.open(tgz,"r:gz") as tf:
        for m in tf.getmembers():
            if m.name.count("/")==2 and m.name.endswith("/dist/index.html") and m.size>500:
                code = tf.extractfile(m).read().decode("utf-8","ignore")
                if len(code)>500:
                    jlog(out("hf_code","templates_web.jsonl"), {"src":"startbootstrap (MIT)","type":"code_web_template","licence":"MIT","theme":m.name.split("/")[1],"code":code[:4000]})
                    n_ok+=1
            if n_ok>=40: break
    log(f"[hf4b] templates web MIT: {n_ok}")
save_manifest("hf4b_"+PARTIE, {"fin":True})
