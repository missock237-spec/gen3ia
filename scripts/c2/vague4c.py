import os, time
from common import out, log, jlog, save_manifest
from datasets import load_dataset
from datasets.features import Audio
HF_TOKEN = os.environ.get("HF_TOKEN")
PARTIE = os.environ.get("PARTIE", "1")

def echantillon(ds, n, limite_s=300):
    it, res, t0 = iter(ds), [], time.time()
    while len(res) < n and time.time()-t0 < limite_s:
        try: res.append(next(it))
        except StopIteration: break
    return res

if PARTIE == "1":
    try:
        ds = load_dataset("CohereForAI/aya_collection","aya_dataset",split="train",streaming=True,token=HF_TOKEN)
        langues = {"fra":150,"amh":150,"hau":150,"yor":150,"swh":150,"wol":100,"ibo":100,"som":100}
        pris = {k:0 for k in langues}
        for r in echantillon(ds, 40000, 420):
            l = str(r.get("language",""))
            if l in langues and pris[l] < langues[l]:
                jlog(out("hf_voix","aya.jsonl"), {"src":"CohereForAI/aya_collection","type":"multilingue","licence":"CC-BY-NC-4.0","langue":l,"source":str(r.get("inputs",""))[:400],"target":str(r.get("targets",""))[:400]})
                pris[l]+=1
                if all(pris[k]>=v for k,v in langues.items()): break
        log(f"[hf4c] aya: {sum(pris.values())} ({pris})")
    except Exception as e:
        log(f"[hf4c] ÉCHEC aya: {type(e).__name__}: {str(e)[:120]}")
    for cfg in ["am_et","sw_ke","yo_ng","ig_ng","ha_ng"]:
        try:
            ds = load_dataset("google/fleurs",cfg,split="test",streaming=True,token=HF_TOKEN)
            ds = ds.cast_column("audio", Audio(decode=False))
            n=0
            for r in echantillon(ds,150,120):
                jlog(out("hf_voix","fleurs.jsonl"), {"src":"google/fleurs","type":"voix_transcript_multi","licence":"CC-BY-4.0","langue":cfg,"texte":str(r.get("transcription",""))[:300]})
                n+=1
            log(f"[hf4c] fleurs/{cfg}: {n}")
        except Exception as e:
            log(f"[hf4c] ÉCHEC fleurs/{cfg}: {type(e).__name__}: {str(e)[:100]}")
elif PARTIE == "2":
    from site_hf4 import resoudre
    resoudre("audiocaps", 2000, out("hf_musique","audiocaps.jsonl"), "son_desc", "AudioCaps (CC)")
    resoudre("nsynth", 300, out("hf_musique","nsynth.jsonl"), "instrument_note", "CC-BY-4.0")
    resoudre("libritts", 300, out("hf_voix","libritts.jsonl"), "voix_transcript", "LibriTTS (recherche)", split="test")
    resoudre("coco detection", 1200, out("hf_vision_robot","coco_detect.jsonl"), "vision_detection", "COCO (Flickr CC)")
    resoudre("flickr30k", 800, out("hf_vision_robot","blip_flickr.jsonl"), "vision_texte", "CC-BY-NC-2.0")
elif PARTIE == "3":
    import requests, tarfile
    tgz = os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..","data","c2","startbootstrap.tar.gz")
    r = requests.get("https://codeload.github.com/BlackrockDigital/startbootstrap/tar.gz/refs/heads/master", timeout=120)
    r.raise_for_status(); open(tgz,"wb").write(r.content)
    n_ok=0
    with tarfile.open(tgz,"r:gz") as tf:
        for m in tf.getmembers():
            if m.name.count("/")==3 and m.name.endswith("/dist/index.html") and m.size>500:
                code = tf.extractfile(m).read().decode("utf-8","ignore")
                if len(code)>500:
                    jlog(out("hf_code","templates_web.jsonl"), {"src":"startbootstrap (MIT)","type":"code_web_template","licence":"MIT","theme":m.name.split("/")[1],"code":code[:4000]})
                    n_ok+=1
            if n_ok>=40: break
    log(f"[hf4c] templates web MIT: {n_ok}")
save_manifest("hf4c_"+PARTIE, {"fin":True})
