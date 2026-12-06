"""PALETTE OURS (it.154b) — animals10 ne contient PAS d'ours (10 classes :
chien, cheval, éléphant, papillon, poule, chat, vache, mouton, araignée,
écureuil — supposition « orso » fausse). La fourrure est donc issue de
kaggle/hoturam/bear-dataset (8 Mo, photos réelles d'ours). Injecte la
palette dans memoire-visuelle-it154.json + régénère le TS + vend 2 photos.
"""
import io
import json
import os
import zipfile

import numpy as np
import requests
from PIL import Image
from scipy.cluster.vq import kmeans2

GEN3 = "/home/z/my-project/gen3ia"
OUT_JSON = f"{GEN3}/data/memoire-visuelle/memoire-visuelle-it154.json"
ECH = f"{GEN3}/data/echantillons/visuels"
TS = f"{GEN3}/lib/neural/generation/photoreal/palettes-visuelles-it154.ts"
TMP = "/home/z/my-project/scripts/out/it154/bear.zip"
TOKEN = os.environ.get("KAGGLE_TOKEN", "")
PAR_CLASSE = 20


def palette_de(images: list[Image.Image], k: int = 6) -> dict:
    pixels = []
    for im in images[:12]:
        pixels.append(np.asarray(im.resize((48, 48)), dtype=np.float32).reshape(-1, 3))
    pts = np.concatenate(pixels, axis=0)
    pts = pts[:: max(1, len(pts) // 12000)]
    centres, labels = kmeans2(pts, k, minit="++", seed=42, iter=20)
    poids = np.bincount(labels, minlength=len(centres)).astype(float)
    poids /= poids.sum()
    ordre = np.argsort(-poids)
    couleurs = [{"rgb": [int(round(c)) for c in centres[i]], "poids": round(float(poids[i]), 3)} for i in ordre]
    return {"couleurs": couleurs}


def main() -> None:
    if not (os.path.exists(TMP) and os.path.getsize(TMP) > 1e5):
        r = requests.get(
            "https://www.kaggle.com/api/v1/datasets/download/hoturam/bear-dataset",
            headers={"Authorization": f"Bearer {TOKEN}"},
            timeout=240, stream=True,
        )
        if r.status_code != 200:
            print(f"HTTP {r.status_code} — palette ours absente (le moteur retombe sur ses constantes)")
            return
        recu = 0
        with open(TMP, "wb") as f:
            for m in r.iter_content(1 << 20):
                f.write(m)
                recu += len(m)
        print(f"téléchargé {recu/1e6:.1f} Mo", flush=True)
    images: list[Image.Image] = []
    with zipfile.ZipFile(TMP) as z:
        noms = [n for n in z.namelist() if n.lower().endswith((".jpg", ".jpeg", ".png")) and not n.startswith("__MACOSX")]
        for n in sorted(noms):
            try:
                im = Image.open(io.BytesIO(z.read(n))).convert("RGB")
                if min(im.size) < 64:
                    continue
                images.append(im)
            except Exception:
                continue
            if len(images) >= PAR_CLASSE:
                break
    if len(images) < 8:
        print(f"seulement {len(images)} images exploitables — ignoré")
        return
    pal = palette_de(images)
    os.makedirs(ECH, exist_ok=True)
    for i, im in enumerate(images[:2]):
        im2 = im.copy()
        im2.thumbnail((256, 256))
        im2.save(f"{ECH}/ours-{i + 1}.jpg", quality=82)

    doc = json.load(open(OUT_JSON))
    doc["categories"]["ours"] = {
        "source": "kaggle/hoturam/bear-dataset (photos réelles d'ours)",
        "categorie_dossier": "bear",
        "images_analysees": len(images),
        "palette": pal,
    }
    with open(OUT_JSON, "w") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)

    # régénère le TS complet (ours + animaux + textures)
    cibles = [c for c in ("ours", "chien", "chat", "vache", "mouton", "cheval") if c in doc["categories"]]
    extras = [c for c in doc["categories"] if c not in cibles][:12]
    lignes = [
        "/**",
        " * MÉMOIRE VISUELLE PHOTORÉALISTE — palettes issues de PHOTOS RÉELLES (it.154, GÉNÉRÉ).",
        " * k-means (k=6, pondéré) : ours = hoturam/bear-dataset ; autres animaux =",
        " * alessiocorrado99/animals10 ; surfaces = DTD Oxford. Consigné dans",
        " * data/memoire-visuelle/. Le moteur échantillonne DANS ces palettes :",
        " * couleurs du monde réel, variation par graine. Aucune valeur inventée.",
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
        m = doc["categories"][cle]
        couleurs = ", ".join(
            f"{{ rgb: [{c['rgb'][0]}, {c['rgb'][1]}, {c['rgb'][2]}], poids: {c['poids']} }}"
            for c in m["palette"]["couleurs"][:6]
        )
        lignes.append(
            f'  "{cle}": {{ source: {json.dumps(m["source"])}, imagesAnalysees: {m["images_analysees"]}, couleurs: [{couleurs}] }},'
        )
    lignes.append("} as const;")
    with open(TS, "w") as f:
        f.write("\n".join(lignes) + "\n")
    print(f"palette ours: {pal['couleurs'][0]['rgb']}… ({len(images)} photos réelles) — TS régénéré", flush=True)


if __name__ == "__main__":
    main()
