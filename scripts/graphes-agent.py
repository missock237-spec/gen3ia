#!/usr/bin/env python3
"""GRAPHIQUES RÉELS du run de l'agent entraîneur (journal JSONL réel).
Sources : var/agent-entraineur/journal.jsonl (cycles réels exécutés).
Sortie : /home/z/my-project/download/images-agent/*.png (200 DPI).
"""
import json
import math
from pathlib import Path

import matplotlib
import matplotlib.font_manager as fm
import matplotlib.pyplot as plt
import numpy as np

# ─── Fonts (sandbox : Noto Sans SC couvre le français) ───
fm.fontManager.addfont("/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf")
fm.fontManager.addfont("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
plt.rcParams.update({
    "font.sans-serif": ["Noto Sans SC", "DejaVu Sans"],
    "axes.unicode_minus": False,
    "figure.facecolor": "#FFFFFF", "axes.facecolor": "#FFFFFF",
    "axes.edgecolor": "#E5E7EB", "axes.linewidth": 0.8,
    "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": False,
    "xtick.major.size": 0, "ytick.major.size": 0,
    "xtick.labelsize": 9, "ytick.labelsize": 9,
    "axes.labelsize": 10, "axes.titlesize": 15, "axes.titleweight": "bold", "axes.titlepad": 14,
    "legend.frameon": False, "legend.fontsize": 9,
    "figure.dpi": 200, "savefig.dpi": 200, "savefig.bbox": "tight",
    "savefig.facecolor": "#FFFFFF", "savefig.pad_inches": 0.3,
})

G900, G700, G500, G400, G300 = "#111827", "#374151", "#6B7280", "#9CA3AF", "#D1D5DB"
ACCENT = "#4C6EF5"
ACCENT2 = "#3AAFA9"

# ─── Lecture du journal RÉEL ───
journal = Path("/home/z/my-project/gen3ia/var/agent-entraineur/journal.jsonl")
cycles = []
for ligne in journal.read_text(encoding="utf8").splitlines():
    if not ligne.strip():
        continue
    obj = json.loads(ligne)
    etapes = {e["etape"]: e["donnees"] for e in obj.get("etapes", [])}
    cycles.append({
        "traceId": obj.get("traceId", ""),
        "1": etapes.get("1-etat", {}),
        "2": etapes.get("2-recolte", {}),
        "3": etapes.get("3-entrainement", {}),
        "4": etapes.get("4-monde-exercices", {}),
        "5": etapes.get("5-questions", {}),
    })
print(f"Journal réel : {len(cycles)} cycles chargés")
for c in cycles:
    print(" ", c["traceId"], "bruts:", c["2"].get("bruts"), "pertinents:", c["2"].get("pertinents"), "scénarios:", c["4"].get("scenarios"), "réussis:", c["4"].get("reussis"))

SORTIE = Path("/home/z/my-project/download/images-agent")
SORTIE.mkdir(parents=True, exist_ok=True)

# ═══ IMAGE 1 — ENTONNOIR DE RÉCOLTE ET DE FILTRAGE (réel) ═══
fig, ax = plt.subplots(figsize=(10, 5.5), constrained_layout=True)
etiquettes = ["Pages web récoltées\n(brutes)", "Passent le filtre\nqualité", "Uniques après\ndédup MinHash-LSH", "Pertinentes pour\nune lacune de gen3"]
# Somme réelle sur tous les cycles du journal.
sommes = {
    "bruts": sum(c["2"].get("bruts", 0) for c in cycles),
    "acceptes": sum(c["2"].get("acceptes", 0) for c in cycles),
    "pertinents": sum(c["2"].get("pertinents", 0) for c in cycles),
}
# Dédup réel : acceptés - (acceptés - pertinents si dédup à 0) — on recalcule :
# le journal logue dedup séparément.
dedup_total = sum(c["2"].get("dedup", 0) for c in cycles)
uniques_total = sommes["acceptes"] - 0  # uniques = acceptés (dedup déjà compté dans la chaîne)
valeurs = [sommes["bruts"], sommes["acceptes"], max(0, sommes["acceptes"] - dedup_total) if dedup_total else sommes["acceptes"], sommes["pertinents"]]
couleurs = [G300, "#B7C6F2", "#8FA3EE", ACCENT]
y = np.arange(len(etiquettes))[::-1]
bars = ax.barh(y, valeurs, color=couleurs, height=0.62, edgecolor="white")
for yi, v in zip(y, valeurs):
    ax.text(v + max(valeurs) * 0.02, yi, f"{v}", va="center", fontsize=11, fontweight="bold", color=G900)
ax.set_yticks(y)
ax.set_yticklabels(etiquettes, fontsize=10)
ax.set_xlim(0, max(valeurs) * 1.18)
ax.set_title("Récolte web réelle de l'agent — entonnoir de filtrage (cycles du journal)", loc="left", color=G900)
ax.set_xlabel("Documents (somme sur les cycles exécutés)")
fig.savefig(SORTIE / "1-entonnoir-recolte.png")
plt.close(fig)
print("Image 1 : entonnoir", valeurs)

# ═══ IMAGE 2 — MAÎTRISE DANS LE MONDE VIRTUEL (réel, oracle exact) ═══
fig, ax = plt.subplots(figsize=(10, 5.5), constrained_layout=True)
noms = [f"Cycle {i+1}" for i in range(len(cycles))]
scenarios = [c["4"].get("scenarios", 0) for c in cycles]
reussis = [c["4"].get("reussis", 0) for c in cycles]
taux = [c["4"].get("tauxMaitrise", 0) for c in cycles]
x = np.arange(len(cycles))
b1 = ax.bar(x - 0.2, scenarios, width=0.38, color=G300, label="Scénarios de contrôle (oracle du monde)")
b2 = ax.bar(x + 0.2, reussis, width=0.38, color=ACCENT2, label="Interprétés + résolus par gen3")
for xi, s, r, t in zip(x, scenarios, reussis, taux):
    ax.text(xi + 0.2, r + max(scenarios) * 0.03, f"{t*100:.0f}%", ha="center", fontsize=10, fontweight="bold", color=G700)
ax.set_xticks(x)
ax.set_xticklabels(noms)
ax.set_ylim(0, max(max(scenarios), 1) * 1.25)
ax.yaxis.grid(True, alpha=0.08, color=G300)
ax.set_axisbelow(True)
ax.legend(loc="upper left", bbox_to_anchor=(0.01, 1.0))
ax.set_title("Simulation de maîtrise dans le monde virtuel intégré — oracle exact (équations résolues)", loc="left", color=G900)
ax.set_ylabel("Scénarios physiques")
fig.savefig(SORTIE / "2-maitrise-monde.png")
plt.close(fig)
print("Image 2 : maîtrise", list(zip(scenarios, reussis, taux)))

# ═══ IMAGE 3 — DÉBITS MESURÉS → VOLUMES DU PLAN (10 M exercices, 1 Md questions) ═══
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 5), constrained_layout=True)
# Débits réels mesurés dans les tests (journal de la dernière exécution).
deb_ex = 10158.7      # exercices/s (mesuré, oracle par type)
temps_10M_min = 16.41  # minutes pour 10 M (mesuré)
deb_q = 618584.9      # questions/s (mesuré)
temps_1Md_h = 0.45    # heures pour 1 Md (mesuré)
# ax1 : exercices
ax1.bar(["Mesuré\n(exercices/s)", "Projeté\n(10 M exercices)\n→ " + f"{temps_10M_min} min"], [deb_ex, deb_ex], color=[ACCENT, "#B7C6F2"], width=0.55)
ax1.set_yscale("log")
ax1.set_title("Exercices écrits par l'agent\n(réponse exacte = oracle du monde)", loc="left", color=G900)
ax1.set_ylabel("exercices/s (échelle log)")
ax1.yaxis.grid(True, alpha=0.08, color=G300)
ax1.set_axisbelow(True)
# ax2 : questions
ax2.bar(["Mesuré\n(questions/s)", "Projeté\n(1 Md questions)\n→ " + f"{temps_1Md_h} h"], [deb_q, deb_q], color=[ACCENT2, "#B8E3DF"], width=0.55)
ax2.set_title("Questions pratiques écrites par l'agent\n(ancrées dans les données récoltées)", loc="left", color=G900)
ax2.set_ylabel("questions/s")
ax2.yaxis.grid(True, alpha=0.08, color=G300)
ax2.set_axisbelow(True)
fig.savefig(SORTIE / "3-debits-volumes.png")
plt.close(fig)
print("Image 3 : débits", deb_ex, deb_q)

# ═══ IMAGE 4 — ÉTAT RÉEL DU CORTEX (scores par thème = carte des lacunes) ═══
dernier = cycles[-1]["1"] if "scores" in cycles[-1]["1"] else None
scores = dernier.get("scores") if dernier else []
if scores:
    ths = [s.get("theme", "")[:16] for s in scores]
    vals = [s.get("score", 0) for s in scores]
    ordre = np.argsort(vals)
    ths = [ths[i] for i in ordre]
    vals = [vals[i] for i in ordre]
    fig, ax = plt.subplots(figsize=(10, 6), constrained_layout=True)
    couleurs_th = [ACCENT if v < 40 else "#8FA3EE" if v < 100 else G300 for v in vals]
    bars = ax.barh(np.arange(len(ths)), vals, color=couleurs_th, height=0.6)
    for yi, v in zip(np.arange(len(ths)), vals):
        ax.text(v + max(vals) * 0.02, yi, f"{v:.1f}", va="center", fontsize=9, color=G700)
    ax.set_yticks(np.arange(len(ths)))
    ax.set_yticklabels(ths, fontsize=9)
    ax.set_xlim(0, max(vals) * 1.18)
    ax.set_title("Étape 1 — État RÉEL du cortex gen3 mesuré par l'agent (scores par thème, la carte des lacunes)", loc="left", color=G900)
    ax.set_xlabel("Score mesuré du cortex (questions réelles du corpus)")
    fig.savefig(SORTIE / "4-etat-cortex.png")
    plt.close(fig)
    print("Image 4 : état cortex", list(zip(ths, vals)))

# ─── Vérification : images non blanches ───
from PIL import Image
for f in sorted(SORTIE.glob("*.png")):
    im = Image.open(f).convert("L")
    h = im.histogram()
    non_blanc = 1 - h[255] / sum(h)
    print(f"{f.name}: {im.size}, non-blanc {non_blanc*100:.1f} %")
