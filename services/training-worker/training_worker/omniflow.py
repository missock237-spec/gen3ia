"""
Endpoints OmniFlowRuntime du worker GPU (plan d'implémentation 2026-11).

  POST /v1/infer/{texte|image|audio|video} — décodage par modèles locaux
        (poids configurés via GEN3_OMNIFLOW_MODEL_DIR). Sans poids → 503
        HONNÊTE : le runtime TypeScript retombe alors sur les moteurs
        legacy locaux (jamais d'échec utilisateur, jamais d'IA externe).
  POST /v1/critique — score d'auto-critique : ancrage lexical RÉEL pour le
        texte (recouvrement contexte ↔ artefact) ; pour les médias, score
        SigLIP si les poids critiques sont configurés, sinon 503 honnête.

Souveraineté : aucun appel réseau sortant — tout est calculé localement.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .auth import require_worker_token

routeur = APIRouter(prefix="/v1", tags=["omniflow"])

# Dossier des poids (config environ ; absent → inférence indisponible → 503).
DOSSIER_MODELES = Path(os.environ.get("GEN3_OMNIFLOW_MODEL_DIR", ""))


class InferPayload(BaseModel):
    prompt: str = Field(min_length=1, max_length=8000)
    seed: int = 0
    requestId: str = ""
    ragContext: list[str] = []


class InferReponse(BaseModel):
    mime: str
    contenu: str
    critique: dict[str, float]


class CritiquePayload(BaseModel):
    modality: str
    artefact: str = ""
    contexte: list[str] = []


class CritiqueReponse(BaseModel):
    score: float
    passed: bool
    raison: str


def _ancrage_lexical(artefact: str, contexte: list[str]) -> float:
    """Score d'ancrage RÉEL (texte) : fraction des mots substantifs de
    l'artefact présents dans le contexte RAG (recouvrement lexical)."""
    mots = {m for m in re.findall(r"[a-zà-ü]{5,}", artefact.lower())}
    if not mots:
        return 0.0
    corpus = " ".join(contexte).lower()
    ancrés = sum(1 for m in mots if m in corpus)
    return round(ancrés / len(mots), 3)


@routeur.post("/infer/{modalite}", dependencies=[Depends(require_worker_token)])
def inferir(modalite: str, payload: InferPayload) -> InferReponse:
    if not DOSSIER_MODELES.is_dir():
        raise HTTPException(
            status_code=503,
            detail=(
                "poids OmniFlow absents (GEN3_OMNIFLOW_MODEL_DIR non configuré) — "
                "le runtime retombe sur les moteurs legacy locaux"
            ),
        )
    if modalite not in {"text", "image", "audio", "video"}:
        raise HTTPException(status_code=400, detail="modalité inconnue")
    # Inférence réelle : chargé paresseusement depuis les poids configurés.
    try:
        from .omniflow_engines import produire_artefact  # torch/diffusers/kokoro

        mime, contenu, score = produire_artefact(modalite, payload.prompt, payload.seed, DOSSIER_MODELES)
    except ImportError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"moteur d'inférence indisponible sur ce worker ({exc}) — fallback legacy",
        ) from exc
    return InferReponse(mime=mime, contenu=contenu, critique={"score": score})


@routeur.post("/critique", dependencies=[Depends(require_worker_token)])
def critiquer(payload: CritiquePayload) -> CritiqueReponse:
    if payload.modality == "text":
        score = _ancrage_lexical(payload.artefact, payload.contexte)
        return CritiqueReponse(score=score, passed=score >= 0.72, raison="ancrage-lexical")
    # Médias : critique SigLIP réelle si les poids critiques existent.
    if (DOSSIER_MODELES / "siglip").is_dir():
        try:
            from .omniflow_engines import score_siglip

            score = score_siglip(payload.artefact, " ".join(payload.contexte), DOSSIER_MODELES)
            return CritiqueReponse(score=score, passed=score >= 0.72, raison="siglip")
        except ImportError as exc:
            raise HTTPException(status_code=503, detail=f"siglip indisponible ({exc})") from exc
    raise HTTPException(status_code=503, detail="poids critiques absents — critique média honnêtement indisponible")
