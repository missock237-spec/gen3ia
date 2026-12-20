"""Worker vidéo-ciné gen3ia — exécution LOCALE du pipeline cinématographique
(Redis Streams, modalité video, moteur « cine »).

Différence avec `worker.py` : les jobs vidéo-ciné ne partent PAS vers un
endpoint distant — ils s'exécutent SUR CE SERVEUR (VPS 8 Go sans GPU) via le
pipeline `training/gen3-video-cine` (Hugging Face local, gouverneur
d'énergie, cap 90 s). Conventions conservées de `worker.py` :
  - voies rapide/normal (`gen3ia:queue:video{,:fast}`), priorité ≤ 3 = rapide ;
  - arrêt gracieux (SIGTERM/SIGINT : le job en cours se termine), reprise par
    re-claim des pending (xautoclaim) ;
  - état du job dans `gen3ia:job:{id}` (hset + TTL) ;
  - échecs permanents → `gen3ia:dead:video` ; résultats douteux → `gen3ia:review`.

Contract de payload : {"moteur": "cine", "mode": "eco|standard|premium",
"brief": {...}} — le brief est validé DANS le pipeline (refus propre si
durée > 90 s, etc.) ; le worker transmet le refus au job sans réessayer
(erreur PERMANENTE, pas transitoire).
"""

from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import time
import traceback
import uuid
from pathlib import Path
from typing import Any

import redis
from redis.exceptions import ResponseError

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
STREAM_NORMAL = "gen3ia:queue:video"
STREAM_RAPIDE = "gen3ia:queue:video:fast"
GROUP = "video-cine-v1"
GROUP_RAPIDE = "video-cine-fast-v1"
CONSUMER = f"{socket.gethostname()}-cine-{uuid.uuid4().hex[:8]}"
MAX_RETRIES = int(os.getenv("MAX_RETRIES", "5"))
JOB_TTL_SECONDS = int(os.getenv("JOB_TTL_SECONDS", str(7 * 24 * 3600)))
#: La génération d'un film de 90 s en mode standard peut être longue sur CPU.
CINE_TIMEOUT_S = int(os.getenv("GEN3_CINE_TIMEOUT_S", str(3 * 3600)))
REPO_CINE = Path(os.getenv(
    "GEN3_CINE_DIR",
    str(Path(__file__).resolve().parent.parent / "training" / "gen3-video-cine"),
))
DATA_DIR = Path(os.getenv("DATA_DIR", "/app/data")) / "video-cine"
STOP = {"demande": False}
rdb: redis.Redis | None = None


def log_event(event: str, **fields: Any) -> None:
    print(json.dumps({"event": event, "ts": time.time(), **fields}, ensure_ascii=False), flush=True)


def now() -> str:
    return str(time.time())


def update_job(job_id: str, status: str, expire: bool = False, **fields: Any) -> None:
    assert rdb is not None
    mapping = {"status": status, "updated_at": now(), **{k: str(v) for k, v in fields.items()}}
    key = f"gen3ia:job:{job_id}"
    rdb.hset(key, mapping=mapping)
    if expire and JOB_TTL_SECONDS > 0:
        rdb.expire(key, JOB_TTL_SECONDS)


def arreter(_signum: int, _frame: Any) -> None:
    STOP["demande"] = True


def executer_pipeline(job: dict[str, Any], job_id: str) -> dict[str, Any]:
    """Exécute `python -m gen3_video_cine` en sous-processus (isolement RAM)."""
    payload = job.get("payload", {})
    if payload.get("moteur") != "cine":
        raise ValueError(f"Moteur inconnu pour ce worker : {payload.get('moteur')!r} (attendu « cine »)")
    mode = payload.get("mode", "standard")
    brief = payload.get("brief")
    if not isinstance(brief, dict) or not brief:
        raise ValueError("Payload sans brief : rien à produire.")

    dir_sortie = DATA_DIR / job_id
    dir_sortie.mkdir(parents=True, exist_ok=True)
    fichier_brief = dir_sortie / "brief.json"
    fichier_brief.write_text(json.dumps(brief, ensure_ascii=False), encoding="utf-8")

    commande = [
        sys.executable, "-m", "gen3_video_cine",
        "--brief", str(fichier_brief), "--mode", str(mode), "--sortie", str(dir_sortie),
    ]
    if payload.get("avec_lipsync"):
        commande.append("--avec-lipsync")

    debut = time.monotonic()
    resultat = subprocess.run(
        commande, cwd=str(REPO_CINE), capture_output=True, text=True, timeout=CINE_TIMEOUT_S,
    )
    duree = round(time.monotonic() - debut, 1)

    if resultat.returncode == 2:
        # REFUS PROPRE du pipeline (cap 90 s, brief invalide…) : permanent.
        raise ValueError(f"Pipeline refus : {resultat.stderr.strip()[-500:]}")
    if resultat.returncode != 0:
        raise RuntimeError(f"Pipeline échec (code {resultat.returncode}) : {resultat.stderr.strip()[-800:]}")

    rapport = json.loads((dir_sortie / "energie.json").read_text(encoding="utf-8"))
    video = dir_sortie / "cinematique.mp4"
    if not video.is_file() or video.stat().st_size == 0:
        raise RuntimeError("Le pipeline n'a pas produit de MP4 (sortie absente).")
    return {
        "video": str(video),
        "taille_octets": video.stat().st_size,
        "secondes_pipeline": duree,
        "energie_wh": rapport.get("watt_heures_estimees"),
        "mode": mode,
    }


def process(entry_id: str, fields: dict[str, str], lane: str = "normal") -> None:
    assert rdb is not None
    job = json.loads(fields.get("job_json", "{}"))
    job_id = job.get("job_id", "sans-id")
    try:
        update_job(job_id, "running", tentative=fields.get("times-delivered", 1))
        resultat = executer_pipeline(job, job_id)
        note = None
        if not resultat.get("energie_wh"):
            note = "résultat sans mesure d'énergie — à revoir"
        update_job(job_id, "succeeded", expire=True, result_json=json.dumps(resultat, ensure_ascii=False))
        if note:
            rdb.xadd("gen3ia:review", {
                "job_id": job_id, "modality": "video", "reason": note,
                "result_json": json.dumps(resultat, ensure_ascii=False), "created_at": now(),
            }, maxlen=20000, approximate=True)
        log_event("job_termine", job_id=job_id, voie=lane, **resultat)
    except ValueError as erreur:
        # Permanent : pas de retry (le refus ne guérit pas en réessayant).
        update_job(job_id, "failed", expire=True, error=str(erreur)[:3000])
        rdb.xadd("gen3ia:dead:video", {
            "job_id": job_id, "error": str(erreur)[:1000], "created_at": now(),
        }, maxlen=20000, approximate=True)
        log_event("job_refuse", job_id=job_id, erreur=str(erreur)[:200])
    except Exception as erreur:  # transitoire : retry avec backoff côté re-claim
        tentative = int(fields.get("times-delivered", 1))
        if tentative >= MAX_RETRIES:
            update_job(job_id, "failed", expire=True, error=str(erreur)[:3000])
            rdb.xadd("gen3ia:dead:video", {
                "job_id": job_id, "error": str(erreur)[:1000], "created_at": now(),
            }, maxlen=20000, approximate=True)
            log_event("job_echec_definitif", job_id=job_id, tentatives=tentative)
        else:
            update_job(job_id, "retrying", tentative=tentative, error=str(erreur)[:500])
            log_event("job_transitoire", job_id=job_id, tentative=tentative, erreur=str(erreur)[:200])
        traceback.print_exc()
    finally:
        rdb.xack(fields["_stream"], fields["_groupe"], entry_id)


def assurer_groupe(rdb_cli: redis.Redis, stream: str, groupe: str) -> None:
    try:
        rdb_cli.xgroup_create(stream, groupe, id="0", mkstream=True)
    except ResponseError as erreur:
        if "BUSYGROUP" not in str(erreur):
            raise


def claim_un_job(rdb_cli: redis.Redis) -> tuple[str, dict[str, str]] | None:
    """Un job de la voie rapide d'abord, normale ensuite, pending réclaimés avant tout."""
    for stream, groupe in ((STREAM_RAPIDE, GROUP_RAPIDE), (STREAM_NORMAL, GROUP)):
        reponses = rdb_cli.xautoclaim(stream, groupe, CONSUMER, min_idle_time=3600_000, count=1)
        for entree_id, champs in (reponses[0] if reponses and reponses[0] else []):
            if champs:
                return entree_id, {"_stream": stream, "_groupe": groupe, **champs}
        reponses = rdb_cli.xreadgroup(groupe, CONSUMER, {stream: ">"}, count=1, block=1000)
        for _flux, entrees in (reponses or []):
            for entree_id, champs in entrees:
                return entree_id, {"_stream": stream, "_groupe": groupe, **champs}
    return None


def main() -> None:
    global rdb
    rdb = redis.from_url(REDIS_URL, decode_responses=True, socket_connect_timeout=5)
    rdb.ping()
    assurer_groupe(rdb, STREAM_NORMAL, GROUP)
    assurer_groupe(rdb, STREAM_RAPIDE, GROUP_RAPIDE)
    signal.signal(signal.SIGTERM, arreter)
    signal.signal(signal.SIGINT, arreter)
    log_event("worker_video_cine_demarre", consommateur=CONSUMER, repo=str(REPO_CINE))

    while not STOP["demande"]:
        try:
            job = claim_un_job(rdb)
            if job is None:
                continue
            process(job[0], job[1])
        except Exception:
            traceback.print_exc()
            time.sleep(2)
    log_event("worker_video_cine_arret_propre")


if __name__ == "__main__":
    main()
