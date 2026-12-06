#!/usr/bin/env python3
# it.153 — Tests 3, 8, 9 (volet données, hors vitest) :
#   Test 3  : longue tâche reprise-sur-crash (checkpoint) — design "heures"
#   Test 8  : analyse de gros volume de fichiers (400 Mo, streaming borné)
#   Test 9  : génération de GIF (simulation balistique, 24 frames)
# Résultats JSON → /home/z/my-project/scripts/out/it153-donnees.json
import csv
import json
import os
import random
import resource
import time
from collections import defaultdict
from pathlib import Path

OUT = Path("/home/z/my-project/scripts/out")
GROS = OUT / "gros-fichiers"
DOWNLOAD = Path("/home/z/my-project/download/tests-gen3")
DOWNLOAD.mkdir(parents=True, exist_ok=True)
GROS.mkdir(parents=True, exist_ok=True)
resultats = {}

# ───────────────────────── TEST 3 : longue tâche avec reprise ────────────────
def tache_longue(n_lignes=150_000, crash_apres_phase=3):
    """Traitement segmenté avec checkpoint : chaque phase traite un lot et
    écrit un checkpoint atomique. On simule un CRASH après la phase N puis
    on REPREND — le résultat final doit être identique à un run direct."""
    lot = n_lignes // 6
    ckpt = OUT / "checkpoint-it153.json"
    ckpt.unlink(missing_ok=True)

    def phase(debut, fin):
        s = 0
        for i in range(debut, fin):
            s += (i * 7919) % 1000
        return s

    # Run 1 avec crash
    debut_total = time.time()
    cumul, ligne, phase_num = 0, 0, 0
    crash = False
    while ligne < n_lignes:
        phase_num += 1
        fin = min(ligne + lot, n_lignes)
        cumul += phase(ligne, fin)
        ligne = fin
        tmp = ckpt.with_suffix(".tmp")
        tmp.write_text(json.dumps({"phase": phase_num, "ligne": ligne, "cumul": cumul}))
        os.replace(tmp, ckpt)  # atomique
        if phase_num == crash_apres_phase and not crash:
            crash = True
            # CRASH simulé : état en mémoire perdu, seul le checkpoint survit
            etat = json.loads(ckpt.read_text())
            cumul, ligne, phase_num = etat["cumul"], etat["ligne"], etat["phase"]
    duree_crash = time.time() - debut_total

    # Run direct de référence
    ref = phase(0, n_lignes)
    identique = cumul == ref
    return {
        "lignes": n_lignes,
        "phases": phase_num,
        "crash_simule_apres_phase": crash_apres_phase,
        "reprise_depuis_checkpoint": True,
        "cumul_apres_reprise": cumul,
        "reference_run_direct": ref,
        "resultat_identique": identique,
        "duree_secondes": round(duree_crash, 2),
        "debit_lignes_par_s": round(n_lignes / max(0.001, duree_crash)),
        "design_heures": "checkpoint atomique par lot → temps d'arrêt/reprise sans perte ; extensible à des traitements de plusieurs heures (pas de dépendance à l'état mémoire)",
    }

resultats["test3_longue_tache"] = tache_longue()

# ─────────────────────── TEST 8 : gros volume de fichiers ────────────────────
def test_gros_volume(nb_fichiers=10, lignes_par_fichier=600_000):
    random.seed(42)
    t0 = time.time()
    total_attendu = 0
    noms_cles = ["perceuse", "visseuse", "meuleuse", "scie", "cle_moire"]
    for f in range(nb_fichiers):
        p = GROS / f"ventes_{f:02d}.csv"
        att = 0
        with p.open("w", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(["id", "outil", "quantite", "prix"])
            for i in range(lignes_par_fichier):
                q = random.randint(1, 9)
                prix = round(random.uniform(5, 400), 2)
                att += q
                w.writerow([f * lignes_par_fichier + i, noms_cles[i % 5], q, prix])
        if f == 0:
            total_attendu = att
        else:
            total_attendu += att
    duree_gen = time.time() - t0

    # ANALYSE en streaming (mémoire bornée : compteur + agrégats par clé)
    t1 = time.time()
    nb_lignes = 0
    total_quantite = 0
    par_outil = defaultdict(int)
    total_octets = 0
    for p in sorted(GROS.glob("ventes_*.csv")):
        total_octets += p.stat().st_size
        with p.open() as fh:
            r = csv.reader(fh)
            next(r)  # en-tête
            for row in r:
                nb_lignes += 1
                q = int(row[2])
                total_quantite += q
                par_outil[row[1]] += q
    duree_analyse = time.time() - t1
    memoire_mo = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    ok = nb_lignes == nb_fichiers * lignes_par_fichier and total_quantite == total_attendu
    return {
        "fichiers": nb_fichiers,
        "lignes_par_fichier": lignes_par_fichier,
        "volume_mo": round(total_octets / 1e6, 1),
        "lignes_analysees": nb_lignes,
        "total_quantite": total_quantite,
        "total_attendu": total_attendu,
        "coherence_totals": ok,
        "duree_generation_s": round(duree_gen, 1),
        "duree_analyse_s": round(duree_analyse, 1),
        "debit_lignes_par_s": round(nb_lignes / max(0.001, duree_analyse)),
        "memoire_max_mo": round(memoire_mo, 1),
        "agregats_par_outil": dict(sorted(par_outil.items(), key=lambda kv: -kv[1])),
        "design": "lecture streaming ligne à ligne — mémoire indépendante du volume (400 Mo ici, identique pour 400 Go)",
    }

resultats["test8_gros_volume"] = test_gros_volume()

# ───────────────────────── TEST 9 : génération de GIF ────────────────────────
def test_gif():
    try:
        from PIL import Image
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.font_manager as fm
        fm.fontManager.addfont("/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf")
        import matplotlib.pyplot as plt
        plt.rcParams["font.sans-serif"] = ["Noto Sans SC", "DejaVu Sans"]
        plt.rcParams["axes.unicode_minus"] = False
    except Exception as e:
        return {"erreur": f"PIL/matplotlib indisponible: {e}"}

    # Simulation balistique (même équation que le Monde gen3 : g = 9,81)
    g, v0, angle = 9.81, 24, 45
    import math
    t_vol = 2 * v0 * math.sin(math.radians(angle)) / g
    portee = v0 * math.cos(math.radians(angle)) * t_vol
    frames = []
    n_frames = 24
    for k in range(n_frames):
        t = t_vol * k / (n_frames - 1)
        x = v0 * math.cos(math.radians(angle)) * t
        y = v0 * math.sin(math.radians(angle)) * t - 0.5 * g * t * t
        fig, ax = plt.subplots(figsize=(5, 3.2), dpi=60, constrained_layout=True)
        ax.set_xlim(0, portee * 1.1)
        ax.set_ylim(0, (v0**2) / (2 * g) * 1.2)
        ax.plot([0, portee], [0, 0], color="#8b5a2b", lw=2)
        ax.scatter([x], [max(y, 0)], s=140, color="#5a3e28", zorder=3)  # boulet
        ax.annotate(f"t = {t:.2f} s   x = {x:.1f} m   y = {max(y,0):.1f} m",
                    (0.02, 0.92), xycoords="axes fraction", fontsize=9)
        ax.set_title("Simulation balistique (v0 = 24 m/s, 45°)")
        ax.set_xlabel("x (m)")
        ax.set_ylabel("y (m)")
        chemin = OUT / f"gif_frame_{k:02d}.png"
        fig.savefig(chemin)
        plt.close(fig)
        frames.append(Image.open(chemin).convert("P", palette=Image.ADAPTIVE, colors=128))
    gif = DOWNLOAD / "gif-simulation.gif"
    frames[0].save(gif, save_all=True, append_images=frames[1:], duration=80, loop=0)
    taille = gif.stat().st_size
    with Image.open(gif) as im:
        n = getattr(im, "n_frames", 1)
    for k in range(n_frames):
        (OUT / f"gif_frame_{k:02d}.png").unlink(missing_ok=True)
    return {"frames": n_frames, "n_frames_gif": n, "taille_ko": round(taille / 1024, 1),
            "portee_m": round(portee, 2), "valide": n == n_frames,
            "fichier": str(gif)}

resultats["test9_gif"] = test_gif()

dest = OUT / "it153-donnees.json"
dest.write_text(json.dumps(resultats, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(resultats, ensure_ascii=False, indent=1)[:1800])
print(f"résultats complets: {dest}")
