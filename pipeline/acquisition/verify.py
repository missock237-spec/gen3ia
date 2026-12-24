"""Vérification indépendante des productions de gen3 (boucle de
clôture déterministe) : chaque fichier annoncé comme livré est RE-LU par un
contrôle distinct du producteur (ré-ouverture PIL / re-lecture CSV / en-tête
RIFF). Aucun fichier invalide n'est jamais annoncé comme livré : en cas
d'échec final, le chemin est supprimé et le résultat l'admet honnêtement.

100 % local, aucune API IA, aucune heuristique de modèle : uniquement des
mesures mesurables (dimensions, ratio de pixels non blancs, nombre de
couleurs, cadres GIF, lignes CSV, en-tête WAV)."""
import csv
import os
import wave

from PIL import Image

# seuils de validation PNG (mesurables, fixés par la mission)
_RATIO_NON_BLANC_MIN = 0.01
_COULEURS_MIN = 2
_SEUIL_BLANC = 245  # luminance au-delà de laquelle un pixel est « blanc »


def verifier_png(chemin):
    """PNG : ré-ouverture PIL, dimensions > 0, ratio de pixels non blancs
    > 0,01, présence d'au moins 2 couleurs distinctes."""
    img = Image.open(chemin)
    img.load()  # force le décodage complet (un fichier tronqué lève ici)
    w, h = img.size
    if w <= 0 or h <= 0:
        return False, {"motif": f"dimensions nulles {w}x{h}"}
    rgb = img.convert("RGB")
    # ratio non blanc : échantillonné sur une copie réduite (mesure stable)
    petit = rgb.resize((max(64, w // 4), max(40, h // 4)))
    pixels = list(petit.getdata())
    non_blancs = sum(1 for p in pixels
                     if not (p[0] >= _SEUIL_BLANC and p[1] >= _SEUIL_BLANC
                             and p[2] >= _SEUIL_BLANC))
    ratio = non_blancs / max(len(pixels), 1)
    couleurs = len(set(pixels))
    if ratio <= _RATIO_NON_BLANC_MIN:
        return False, {"motif": f"ratio non blanc {ratio:.4f} <= "
                                f"{_RATIO_NON_BLANC_MIN}", "ratio": ratio}
    if couleurs < _COULEURS_MIN:
        return False, {"motif": f"seulement {couleurs} couleur(s)",
                       "couleurs": couleurs}
    return True, {"dimensions": [w, h], "ratio_non_blanc": round(ratio, 4),
                  "couleurs": couleurs,
                  "contrôle": "ré-ouverture PIL + dimensions + ratio "
                              "non blanc > 0,01 + ≥2 couleurs"}


def verifier_gif(chemin):
    """GIF : au moins 2 cadres réellement chargeables + durées présentes."""
    img = Image.open(chemin)
    n = getattr(img, "n_frames", 1)
    duree = img.info.get("duration")
    if n < 2:
        return False, {"motif": f"{n} cadre(s) (< 2)", "cadres": n}
    img.seek(1)
    img.convert("RGB")  # le 2e cadre doit se décoder vraiment
    if duree is None:
        return False, {"motif": "durée par cadre absente", "cadres": n}
    return True, {"cadres": n, "duree_ms_par_cadre": duree,
                  "contrôle": "ré-ouverture PIL + ≥2 cadres + durées"}


def verifier_csv(chemin, attendu=None):
    """CSV : re-lecture intégrale, nb de lignes de données == attendu (si
    fourni), nombre de colonnes constant sur l'en-tête et toutes les lignes."""
    with open(chemin, encoding="utf-8", newline="") as f:
        lignes = [r for r in csv.reader(f) if r]
    if not lignes:
        return False, {"motif": "fichier vide"}
    entete = lignes[0]
    n_col = len(entete)
    if n_col < 2:
        return False, {"motif": f"en-tête à {n_col} colonne(s)"}
    if any(len(r) != n_col for r in lignes[1:]):
        return False, {"motif": "colonnes non constantes"}
    n_data = len(lignes) - 1
    if attendu is not None and n_data != attendu:
        return False, {"motif": f"{n_data} ligne(s) de données != {attendu} "
                                f"attendues", "lignes": n_data}
    return True, {"lignes": n_data, "colonnes": n_col,
                  "contrôle": f"re-lecture CSV + {n_data} lignes == attendu"
                              f" ({attendu}) + colonnes constantes"}


def verifier_wav(chemin):
    """WAV : taille > 0, en-tête RIFF, décodage wave (nb d'échantillons)."""
    if os.path.getsize(chemin) <= 0:
        return False, {"motif": "fichier vide"}
    with open(chemin, "rb") as f:
        entete = f.read(12)
    if entete[:4] != b"RIFF" or entete[8:12] != b"WAVE":
        return False, {"motif": "en-tête RIFF/WAVE absent"}
    with wave.open(chemin, "rb") as w:
        frames = w.getnframes()
    if frames <= 0:
        return False, {"motif": "0 échantillon"}
    return True, {"octets": os.path.getsize(chemin), "frames": frames,
                  "contrôle": "taille > 0 + en-tête RIFF + décodage wave"}


def verifier_production(chemin, type, attendu=None):
    """Point d'entrée unique : vérifie INDÉPENDAMMENT une production.
    chemin inexistant → (False, {motif}). Retour (bool, dict) où dict porte
    « statut » (PASS/ÉCHEC), « contrôle » (ce qui a été re-vérifié) et
    « motif » en cas d'échec."""
    base = {"type": type, "chemin": chemin}
    if not chemin or not os.path.exists(chemin):
        return False, {**base, "statut": "ÉCHEC",
                       "motif": "chemin inexistant",
                       "contrôle": "existence du fichier"}
    try:
        if type == "png":
            ok, info = verifier_png(chemin)
        elif type == "gif":
            ok, info = verifier_gif(chemin)
        elif type == "csv":
            ok, info = verifier_csv(chemin, attendu)
        elif type == "wav":
            ok, info = verifier_wav(chemin)
        else:
            ok, info = False, {"motif": f"type inconnu : {type}"}
    except Exception as e:  # fichier corrompu / format inattendu
        return False, {**base, "statut": "ÉCHEC",
                       "motif": f"exception de re-lecture : {type(e).__name__}",
                       "contrôle": "ré-ouverture du fichier"}
    info = dict(info)
    info.update({**base, "statut": "PASS" if ok else "ÉCHEC"})
    return ok, info
