"""Keyframes photoréalistes gen3 vidéo-ciné (Hugging Face, CPU).

Premier étage visuel : chaque plan (début/fin de scène, gros plan de
personnage) est une IMAGE PHOTORÉALISTE générée localement.

Modèles (Hugging Face, sélectionnés pour le moins d'énergie possible) :
  - standard / premium : **stabilityai/sd-turbo** — distillé, 4 pas au lieu
    de 50 : ~12× moins de calcul qu'un SD classique par image ;
  - eco / CI : **hf-internal-testing/tiny-stable-diffusion-torch** —
    miniature de test qui prouve la chaîne complète sans GPU ni gigaoctets.

Exigences d'énergie (gouverneur) : UN SEUL pipeline en RAM à la fois,
threads pincés, `torch.inference_mode()`, batch = 1. Aucune génération
n'est simulée : le modèle est réellement téléchargé et l'image réellement
produite.
"""

from __future__ import annotations

from pathlib import Path

from .gouverneur_energie import ModeEnergie, GouverneurEnergie


def _cfg_pour(modele: str) -> float:
    """sd-turbo est distillé : guidance_scale = 0 (sinon artefacts)."""
    return 0.0 if "turbo" in modele else 7.5


def generer_keyframe(
    prompt: str,
    graine: int,
    mode: ModeEnergie,
    sortie: Path,
    gouverneur: GouverneurEnergie,
) -> Path:
    """Prompt + seed → PNG photoréaliste. Renvoie le chemin écrit."""
    import torch
    from diffusers import StableDiffusionPipeline

    sortie = Path(sortie)
    sortie.parent.mkdir(parents=True, exist_ok=True)

    with gouverneur.etape("keyframe", details=f"{mode.modele_image} {mode.pas_inference} pas"), \
         gouverneur.charger_modele(mode.modele_image, "text2image"):
        pipe = StableDiffusionPipeline.from_pretrained(
            mode.modele_image,
            safety_checker=None,           # jeu fermé et contrôlé par gen3 : le
            requires_safety_checker=False, # checker ne sert qu'à brûler du CPU ici
            torch_dtype=torch.float32,     # CPU : fp32 (fp16 non accéléré sur CPU)
        ).to("cpu")
        pipe.set_progress_bar_config(disable=True)

        generateur = torch.Generator("cpu").manual_seed(graine)
        with torch.inference_mode():
            image = pipe(
                prompt,
                num_inference_steps=mode.pas_inference,
                guidance_scale=_cfg_pour(mode.modele_image),
                width=mode.largeur_keyframe,
                height=mode.hauteur_keyframe,
                generator=generateur,
            ).images[0]
        image.save(sortie)
    return sortie
