"""COLLECTE IMAGES it.154 v2 — mémoire visuelle photoréaliste (datasets publics).

Corrections v2 :
- détection de classe par DOSSIER PARENT (animals10 zippe sous raw-img/<classe>/) ;
- téléchargements VERS DISQUE (scripts/out/it154/*.zip|*.tar.gz) avec cache :
  RAM ≈ 50 Mo au lieu de 1,3 Go (cause du SIGKILL 137 de la v1), ré-exécutable ;
- textures/matériaux : DTD (Describable Textures, Oxford) en direct — la recherche
  Kaggle « texture » renvoie des datasets de défauts/cracks, non des matériaux ;
- objets : collection abandonnée (le seul candidat Kaggle propre trouvé est un
  dataset de détection de déchets plastiques — hors cible ; noté honnêtement
  dans le rapport).

Sources :
- kaggle/alessiocorrado99/animals10 (614 Mo, photos réelles, licence signalée sur
  la fiche Kaggle) ;
- DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/) — CC-BY-NC-SA (usage interne).

Sorties : data/memoire-visuelle/memoire-visuelle-it154.json,
data/echantillons/visuels/*.jpg, lib/neural/generation/photoreal/palettes-visuelles-it154.ts,
scripts/out/it154/visuels-resume.json.
"""
import io
import json
import os
import tarfile
import zipfile

import numpy as np
import requests
from PIL import Image
from scipy.cluster.vq import kmeans2

GEN3 = "/home/z/my-project/gen3ia"
OUT_JSON = f"{GEN3}/data/memoire-visuelle/memoire-visuelle-it154.json"
ECH = f"{GEN3}/data/echantillons/visuels"
RESUME = "/home/z/my-project/scripts/out/it154/visuels-resume.json"
TS_OUT = f"{GEN3}/lib/neural/generation/photoreal/palettes-visuelles-it154.ts"
TMP = "/home/z/my-project/scripts/out/it154"

ANIMAUX10 = {
    "orso": "ours", "cane": "chien", "gatto": "chat",
    "pecora": "mouton", "mucca": "vache", "cavallo": "cheval",
}
PAR_CLASSE = 20
ECHANTILLONS_PAR_CLASSE = 2
DTD_URL = "https://www.robots.ox.ac.uk/~vgg/data/dtd/download/dtd-r1.0.1.tar.gz"
DTD_CLASSES = ["cracked", "fibrous", "knitted", "marbled", "meshed",
               "porous", "ribbed", "stained", "veined", "woven"]


def kaggle_download_vers_disque(ref: str, cible: str, plafond_mo: float = 650.0) -> str | None:
    if os.path.exists(cible) and os.path.getsize(cible) > 1e6:
        print(f"  cache disque déjà présent: {cible} ({os.path.getsize(cible)/1e6:.0f} Mo)", flush=True)
        return cible
    print(f"  téléchargement kaggle/{ref} → {cible}…", flush=True)
    try:
        r = requests.get(
            f"https://www.kaggle.com/api/v1/datasets/download/{ref}",
            timeout=540, stream=True,
        )
        if r.status_code != 200:
            print(f"  HTTP {r.status_code}", flush=True)
            return None
        recu = 0
        with open(cible, "wb") as f:
            for morceau in r.iter_content(1 << 20):
                f.write(morceau)
                recu += len(morceau)
                if recu > plafond_mo * (1 << 20):
                    print(f"  plafond atteint", flush=True)
                    break
        print(f"  téléchargé {recu / 1e6:.0f} Mo", flush=True)
        return cible
    except Exception as exc:
        print(f"  échec : {type(exc).__name__}: {exc}", flush=True)
        return None


def palette_de(classe_images: list[Image.Image], k: int = 6) -> dict:
    pixels = []
    for im in classe_images[:12]:
        petit = im.resize((48, 48))
        pixels.append(np.asarray(petit, dtype=np.float32).reshape(-1, 3))
    pts = np.concatenate(pixels, axis=0)
    pts = pts[:: max(1, len(pts) // 12000)]
    try:
        centres, labels = kmeans2(pts, k, minit="++", seed=42, iter=20)
    except Exception:
        centres, labels = kmeans2(pts, min(k, len(np.unique(pts // 32))), minit="points", iter=20)
    poids = np.bincount(labels, minlength=len(centres)).astype(float)
    poids /= poids.sum()
    ordre = np.argsort(-poids)
    couleurs = [
        {"rgb": [int(round(c)) for c in centres[i]], "poids": round(float(poids[i]), 3)}
        for i in ordre
    ]
    lum = pts.mean(axis=1) / 255.0
    return {
        "couleurs": couleurs,
        "luminance_moyenne": round(float(lum.mean()), 3),
        "luminance_ecart": round(float(lum.std()), 3),
    }


def finaliser_classe(cle: str, images: list[Image.Image], source: str, memoire: dict, dossier: str) -> None:
    if len(images) < 5:
        print(f"  {cle}: seulement {len(images)} images exploitables — ignoré", flush=True)
        return
    pal = palette_de(images)
    memoire[cle] = {"source": source, "categorie_dossier": dossier, "images_analysees": len(images), "palette": pal}
    os.makedirs(ECH, exist_ok=True)
    for i, im in enumerate(images[:ECHANTILLONS_PAR_CLASSE]):
        im2 = im.copy()
        im2.thumbnail((256, 256))
        im2.save(f"{ECH}/{cle}-{i + 1}.jpg", quality=82)
    print(f"  {cle}: {len(images)} images → dominante {pal['couleurs'][0]['rgb']}", flush=True)


def traiter_zip_animaux(chemin: str, memoire: dict) -> None:
    with zipfile.ZipFile(chemin) as zf:
        noms = [n for n in zf.namelist() if not n.startswith("__MACOSX") and n.lower().endswith((".jpg", ".jpeg", ".png"))]
        par_classe: dict[str, list[str]] = {}
        for n in noms:
            parties = n.split("/")
            if len(parties) < 2:
                continue
            dossier = parties[-2]  # dossier PARENT du fichier (raw-img/orso → orso)
            par_classe.setdefault(dossier, []).append(n)
        for dossier, fichiers in sorted(par_classe.items()):
            cle = ANIMAUX10.get(dossier)
            if not cle:
                continue
            images = []
            for n in sorted(fichiers)[:PAR_CLASSE]:
                try:
                    im = Image.open(io.BytesIO(zf.read(n))).convert("RGB")
                    if min(im.size) < 64:
                        continue
                    images.append(im)
                except Exception:
                    continue
            finaliser_classe(cle, images, "kaggle/alessiocorrado99/animals10 (photos réelles)", memoire, dossier)


def collecter_textures_dtd(memoire: dict) -> None:
    cible = f"{TMP}/dtd.tar.gz"
    if not (os.path.exists(cible) and os.path.getsize(cible) > 1e6):
        print("  téléchargement DTD (Oxford)…", flush=True)
        r = requests.get(DTD_URL, timeout=540, stream=True)
        if r.status_code != 200:
            print(f"  HTTP {r.status_code} — textures ignorées", flush=True)
            return
        recu = 0
        with open(cible, "wb") as f:
            for m in r.iter_content(1 << 20):
                f.write(m)
                recu += len(m)
        print(f"  téléchargé {recu/1e6:.0f} Mo", flush=True)
    avec = tarfile.open(cible, "r:gz")
    membres = [m for m in avec.getmembers() if m.name.lower().endswith((".jpg", ".jpeg"))]
    par_classe: dict[str, list[tarfile.TarInfo]] = {}
    for m in membres:
        par_classe.setdefault(m.name.split("/")[-2], []).append(m)
    for classe in DTD_CLASSES:
        membres_cl = sorted(par_classe.get(classe, []), key=lambda m: m.name)[:PAR_CLASSE]
        images = []
        for m in membres_cl:
            try:
                fobj = avec.extractfile(m)
                if not fobj:
                    continue
                im = Image.open(io.BytesIO(fobj.read())).convert("RGB")
                images.append(im)
            except Exception:
                continue
        finaliser_classe(classe, images, "DTD Oxford (https://www.robots.ox.ac.uk/~vgg/data/dtd/, CC-BY-NC-SA)", memoire, classe)
    avec.close()


def ecrire_ts(memoire: dict) -> None:
    cibles = [c for c in ("ours", "chien", "chat", "vache", "mouton", "cheval") if c in memoire]
    extras = [c for c in memoire if c not in cibles][:12]
    lignes = [
        "/**",
        " * MÉMOIRE VISUELLE PHOTORÉALISTE — palettes issues de PHOTOS RÉELLES (it.154, GÉNÉRÉ).",
        " * k-means (k=6, pondéré) sur les photos des datasets consignés dans",
        " * data/memoire-visuelle/memoire-visuelle-it154.json. Le moteur de rendu",
        " * échantillonne DANS ces palettes : les couleurs de fourrure du sujet sont",
        " * celles du monde réel, avec variation par graine. Aucune valeur inventée.",
        " */",
        "",
        "export interface CouleurPalette { rgb: [number, number, number]; poids: number }",
        "",
        "export interface PaletteVisuelle {",
        '  source: string;',
        '  imagesAnalysees: number;',
        '  couleurs: CouleurPalette[];',
        "}",
        "",
        "export const PALETTES_VISUELLES_IT154: Record<string, PaletteVisuelle> = {",
    ]
    for cle in cibles + extras:
        m = memoire[cle]
        couleurs = ", ".join(
            f"{{ rgb: [{c['rgb'][0]}, {c['rgb'][1]}, {c['rgb'][2]}], poids: {c['poids']} }}"
            for c in m["palette"]["couleurs"][:6]
        )
        lignes.append(
            f'  "{cle}": {{ source: {json.dumps(m["source"])}, imagesAnalysees: {m["images_analysees"]}, couleurs: [{couleurs}] }},'
        )
    lignes.append("} as const;")
    os.makedirs(os.path.dirname(TS_OUT), exist_ok=True)
    with open(TS_OUT, "w") as f:
        f.write("\n".join(lignes) + "\n")
    print(f"TS écrit: {TS_OUT} ({len(cibles) + len(extras)} palettes)", flush=True)


def main() -> None:
    os.makedirs(TMP, exist_ok=True)
    os.makedirs(ECH, exist_ok=True)
    memoire: dict = {}
    chemin = kaggle_download_vers_disque("alessiocorrado99/animals10", f"{TMP}/animals10.zip")
    if chemin:
        traiter_zip_animaux(chemin, memoire)
    collecter_textures_dtd(memoire)
    memoire_meta = {
        "date": "2026-12-06",
        "methode": "palettes k-means (k=6, pondérées) sur photos réelles redimensionnées 48×48",
        "objets": "non récoltés (aucun dataset Kaggle propre trouvé — noté dans le rapport)",
        "categories": memoire,
    }
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, "w") as f:
        json.dump(memoire_meta, f, ensure_ascii=False, indent=1)
    resume = {c: {"images": m["images_analysees"], "dominante": m["palette"]["couleurs"][0]["rgb"], "source": m["source"]} for c, m in memoire.items()}
    with open(RESUME, "w") as f:
        json.dump(resume, f, ensure_ascii=False, indent=1)
    ecrire_ts(memoire)
    print("MÉMOIRE:", json.dumps(resume, ensure_ascii=False)[:1500], flush=True)


if __name__ == "__main__":
    main()
