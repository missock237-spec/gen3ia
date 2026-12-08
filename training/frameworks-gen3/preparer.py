#!/usr/bin/env python3
"""PRÉPARATEUR DES RUNS FRAMEWORKS → GEN3 (données 100 % réelles).

Lit les 4 recettes officielles (training/frameworks-gen3/recipes/) extraites
des dépôts clonés (Axolotl, AutoTrain Advanced, DeepSpeed, NeMo Speech),
construit le corpus unifié des 18 domaines gen3 à partir :
  - des échantillons commis (training/gen3-domain-datasets/data/echantillons/) ;
  - des datasets v4 locaux (datasets/<id>/train.jsonl) via un mapping
    explicite et non ambigu, plafonné (MAX_PAR_DOMAINE = 400 comme le trainer) ;
et produit :
  - data/corpus-unifie.jsonl      — corpus + split partagé (seed 2024,
                                    TEST_RATIO 0.15, miroir du trainer TS) ;
  - data/axolotl-corpus.jsonl     — format Alpaca officiel Axolotl
                                    {instruction, input, output} (train only) ;
  - data/autotrain/train.jsonl|valid.jsonl — format officiel AutoTrain
                                    (colonne `messages`, chatml) ;
  - data/nemo-manifest.jsonl      — manifest au schéma officiel NeMo Speech
                                    (audio_filepath/text/duration/lang), durées
                                    ÉNONCÉES par les données uniquement ;
  - recipe-params.json            — hyperparamètres compilés (validés contre
                                    les champs des schémas des frameworks)
                                    consommés par scripts/pretrain-frameworks.ts
                                    et run_deepspeed.py.
"""

import json
import random
import re
import sys
import unicodedata
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]  # gen3ia/
DIR_ECHANTILLONS = RACINE / "training/gen3-domain-datasets/data/echantillons"
DIR_DATASETS = RACINE / "datasets"
SORTIE = Path(__file__).resolve().parent / "data"

SEED_SPLIT = 2024          # miroir du shuffle du trainer TS (createRng(2024))
TEST_RATIO = 0.15          # miroir TEST_RATIO
MAX_PAR_DOMAINE = 400      # miroir MAX_PAR_DOMAINE (FR+EN confondus, ancres incluses)

# 18 domaines gen3 (miroir DOMAINES de scripts/pretrain-brain-domaines.ts)
DOMAINES = [
    "generation_images", "video", "son", "clips_musicaux", "developpement_web",
    "test", "redaction_documents", "sciences_humaines", "recherche_scientifique",
    "cybersecurite", "hacker", "recherche_web", "multimodal",
    "construction_machines", "vente", "sante_medical", "analyse_donnees",
    "conseiller_commercial",
]

# Mapping explicite datasets v4 → domaine gen3 (non ambigu uniquement).
MAPPING_DATASETS = {
    "generation_images": ["images"],
    "video": ["video"],
    "son": ["voice"],
    "clips_musicaux": ["music"],
    "developpement_web": ["code"],
    "redaction_documents": ["writing"],
    "cybersecurite": ["security"],
    "multimodal": ["multimodal"],
}

# Champs requis par les schémas officiels (validation minimale des recettes).
CHAMPS_REQUIS = {
    "axolotl": ["base_model", "datasets", "learning_rate", "num_epochs",
                "optimizer", "lr_scheduler", "gradient_accumulation_steps",
                "micro_batch_size", "output_dir"],
    "autotrain": ["task", "base_model", "data", "params"],
    "nemo": ["model", "trainer"],
}


def tokenize(texte: str):
    """Miroir exact de tokenize() (lib/neural/encoding/text-encoder.ts)."""
    t = unicodedata.normalize("NFD", texte.lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return [tok for tok in re.split(r"[^a-z0-9]+", t) if tok]


def lire_jsonl(chemin: Path):
    lignes = []
    for ligne in chemin.read_text(encoding="utf-8").splitlines():
        ligne = ligne.strip()
        if not ligne:
            continue
        try:
            lignes.append(json.loads(ligne))
        except json.JSONDecodeError:
            pass  # ligne corrompue ignorée (miroir du driver TS)
    return lignes


def charger_corpus():
    """Échantillons commis + datasets v4 plafonnés. Ordre déterministe."""
    corpus = {d: [] for d in DOMAINES}
    stats = {}
    for domaine in DOMAINES:
        # 1) échantillons commis (120/domaine, licence CC-BY-4.0-synthetic-gen3ia)
        src = DIR_ECHANTILLONS / f"{domaine}.jsonl"
        if src.exists():
            for ligne in lire_jsonl(src):
                instr = ligne.get("instruction", "")
                if isinstance(instr, str) and len(instr) >= 10:
                    corpus[domaine].append({
                        "instruction": instr,
                        "input": str(ligne.get("input", "") or ""),
                        "output": str(ligne.get("output", "") or ""),
                        "language": str(ligne.get("language", "fr")),
                        "source": "echantillons",
                    })
        # 2) datasets v4 locaux (mapping explicite)
        for ds_id in MAPPING_DATASETS.get(domaine, []):
            ds = DIR_DATASETS / ds_id / "train.jsonl"
            if not ds.exists():
                continue
            for ligne in lire_jsonl(ds):
                if len(corpus[domaine]) >= MAX_PAR_DOMAINE:
                    break
                instr = ligne.get("instruction", "")
                if isinstance(instr, str) and len(instr) >= 10:
                    corpus[domaine].append({
                        "instruction": instr,
                        "input": str(ligne.get("input", "") or ""),
                        "output": str(ligne.get("output", "") or ""),
                        "language": str(ligne.get("language", "fr")),
                        "source": f"dataset:{ds_id}",
                    })
        stats[domaine] = len(corpus[domaine])
    return corpus, stats


def signatures_domaines(corpus, mots_cles):
    """Miroir exact de construireSignatures (driver TS) : tokens rares
    inter-domaines (fréquence ≤2, occurrences ≥2) + mots-clés, cap 24."""
    frequence = {}
    tokens_par_domaine = {}
    for domaine, echantillons in corpus.items():
        compteur = {}
        for echantillon in echantillons[:4000]:
            for token in tokenize(echantillon["instruction"]):
                if len(token) < 3:
                    continue
                compteur[token] = compteur.get(token, 0) + 1
        tokens_par_domaine[domaine] = compteur
    for compteur in tokens_par_domaine.values():
        for token in compteur:
            frequence[token] = frequence.get(token, 0) + 1
    signatures = {}
    for domaine, compteur in tokens_par_domaine.items():
        frequentes = sorted(
            ((tok, occ) for tok, occ in compteur.items()
             if frequence[tok] <= 2 and occ >= 2),
            key=lambda x: (-x[1], x[0]),
        )
        prendus = [tok for tok, _ in frequentes[:24]]
        fusion = list(dict.fromkeys(list(mots_cles.get(domaine, [])) + prendus))
        signatures[domaine] = fusion[:24]
    return signatures


def texte_entrainement(instruction, signatures_domaine, max_tokens=6):
    """Miroir exact de texteEntrainement (cap 6 ancres)."""
    vus = []
    for token in tokenize(instruction):
        if token in signatures_domaine and token not in vus:
            vus.append(token)
            if len(vus) >= max_tokens:
                break
    return " ".join(vus)


def mots_cles_domaines():
    """Mots-clés FR (miroir MOTS_CLES du driver TS — sous-ensemble suffisant
    pour l'amorçage lexical ; les signatures rares complètent)."""
    return {
        "generation_images": ["image", "visuel", "prompt", "style", "photo", "illustration"],
        "video": ["video", "clip", "film", "storyboard", "montage", "rendu"],
        "son": ["son", "audio", "voix", "ambiance", "sonore", "sound"],
        "clips_musicaux": ["musique", "refrain", "bpm", "genre", "music", "song"],
        "developpement_web": ["web", "html", "css", "javascript", "react", "api", "site"],
        "test": ["test", "tests", "qualite", "couverture", "qa", "pytest", "jest"],
        "redaction_documents": ["document", "rapport", "rediger", "courrier", "manuel", "writing"],
        "sciences_humaines": ["histoire", "sociologie", "philosophie", "culture", "societe", "anthropology"],
        "recherche_scientifique": ["science", "protocole", "hypothese", "experience", "research", "study"],
        "cybersecurite": ["securite", "cyber", "incident", "vulnerabilite", "patch", "cve", "mfa"],
        "hacker": ["ctf", "hacker", "flag", "challenge", "pentest", "exploit", "stego"],
        "recherche_web": ["recherche", "internet", "verifier", "fact-check", "browse", "online"],
        "multimodal": ["multimodal", "ocr", "alignement", "modalite", "cross-modal"],
        "construction_machines": ["machine", "robot", "moteur", "capteur", "arduino", "pid", "firmware"],
        "vente": ["vente", "objection", "pitch", "prospect", "sales", "deal"],
        "sante_medical": ["sante", "medical", "symptome", "traitement", "consultation", "wellness"],
        "analyse_donnees": ["donnees", "graphique", "statistique", "csv", "pandas", "chart"],
        "conseiller_commercial": ["conseil", "recommandation", "suivi", "advisor", "crm", "consulting"],
    }


def assembler_corpus():
    corpus, stats = charger_corpus()
    mc = mots_cles_domaines()
    signatures = signatures_domaines(corpus, mc)

    echantillons = []  # [{texte, domaine, source, language, instruction}]
    for domaine in DOMAINES:
        label_source = {d: corpus[d] for d in [domaine]}
        prise = 0
        for mot in mc[domaine]:
            echantillons.append({
                "texte": mot, "domaine": domaine, "source": "ancre-lexicale",
                "language": "fr", "instruction": mot,
            })
            prise += 1
        for echantillon in corpus[domaine]:
            if prise >= MAX_PAR_DOMAINE:
                break
            texte = texte_entrainement(echantillon["instruction"], signatures[domaine])
            if len(texte) < 3:
                continue
            echantillons.append({
                "texte": texte, "domaine": domaine,
                "source": echantillon["source"],
                "language": echantillon["language"],
                "instruction": echantillon["instruction"],
            })
            prise += 1
    return echantillons, stats, signatures, corpus, mc


def decouper(echantillons):
    """Split partagé : shuffle seedé (random.Random 2024, Fisher-Yates) puis
    queue 15 % = test — même sémantique que le driver TS."""
    melange = list(echantillons)
    random.Random(SEED_SPLIT).shuffle(melange)
    nb_test = max(1, int(len(melange) * TEST_RATIO))
    for i, echantillon in enumerate(melange):
        echantillon["split"] = "test" if i >= len(melange) - nb_test else "train"
    return melange, nb_test


def compiler_recipes(manifest_stats):
    import yaml
    rec = Path(__file__).resolve().parent / "recipes"

    axolotl = yaml.safe_load((rec / "axolotl-recipe.yml").read_text(encoding="utf-8"))
    autotrain = yaml.safe_load((rec / "autotrain-config.yml").read_text(encoding="utf-8"))
    nemo = yaml.safe_load((rec / "nemo-audio-recipe.yml").read_text(encoding="utf-8"))
    ds = json.loads((rec / "ds_config.json").read_text(encoding="utf-8"))

    for nom, cfg in [("axolotl", axolotl), ("autotrain", autotrain), ("nemo", nemo)]:
        manquant = [c for c in CHAMPS_REQUIS[nom] if c not in cfg]
        if manquant:
            raise SystemExit(f"Recette {nom} incomplète : champs manquants {manquant}")
    for champ in ["train_batch_size", "optimizer", "scheduler", "zero_optimization"]:
        if champ not in ds:
            raise SystemExit(f"ds_config.json incomplet : champ manquant {champ}")

    params = {
        "axolotl": {
            "epochs": int(axolotl["num_epochs"]),
            "learning_rate": float(axolotl["learning_rate"]),
            "lr_scheduler": axolotl["lr_scheduler"],
            "warmup_ratio": float(axolotl.get("warmup_ratio") or 0.0),
            "micro_batch_size": int(axolotl["micro_batch_size"]),
            "gradient_accumulation_steps": int(axolotl["gradient_accumulation_steps"]),
            "effective_batch": int(axolotl["micro_batch_size"] * axolotl["gradient_accumulation_steps"]),
            "seed": int(axolotl["seed"]),
            "max_grad_norm": axolotl.get("max_grad_norm"),
            "train_on_inputs": bool(axolotl.get("train_on_inputs", False)),
            "base_model": axolotl["base_model"],
        },
        "autotrain": {
            "epochs": int(autotrain["params"]["epochs"]),
            "batch_size": int(autotrain["params"]["batch_size"]),
            "gradient_accumulation": int(autotrain["params"]["gradient_accumulation"]),
            "effective_batch": int(autotrain["params"]["batch_size"] * autotrain["params"]["gradient_accumulation"]),
            "lr": autotrain["params"]["lr"],
            "scheduler": autotrain["params"]["scheduler"],
            "warmup_ratio": float(autotrain["params"]["warmup_ratio"]),
            "seed": int(autotrain["params"]["seed"]),
            "max_grad_norm": autotrain["params"].get("max_grad_norm"),
            "chat_template": autotrain["data"].get("chat_template"),
            "base_model": autotrain["base_model"],
        },
        "nemo": {
            "max_epochs": int(nemo["trainer"]["max_epochs"]),
            "gradient_clip_val": float(nemo["trainer"]["gradient_clip_val"]),
            "accelerator": nemo["trainer"]["accelerator"],
            "optim_name": nemo["model"]["optim"]["name"],
            "lr": float(nemo["model"]["optim"]["lr"]),
            "betas": nemo["model"]["optim"]["betas"],
            "warmup_steps": int(nemo["model"]["optim"]["sched"]["warmup_steps"]),
            "min_lr": float(nemo["model"]["optim"]["sched"]["min_lr"]),
            "bucketing_strategy": nemo["model"]["train_ds"]["bucketing_strategy"],
            "batch_size": int(nemo["model"]["train_ds"]["batch_size"]),
            "min_duration": float(nemo["model"]["train_ds"]["min_duration"]),
            "max_duration": float(nemo["model"]["train_ds"]["max_duration"]),
            "manifest": str(nemo["model"]["train_ds"]["manifest_filepath"]),
            "manifest_stats": manifest_stats,
            "sample_rate": int(nemo["model"]["sample_rate"]),
            "n_fft": int(nemo["model"]["preprocessor"]["n_fft"]),
            "features": int(nemo["model"]["preprocessor"]["features"]),
        },
        "deepspeed": {
            "train_batch_size": int(ds["train_batch_size"]),
            "gradient_accumulation_steps": int(ds["gradient_accumulation_steps"]),
            "lr": float(ds["optimizer"]["params"]["lr"]),
            "weight_decay": float(ds["optimizer"]["params"]["weight_decay"]),
            "betas": ds["optimizer"]["params"]["betas"],
            "torch_adam": bool(ds["optimizer"]["params"]["torch_adam"]),
            "warmup_num_steps": int(ds["scheduler"]["params"]["warmup_num_steps"]),
            "warmup_max_lr": float(ds["scheduler"]["params"]["warmup_max_lr"]),
            "gradient_clipping": float(ds["gradient_clipping"]),
            "zero_stage": int(ds["zero_optimization"]["stage"]),
        },
    }
    return params


def ecrire_artefacts(echantillons, corpus, params):
    SORTIE.mkdir(parents=True, exist_ok=True)
    (SORTIE / "autotrain").mkdir(exist_ok=True)

    train = [e for e in echantillons if e["split"] == "train"]
    test = [e for e in echantillons if e["split"] == "test"]

    # corpus unifié (source de vérité du split)
    with (SORTIE / "corpus-unifie.jsonl").open("w", encoding="utf-8") as f:
        for e in echantillons:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")

    # corpus par domaine (instructions complètes, pour le driver TS / eval)
    with (SORTIE / "corpus-instructions.jsonl").open("w", encoding="utf-8") as f:
        for domaine, lignes in corpus.items():
            for e in lignes:
                f.write(json.dumps({"domaine": domaine, **e}, ensure_ascii=False) + "\n")

    # format Alpaca officiel Axolotl (train only — val_set_size géré par le split)
    with (SORTIE / "axolotl-corpus.jsonl").open("w", encoding="utf-8") as f:
        for e in train:
            f.write(json.dumps({
                "instruction": e["instruction"],
                "input": "",
                "output": f"[{e['domaine']}]",
            }, ensure_ascii=False) + "\n")

    # format officiel AutoTrain : colonne messages (chatml), {train,valid}.jsonl
    def ligne_autotrain(e, split_nom):
        messages = [
            {"role": "system", "content": "Tu es gen3. Classe la demande dans son domaine."},
            {"role": "user", "content": e["instruction"]},
            {"role": "assistant", "content": f"[{e['domaine']}]"},
        ]
        return json.dumps({"messages": messages, "split": split_nom}, ensure_ascii=False)
    with (SORTIE / "autotrain/train.jsonl").open("w", encoding="utf-8") as f:
        for e in train:
            f.write(ligne_autotrain(e, "train") + "\n")
    with (SORTIE / "autotrain/valid.jsonl").open("w", encoding="utf-8") as f:
        for e in test:
            f.write(ligne_autotrain(e, "valid") + "\n")

    return train, test


def manifest_nemo(params_autotrain_inutile=None):
    """Manifest au schéma officiel NeMo Speech. Durées ÉNONCÉES uniquement."""
    SORTIE.mkdir(parents=True, exist_ok=True)
    manifest = []
    tombees = 0  # lignes sans durée énoncée (NeMo exige duration : manifest.py:143)
    pour_audio = [
        DIR_DATASETS / "audio_understanding" / "sample.jsonl",
        DIR_DATASETS / "voice_speech" / "sample.jsonl",
    ]
    modele = re.compile(r"(\d+(?:[.,]\d+)?)\s*s\b")
    for chemin in pour_audio:
        if not chemin.exists():
            continue
        for ligne in lire_jsonl(chemin):
            texte = " ".join(filter(None, [
                ligne.get("instruction", ""), ligne.get("input", ""),
            ])).strip()
            if len(texte) < 10:
                continue
            lang = ligne.get("language", "fr")
            brut = f"{ligne.get('instruction', '')} {ligne.get('input', '')}"
            match = modele.search(brut)
            if not match:
                tombees += 1
                continue
            duree = float(match.group(1).replace(",", "."))
            if not (1.0 <= duree <= 180.0):  # filtres min/max_duration de la recette
                tombees += 1
                continue
            audio_ref = f"huggingface:Kings237/gen3ia-media-engine@v4/{chemin.parent.name}/{ligne.get('id', 'sans-id')}.wav"
            manifest.append({
                "audio_filepath": audio_ref,   # référence réelle (WAV non matérialisé dans le sandbox)
                "text": texte,
                "duration": duree,
                "lang": lang,
                "audio_disponible": False,
            })
    chemin_manifest = SORTIE / "nemo-manifest.jsonl"
    with chemin_manifest.open("w", encoding="utf-8") as f:
        for m in manifest:
            f.write(json.dumps(m, ensure_ascii=False) + "\n")
    return {"lignes": len(manifest), "tombees_sans_duree_ou_hors_borne": tombees,
            "chemin": str(chemin_manifest.relative_to(RACINE))}


def main():
    print("== Chargement du corpus (echantillons + datasets v4 plafonnés) ==")
    echantillons, stats, signatures, corpus, mc = assembler_corpus()
    total = sum(stats.values())
    print(f"  corpus brut : {total} échantillons — {stats}")
    print("  signatures (aperçu) :")
    for d, sig in list(signatures.items())[:4]:
        print(f"    {d}: {sig[:8]}…")

    melange, nb_test = decouper(echantillons)
    train = [e for e in melange if e["split"] == "train"]
    print(f"  corpus entraînable : {len(train)} train / {nb_test} test (seed {SEED_SPLIT}, ratio {TEST_RATIO})")

    print("== Manifest NeMo Speech (durées énoncées uniquement) ==")
    manifest_stats = manifest_nemo()
    print(f"  {manifest_stats}")

    print("== Compilation des recettes (validation des schémas) ==")
    params = compiler_recipes(manifest_stats)
    train_f, test_f = ecrire_artefacts(melange, corpus, params)
    (Path(__file__).resolve().parent / "recipe-params.json").write_text(
        json.dumps(params, ensure_ascii=False, indent=2), encoding="utf-8")

    # signatures exportées pour le jumeau DeepSpeed (même texte d'ancrage)
    (SORTIE / "signatures.json").write_text(
        json.dumps({d: sorted(s) for d, s in signatures.items()}, ensure_ascii=False, indent=1),
        encoding="utf-8")
    (SORTIE / "mots-cles.json").write_text(json.dumps(mc, ensure_ascii=False, indent=1), encoding="utf-8")

    print("== Artefacts écrits ==")
    for p in sorted(SORTIE.rglob("*")):
        if p.is_file():
            print(f"  {p.relative_to(RACINE)} ({p.stat().st_size} o)")
    print(f"  recipe-params.json — axolotl {params['axolotl']['epochs']} époques cosine, "
          f"autotrain {params['autotrain']['epochs']} époques linear (batch effectif "
          f"{params['autotrain']['effective_batch']}), nemo {params['nemo']['max_epochs']} époques Noam "
          f"(clip {params['nemo']['gradient_clip_val']}), deepspeed ZeRO-{params['deepspeed']['zero_stage']} "
          f"(batch {params['deepspeed']['train_batch_size']})")
    print(f"OK — {len(train_f)} lignes train, {len(test_f)} lignes test.")


if __name__ == "__main__":
    sys.exit(main())
