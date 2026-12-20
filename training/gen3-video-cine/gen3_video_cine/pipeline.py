"""Pipeline cinématographique gen3 — orchestration des 7 étages.

`produire_cinematique(brief, dir_sortie, mode)` exécute RÉELLEMENT :
  1. storyboard validé (cap 90 s, personnages, dialogues) ;
  2. keyframes photoréalistes (HF, seed figée par plan/personnage) ;
  3. animation des plans (minterpolate — mouvement recomposé, coût minimal) ;
  4. composition des personnages dans les scènes (fenêtres de dialogue) ;
  5. voix : TTS français réel + registre (genre × espèce) + mixage calé ;
  6. montage : fondus enchaînés, assemblage vidéo+audio, cap 90 s vérifié ;
  7. rapport d'énergie écrit (`energie.json`) + contrôle qualité ffprobe.

Le générateur de keyframes est injectable (tests fantômes) ; la valeur par
défaut est l'inférence HF RÉELLE (`keyframes.generer_keyframe`).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Callable

from . import animation, audio, montage, personnages
from .gouverneur_energie import CAP_SECONDES, GouverneurEnergie, mode_depuis
from .registre_voix import profil_voix
from .storyboard import Scene, Storyboard, construire_storyboard

GenerateurKeyframe = Callable[[str, int, object, Path, GouverneurEnergie], Path]


def _dialogues_de_scene(scene: Scene, scene_debut: float, sb: Storyboard):
    """Calage des dialogues : séquentiels à l'intérieur de la scène.

    Renvoie [(instant_s, ligne, profil_de_voix)] — le narrateur (voix off)
    reçoit un profil neutre ; les personnages, le profil du registre.
    """
    plages = []
    t = scene_debut + 0.2
    for ligne in scene.dialogue:
        perso = sb.personnage_par_nom(ligne.personnage)
        if perso is not None:
            profil = profil_voix(perso.nom, perso.genre, perso.espece)
        else:
            profil = profil_voix("narrateur", "homme", "humain")
        plages.append((t, ligne, profil))
        t += 2.5
    return plages


def produire_cinematique(
    brief: dict,
    dir_sortie: Path,
    mode: str = "eco",
    generateur_keyframe: GenerateurKeyframe | None = None,
    avec_lipsync: bool = False,
) -> dict:
    """Brief JSON → MP4 cinématographique (≤ 90 s) + rapport d'énergie."""
    dir_sortie = Path(dir_sortie)
    dir_sortie.mkdir(parents=True, exist_ok=True)
    gouverneur = GouverneurEnergie(mode_depuis(mode))
    faire_keyframe = generateur_keyframe or _generer_keyframe_reelle(mode, gouverneur)

    with gouverneur.etape("storyboard", details="logique pure"):
        sb = construire_storyboard(brief)  # REFUS propre si > 90 s
    (dir_sortie / "storyboard.json").write_text(
        json.dumps(
            {
                "titre": sb.titre,
                "duree_totale": sb.duree_totale,
                "mode": mode,
                "personnages": [vars(p) for p in sb.personnages],
                "scenes": [vars(s) for s in sb.scenes],
            },
            indent=2, ensure_ascii=False, default=str,
        ),
        encoding="utf-8",
    )

    clips_scenes: list[Path] = []
    pistes_audio: list[tuple[Path, float, float]] = []
    t_scene = 0.0
    gros_plans_cache: dict[str, Path] = {}

    for scene in sb.scenes:
        mode_courant = gouverneur.mode
        with gouverneur.etape(f"scene-{scene.id}-keyframes", details=scene.action):
            debut = faire_keyframe(sb.prompt_scene(scene, scene.plan_debut), 1000 + scene.id, mode_courant, dir_sortie / f"scene{scene.id}_debut.png", gouverneur)
            fin = faire_keyframe(sb.prompt_scene(scene, scene.plan_fin), 2000 + scene.id, mode_courant, dir_sortie / f"scene{scene.id}_fin.png", gouverneur)

        with gouverneur.etape(f"scene-{scene.id}-animation", details=f"{scene.duree}s @ {mode_courant.fps}fps"):
            brut = animation.animer_scene(debut, fin, scene.duree, mode_courant.fps, dir_sortie / f"scene{scene.id}_brut.mp4")

        # Gros plans de personnages + fenêtres actives pendant leurs dialogues.
        superpositions = []
        t_dans_scene = 0.0
        for ligne in scene.dialogue:
            perso = sb.personnage_par_nom(ligne.personnage)
            if perso is None:
                continue  # narrateur : voix off, pas de visage à l'écran
            if perso.nom not in gros_plans_cache:
                gros_plans_cache[perso.nom] = personnages.gros_plan_personnage(
                    perso, sb.style, mode_courant, dir_sortie / f"perso_{perso.nom}.png", gouverneur,
                    generateur=faire_keyframe,
                )
            # Durée de parole bornée à la durée de la scène (le mixage tranche).
            superpositions.append(personnages.Superposition(
                gros_plans_cache[perso.nom], t_dans_scene, min(scene.duree, t_dans_scene + 2.5),
            ))
            t_dans_scene += 2.5

        with gouverneur.etape(f"scene-{scene.id}-composition", details=f"{len(superpositions)} personnages"):
            clip = personnages.composer_scene(brut, superpositions, dir_sortie / f"scene{scene.id}.mp4")
        clips_scenes.append(clip)

        # Voix : TTS réel + registre (genre × espèce), calées sur la timeline.
        for instant, ligne, profil in _dialogues_de_scene(scene, t_scene, sb):
            wav = dir_sortie / f"voix_{profil.nom_personnage}_{scene.id}.wav"
            audio.synthetiser_voix(ligne.texte, profil, wav, gouverneur)
            pistes_audio.append((wav, instant, 1.0))
        t_scene += scene.duree

    with gouverneur.etape("mixage-audio", details=f"{len(pistes_audio)} pistes de voix"):
        sortie_audio = audio.mixer(pistes_audio, sb.duree_totale, dir_sortie / "bande_sonore.wav")

    with gouverneur.etape("montage-fondus", details="xfade"):
        monte = montage.fondus(clips_scenes, 0.5, dir_sortie / "montage.mp4", gouverneur.mode.hauteur_sortie, gouverneur.mode.fps)

    with gouverneur.etape("assemblage-final", details=f"cap {CAP_SECONDES}s vérifié"):
        final = montage.greffer_audio(monte, sortie_audio, dir_sortie / "cinematique.mp4")

    controle = montage.verrouille_qualite(final)
    rapport = gouverneur.rapport(dir_sortie)
    return {"video": str(final), "energie": rapport, "controle": controle, "storyboard": str(dir_sortie / "storyboard.json")}


def _generer_keyframe_reelle(mode_nom: str, gouverneur: GouverneurEnergie):
    """Inférence HF RÉELLE (jamais simulée) — lie le mode au module keyframes."""
    from .gouverneur_energie import mode_depuis as _md
    from .keyframes import generer_keyframe as _gk

    mode = _md(mode_nom)

    def _faire(prompt: str, graine: int, _mode_unused, sortie: Path, _gov_unused) -> Path:
        return _gk(prompt, graine, mode, Path(sortie), gouverneur)

    return _faire
