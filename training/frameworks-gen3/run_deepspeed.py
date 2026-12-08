#!/usr/bin/env python3
"""RUN DEEPSPEED RÉEL POUR GEN3 — moteur officiel DeepSpeed (ZeRO-1, CPU).

Le sandbox n'a ni GPU ni extension compilée : DeepSpeed supporte le CPU en
première classe (accelerator/real_accelerator.py — DS_ACCELERATOR=cpu) avec
l'optimiseur torch (optimizer.params.torch_adam=true → torch.optim.AdamW,
engine.py::_configure_basic_optimizer) ; fp16 désactivé (fp32, cf.
engine.py::_configure_fp16_optimizer).

Ce run entraîne le JUMEAU TORCH de la couche domaines gen3 : même encodage
(hachage FNV-1a 32 bits → 38 zones, intensité 1.2/occurrence, cap 3.0, miroir
exact de lib/neural/encoding/text-encoder.ts), même corpus, même split que les
runs SNN (training/frameworks-gen3/data/corpus-unifie.jsonl, seed 2024).
La règle GMAL interdit la copie de poids entre architectures : le jumeau ne
remplace PAS les synapses SNN — il sert de VÉRIFICATION croisée de
l'acquisition et exporte une COUCHE DE CONNAISSANCES (affinités
token→domaine avec confiance, provenance tracée) intégrable au cerveau.

Sorties :
  - training/frameworks-gen3/run-deepspeed-rapport.json
  - assets/neural-pretrained/connaissances-deepspeed-v1.json
"""

import json
import math
import os
import sys
import unicodedata
from pathlib import Path

os.environ["DS_ACCELERATOR"] = "cpu"  # AVANT l'import deepspeed (real_accelerator.py)
os.environ.setdefault("MASTER_ADDR", "127.0.0.1")
os.environ.setdefault("MASTER_PORT", "29511")
os.environ.setdefault("RANK", "0")
os.environ.setdefault("WORLD_SIZE", "1")
os.environ.setdefault("LOCAL_RANK", "0")

import torch  # noqa: E402
import torch.nn as nn  # noqa: E402
import deepspeed  # noqa: E402

RACINE = Path(__file__).resolve().parents[2]
DIR_FW = Path(__file__).resolve().parent
RECIPE_DS = json.loads((DIR_FW / "recipes/ds_config.json").read_text(encoding="utf-8"))
PARAMS = json.loads((DIR_FW / "recipe-params.json").read_text(encoding="utf-8"))["deepspeed"]

EPOQUES = 4  # budget CPU du sandbox (ds_config ne définit pas d'époques ; documenté)
ZONE_TAILLE = 38
N_DOMAINES = 18
SEED = 42

DOMAINES = [
    "generation_images", "video", "son", "clips_musicaux", "developpement_web",
    "test", "redaction_documents", "sciences_humaines", "recherche_scientifique",
    "cybersecurite", "hacker", "recherche_web", "multimodal",
    "construction_machines", "vente", "sante_medical", "analyse_donnees",
    "conseiller_commercial",
]


def tokenize(texte: str):
    """Miroir exact de tokenize() (text-encoder.ts) : NFD, diacritiques
    retirés, découpage sur non-alphanumérique."""
    t = unicodedata.normalize("NFD", texte.lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return [tok for tok in __import__("re").split(r"[^a-z0-9]+", t) if tok]


def hash_token(token: str) -> int:
    """Miroir exact de hashToken() : FNV-1a 32 bits, Math.imul (mul 32 bits)."""
    h = 0x811C9DC5
    for ch in token:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def encoder(texte: str):
    """Miroir d'encodeText : intensité 1.2/occurrence, cap 3.0 par zone."""
    vecteur = [0.0] * ZONE_TAILLE
    for token in tokenize(texte):
        zone = hash_token(token) % ZONE_TAILLE
        vecteur[zone] = min(3.0, vecteur[zone] + 1.2)
    return vecteur


def charger_corpus():
    lignes = [
        json.loads(l)
        for l in (DIR_FW / "data/corpus-unifie.jsonl").read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]
    train = [l for l in lignes if l["split"] == "train"]
    test = [l for l in lignes if l["split"] == "test"]
    return train, test


class JumeauDomaines(nn.Module):
    """Jumeau torch de la couche domaines : 38 zones d'entrée → 18 pools."""

    def __init__(self):
        super().__init__()
        self.couche = nn.Linear(ZONE_TAILLE, N_DOMAINES)
        nn.init.zeros_(self.couche.bias)

    def forward(self, x):
        return self.couche(x)


def main():
    torch.manual_seed(SEED)
    train, test = charger_corpus()
    print(f"Corpus : {len(train)} train / {len(test)} test — seed {SEED}")

    # Tensors
    def matrice(lignes):
        xs = torch.tensor([encoder(l["texte"]) for l in lignes], dtype=torch.float32)
        ys = torch.tensor([DOMAINES.index(l["domaine"]) for l in lignes], dtype=torch.long)
        return xs, ys

    x_train, y_train = matrice(train)
    x_test, y_test = matrice(test)

    model = JumeauDomaines()

    # Accuracy AVANT (modèle non entraîné — référence)
    with torch.no_grad():
        logits = model(x_test)
        avant = float((logits.argmax(dim=1) == y_test).float().mean())
    print(f"DeepSpeed AVANT — accuracy test {avant:.4f} (jumeau non entraîné)")

    # Moteur DeepSpeed réel
    config = {k: v for k, v in RECIPE_DS.items() if not k.startswith("RECIPE")}
    try:
        engine, _, _, scheduler = deepspeed.initialize(
            model=model, model_parameters=model.parameters(), config=config
        )
        zero_stage = int(config["zero_optimization"]["stage"])
        print(f"Moteur DeepSpeed initialisé — ZeRO stage {zero_stage}, "
              f"optimizer {type(engine.optimizer).__name__}, "
              f"scheduler {type(scheduler).__name__}")
    except Exception as erreur:  # repli honnête : stage 0 si ZeRO-1 indisponible CPU
        print(f"ZeRO stage {config['zero_optimization']['stage']} indisponible sur ce CPU ({erreur})")
        config["zero_optimization"]["stage"] = 0
        engine, _, _, scheduler = deepspeed.initialize(
            model=model, model_parameters=model.parameters(), config=config
        )
        zero_stage = int(config["zero_optimization"]["stage"])
        print(f"Repli ZeRO stage {zero_stage} — moteur initialisé")

    batch_size = PARAMS["train_batch_size"]
    pas_par_epoque = math.ceil(len(train) / batch_size)
    print(f"Entraînement : {EPOQUES} époques × {pas_par_epoque} pas (batch {batch_size}, "
          f"warmup {PARAMS['warmup_num_steps']} pas, lr {PARAMS['lr']})")

    historique = []
    pas_total = 0
    for epoque in range(1, EPOQUES + 1):
        perm = torch.randperm(len(train), generator=torch.Generator().manual_seed(SEED + epoque))
        pertes = []
        for i in range(0, len(train), batch_size):
            indices = perm[i : i + batch_size]
            xb, yb = x_train[indices], y_train[indices]
            logits = engine(xb)
            perte = nn.functional.cross_entropy(logits, yb)
            engine.backward(perte)
            engine.step()
            scheduler.step()
            pas_total += 1
            pertes.append(float(perte.detach()))
        with torch.no_grad():
            logits = model(x_test)
            acc = float((logits.argmax(dim=1) == y_test).float().mean())
        historique.append({
            "epoch": epoque,
            "loss_moyenne": round(sum(pertes) / len(pertes), 5),
            "accuracy_test": round(acc, 4),
            "lr": round(float(scheduler.get_last_lr()[0]), 6),
        })
        print(f"  epoch {epoque}/{EPOQUES} — loss {historique[-1]['loss_moyenne']}, "
              f"accuracy test {acc:.4f}, lr {historique[-1]['lr']}")

    apres = historique[-1]["accuracy_test"]
    print(f"DeepSpeed APRÈS — accuracy test {apres} (avant {avant:.4f})")

    # ─── Couche de connaissances : affinités token → domaine (PAS des poids) ──
    signatures = json.loads((DIR_FW / "data/signatures.json").read_text(encoding="utf-8"))
    mots_cles = json.loads((DIR_FW / "data/mots-cles.json").read_text(encoding="utf-8"))
    connaissances = []
    for domaine, tokens in {**mots_cles, **signatures}.items():
        for token in sorted(set(tokens)):
            vecteur = encoder(token)
            if sum(vecteur) == 0:
                continue
            with torch.no_grad():
                probs = torch.softmax(model(torch.tensor([vecteur])), dim=1)[0]
            idx = int(DOMAINES.index(domaine))
            confiance = float(probs[idx])
            connaissances.append({
                "token": token,
                "domaine": domaine,
                "confiance": round(confiance, 4),
                "argmax_model": DOMAINES[int(probs.argmax())],
                "provenance": {
                    "framework": "deepspeed",
                    "run": "run_deepspeed.py (ZeRO-1 CPU, jumeau torch)",
                    "date": __import__("datetime").datetime.now().isoformat(),
                    "type": "affinite_token_domaine",
                },
            })
    chemin_connaissances = RACINE / "assets/neural-pretrained/connaissances-deepspeed-v1.json"
    chemin_connaissances.write_text(json.dumps({
        "version": 1,
        "genereLe": __import__("datetime").datetime.now().isoformat(),
        "type": "connaissances (affinités token→domaine, confiance softmax — PAS des poids)",
        "note_architecture": "Règle GMAL : aucune copie de poids entre architectures ; ces affinités sont des connaissances vérifiées par le jumeau torch, intégrables au cerveau gen3 avec provenance.",
        "run": {
            "zero_stage": zero_stage,
            "epoques": EPOQUES,
            "pas_total": pas_total,
            "batch": batch_size,
            "lr": PARAMS["lr"],
            "warmup": PARAMS["warmup_num_steps"],
            "accuracy_avant": round(avant, 4),
            "accuracy_apres": apres,
            "historique": historique,
        },
        "connaissances": connaissances,
    }, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Connaissances exportées : {chemin_connaissances} ({len(connaissances)} tokens)")

    rapport = {
        "genereLe": __import__("datetime").datetime.now().isoformat(),
        "framework": "deepspeed",
        "moteur": {"version": deepspeed.__version__, "zero_stage": zero_stage,
                   "accelerateur": "cpu", "optimizer": "AdamW (torch_adam)",
                   "scheduler": "WarmupLR"},
        "corpus": {"train": len(train), "test": len(test)},
        "accuracy_avant": round(avant, 4),
        "accuracy_apres": apres,
        "gain_points": round(100 * (apres - avant), 2),
        "historique": historique,
        "connaissances": {"chemin": str(chemin_connaissances.relative_to(RACINE)),
                          "tokens": len(connaissances)},
    }
    chemin_rapport = DIR_FW / "run-deepspeed-rapport.json"
    chemin_rapport.write_text(json.dumps(rapport, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Rapport : {chemin_rapport}")


if __name__ == "__main__":
    sys.exit(main())
