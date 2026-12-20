"""Tests du worker vidéo-ciné : logique pure, aucun Redis ni subprocess réel.

Conventions du projet : le refus du pipeline (cap 90 s, brief invalide) est
une erreur PERMANENTE (ValueError → dead-letter sans retry) ; l'échec
technique (MP4 absent, crash) est TRANSITOIRE (retry).
"""

import json
from pathlib import Path

import pytest

import worker_video_cine as worker


class TestExecuterPipeline:
    def test_moteur_inconnu_refus_permanent(self):
        with pytest.raises(ValueError, match="Moteur inconnu"):
            worker.executer_pipeline({"payload": {"moteur": "magic"}}, "job-1")

    def test_payload_sans_brief_refus_permanent(self):
        with pytest.raises(ValueError, match="sans brief"):
            worker.executer_pipeline({"payload": {"moteur": "cine"}}, "job-2")

    def test_brief_refuse_par_le_pipeline_est_permanent(self, tmp_path, monkeypatch):
        """Code de sortie 2 = REFUS PROPRE → ValueError (jamais de retry)."""
        def faux_subprocess(commande, **_):
            class Resultat:
                returncode = 2
                stderr = "REFUS : Durée demandée 120s > cap 90.0s"
            return Resultat()

        monkeypatch.setattr(worker.subprocess, "run", faux_subprocess)
        job = {"payload": {"moteur": "cine", "mode": "eco", "brief": {"duree": 120}}}
        monkeypatch.setattr(worker, "DATA_DIR", tmp_path)
        with pytest.raises(ValueError, match="REFUS"):
            worker.executer_pipeline(job, "job-3")

    def test_mp4_absent_est_echec_transitoire(self, tmp_path, monkeypatch):
        """Le pipeline « réussit » mais aucun MP4 → RuntimeError (retry)."""
        def faux_subprocess(commande, **_):
            class Resultat:
                returncode = 0
                stdout = "{}"
                stderr = ""
            return Resultat()

        monkeypatch.setattr(worker.subprocess, "run", faux_subprocess)
        monkeypatch.setattr(worker, "DATA_DIR", tmp_path)
        job = {"payload": {"moteur": "cine", "mode": "eco", "brief": {"duree": 6}}}
        (tmp_path / "job-4").mkdir(parents=True)
        (tmp_path / "job-4" / "energie.json").write_text(json.dumps({"watt_heures_estimees": 0.1}))
        with pytest.raises(RuntimeError, match="MP4"):
            worker.executer_pipeline(job, "job-4")

    def test_succes_renvoie_les_metriques_energie(self, tmp_path, monkeypatch):
        def faux_subprocess(commande, **_):
            assert "--mode" in commande and "eco" in commande  # le mode passe au CLI
            class Resultat:
                returncode = 0
                stdout = "{}"
                stderr = ""
            return Resultat()

        monkeypatch.setattr(worker.subprocess, "run", faux_subprocess)
        monkeypatch.setattr(worker, "DATA_DIR", tmp_path)
        dir_job = tmp_path / "job-5"
        dir_job.mkdir(parents=True)
        (dir_job / "energie.json").write_text(json.dumps({"watt_heures_estimees": 0.21}))
        (dir_job / "cinematique.mp4").write_bytes(b"MP4 reels")

        resultat = worker.executer_pipeline(
            {"payload": {"moteur": "cine", "mode": "eco", "brief": {"duree": 6}}}, "job-5",
        )
        assert resultat["video"].endswith("cinematique.mp4")
        assert resultat["energie_wh"] == 0.21
        assert resultat["taille_octets"] == 9
        assert "mode" in resultat
