"""Storyboard gen3 vidéo-ciné.

Exigences propriétaires couvertes ici :
  - durée des vidéos générées : **90 secondes maximum** (1 min 30) — le
    storyboard REFUSE un brief qui dépasse (jamais de troncature silencieuse) ;
  - chaque scène ≤ 10 s (rythme cinématographique, plans courts) ;
  - les personnages sont déclarés (nom, genre, espèce, description) : ils
    pilotent la cohérence visuelle (seed figé) ET le registre de voix ;
  - prompts photoréalistes construits scène par scène (style film 35 mm).

Le storyboard est de la LOGIQUE PURE (aucun modèle) : coûte ~0 énergie,
entièrement testable.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .gouverneur_energie import CAP_SECONDES

SCENE_MAX_SECONDES = 10.0
SCENE_MIN_SECONDES = 2.0
MAX_SCENES = 9  # 9 × 10 s = 90 s exactement

#: Styles caméra tournés en boucle pour un découpage automatique varié.
PLANS_AUTO = [
    "wide establishing shot",
    "slow tracking shot",
    "close-up shot",
    "low angle shot",
    "over-the-shoulder shot",
    "aerial shot",
    "medium two-shot",
    "detail macro shot",
    "sunset backlit shot",
]

STYLE_PHOTOREALISTE = (
    "photorealistic, 35mm film still, cinematic lighting, shallow depth of field, "
    "natural colors, ultra detailed, 4k"
)


@dataclass
class Personnage:
    nom: str
    genre: str          # homme | femme
    espece: str         # humain | felin | canin | oiseau | dragon | robot | cheval | ours
    description: str

    @property
    def graine(self) -> int:
        """Seed FIGÉE par personnage : cohérence visuelle d'un plan à l'autre."""
        return int(hashlib.sha256(self.nom.encode("utf-8")).hexdigest()[:8], 16)

    @property
    def prompt(self) -> str:
        return f"{self.description}, consistent character design"


@dataclass
class LigneDialogue:
    personnage: str      # nom du personnage, ou "narrateur" pour la voix off
    texte: str
    voix_off: bool = False


@dataclass
class Scene:
    id: int
    duree: float
    action: str                    # ce qui se passe (prompt visuel)
    dialogue: list[LigneDialogue] = field(default_factory=list)
    ambiance: str = ""             # environnement sonore (description)

    @property
    def plan_debut(self) -> str:
        return f"{self.action} — {PLANS_AUTO[(self.id * 2) % len(PLANS_AUTO)]}"

    @property
    def plan_fin(self) -> str:
        return f"{self.action} — {PLANS_AUTO[(self.id * 2 + 1) % len(PLANS_AUTO)]}"


@dataclass
class Storyboard:
    titre: str
    style: str
    personnages: list[Personnage]
    scenes: list[Scene]
    mode_autorise: str = "standard"

    @property
    def duree_totale(self) -> float:
        return round(sum(s.duree for s in self.scenes), 2)

    def prompt_scene(self, scene: Scene, plan: str) -> str:
        """Prompt photoréaliste complet d'un plan de scène (personnages inclus)."""
        persos = "; ".join(p.prompt for p in self.personnages)
        return f"{self.style}, {scene.action}, {plan}. Characters: {persos}. {STYLE_PHOTOREALISTE}"

    def personnage_par_nom(self, nom: str) -> Personnage | None:
        for p in self.personnages:
            if p.nom == nom:
                return p
        return None


def construire_storyboard(brief: dict[str, Any]) -> Storyboard:
    """Brief JSON → storyboard validé. Refus propre (ValueError) sinon.

    Brief attendu :
      titre, style, theme, duree (≤ 90), mode ("eco"|"standard"|"premium"),
      personnages: [{nom, genre, espece, description}],
      scenes (optionnel): [{duree, action, dialogue: [{personnage, texte, voix_off}], ambiance}]
    Sans `scenes`, un découpage automatique en plans variés est généré.
    """
    titre = str(brief.get("titre", "")).strip() or "Sans titre"
    style = str(brief.get("style", "")).strip() or "nature sauvage au crépuscule"
    theme = str(brief.get("theme", "")).strip()
    if not theme and not brief.get("scenes"):
        raise ValueError("Brief sans thème ni scènes : rien à raconter.")

    duree = float(brief.get("duree", 0) or 0)
    if duree <= 0:
        raise ValueError("Le brief doit donner une durée positive (secondes).")
    if duree > CAP_SECONDES:
        raise ValueError(
            f"Durée demandée {duree}s > cap {CAP_SECONDES}s (1 min 30 maximum, exigence propriétaire)."
        )

    personnages = []
    for p in brief.get("personnages", []):
        personnages.append(
            Personnage(
                nom=str(p["nom"]).strip(),
                genre=str(p.get("genre", "humain") if p.get("genre") in ("homme", "femme") else "homme"),
                espece=str(p.get("espece", "humain")).strip().lower(),
                description=str(p.get("description", "")).strip(),
            )
        )
    if len(personnages) > 6:
        raise ValueError("Maximum 6 personnages par vidéo (budget scènes + voix).")

    scenes_brutes = brief.get("scenes")
    if scenes_brutes:
        scenes = [
            Scene(
                id=i,
                duree=float(s["duree"]),
                action=str(s["action"]).strip(),
                dialogue=[
                    LigneDialogue(
                        personnage=str(d["personnage"]).strip(),
                        texte=str(d["texte"]).strip(),
                        voix_off=bool(d.get("voix_off", False)),
                    )
                    for d in s.get("dialogue", [])
                ],
                ambiance=str(s.get("ambiance", "")).strip(),
            )
            for i, s in enumerate(scenes_brutes, start=1)
        ]
    else:
        # Découpage automatique : N scènes ≤ 10 s, thème réparti, plans variés.
        n = max(1, min(MAX_SCENES, int(duree // SCENE_MAX_SECONDES) + (1 if duree % SCENE_MAX_SECONDES else 0)))
        duree_scene = round(duree / n, 2)
        moments = ["lever du jour", "traversée du décor", "rencontre", "action", "pause contemplative",
                   "complication", "entraide", "résolution", "crépuscule final"]
        scenes = [
            Scene(
                id=i,
                duree=min(duree_scene, SCENE_MAX_SECONDES),
                action=f"{theme} — moment : {moments[(i - 1) % len(moments)]}",
                ambiance=style,
            )
            for i in range(1, n + 1)
        ]
        # Voix off du narrateur sur la première et la dernière scène si un thème est narrable
        if theme and personnages:
            scenes[0].dialogue.append(LigneDialogue("narrateur", f"{titre}. {theme}.", voix_off=True))
            scenes[-1].dialogue.append(LigneDialogue("narrateur", "Fin.", voix_off=True))

    sb = Storyboard(titre, style, personnages, scenes, str(brief.get("mode", "standard")))
    erreurs = valider(sb)
    if erreurs:
        raise ValueError("Storyboard invalide : " + " ; ".join(erreurs))
    return sb


def valider(sb: Storyboard) -> list[str]:
    """Règles cinématographiques — chaque violation est une erreur nommée."""
    erreurs: list[str] = []
    if sb.duree_totale > CAP_SECONDES:
        erreurs.append(f"durée totale {sb.duree_totale}s > cap {CAP_SECONDES}s")
    for s in sb.scenes:
        if s.duree > SCENE_MAX_SECONDES:
            erreurs.append(f"scène {s.id} : {s.duree}s > {SCENE_MAX_SECONDES}s max par scène")
        if s.duree < SCENE_MIN_SECONDES:
            erreurs.append(f"scène {s.id} : {s.duree}s < {SCENE_MIN_SECONDES}s min par scène")
        if not s.action:
            erreurs.append(f"scène {s.id} : action vide")
        for d in s.dialogue:
            if not d.texte:
                erreurs.append(f"scène {s.id} : dialogue vide")
            if d.personnage != "narrateur" and sb.personnage_par_nom(d.personnage) is None:
                erreurs.append(f"scène {s.id} : dialogue d'un personnage non déclaré ({d.personnage})")
    for p in sb.personnages:
        if not p.description:
            erreurs.append(f"personnage {p.nom} : description vide (cohérence visuelle impossible)")
    return erreurs


def charger_brief(chemin_ou_json: str) -> dict[str, Any]:
    """Charge un brief depuis un fichier JSON ou une chaîne JSON brute."""
    brut = chemin_ou_json
    if Path(chemin_ou_json).is_file():
        brut = Path(chemin_ou_json).read_text(encoding="utf-8")
    donnees = json.loads(brut)
    if not isinstance(donnees, dict):
        raise ValueError("Le brief doit être un objet JSON.")
    return donnees
