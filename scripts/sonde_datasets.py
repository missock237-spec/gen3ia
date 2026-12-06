"""Sonde des datasets HF (FLEURS fr_fr, ESC-50) : champs réels, genres, catégories.

Exécuter depuis /home/z/my-project (jamais depuis gen3ia/ : le dossier local
datasets/ masquerait la bibliothèque).
"""
import os
from datasets import load_dataset

os.environ.setdefault("HF_TOKEN", "")  # injecté par l'appelant

def sonde_fleurs() -> None:
    ds = load_dataset("google/fleurs", "fr_fr", split="train", streaming=True)
    it = iter(ds)
    genres = {}
    for i in range(12):
        r = next(it)
        g = r.get("gender", "?")
        genres[g] = genres.get(g, 0) + 1
        if i == 0:
            print("FLEURS champs:", sorted(r.keys()))
            a = r["audio"]
            print("  audio fs:", a["sampling_rate"], "durée:", round(len(a["array"]) / a["sampling_rate"], 1), "s")
    print("FLEURS genres (12 échantillons):", genres)

def sonde_esc50() -> None:
    ds = load_dataset("ashraq/esc50", split="train", streaming=True)
    it = iter(ds)
    r = next(it)
    print("ESC50 champs:", sorted(r.keys()))
    cats = set()
    for i in range(40):
        cats.add(next(it)["category"])
    print("ESC50 catégories vues:", sorted(cats))

if __name__ == "__main__":
    sonde_fleurs()
    sonde_esc50()
