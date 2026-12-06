"""PATCH banque de voix it.154 : l'entrée enfant_parole de la v3 pointait sur
une base de parole adulte mexicaine (MESD) — rejetée. La parole d'enfant
réelle n'a pas été récoltée (aucun dataset Kaggle propre) : entrée = HYPOTHÈSE
de littérature documentée. FLEURS (mapping genre vérifié par mesure) et ESC-50
sont conservés tels quels. Régénère le TS + le résumé.
"""
import json

BANQUE = "/home/z/my-project/gen3ia/data/banque-voix/banque-voix-it154.json"
RESUME = "/home/z/my-project/scripts/out/it154/voix-resume.json"
TS = "/home/z/my-project/gen3ia/lib/neural/tts/plages-voix-it154.ts"

with open(BANQUE) as f:
    doc = json.load(f)
cats = doc["categories"]

cats.pop("enfant_parole", None)
cats.pop("enfant_ambiance", None)
cats["enfant_parole"] = {
    "source": "hypothèse de littérature (F0 enfant ~250-350 Hz) — AUCUNE donnée réelle récoltée (v3 : base adulte mexicaine rejetée ; Animals-10 sans ours…)",
    "licence": "n/a",
    "type": "HYPOTHÈSE (non-mesurée)",
    "clips_analyses": 0,
    "f0_mediane_population": 290.0,
    "f0_p25_population": 250.0,
    "f0_p75_population": 350.0,
    "clips": [],
}

with open(BANQUE, "w") as f:
    json.dump(doc, f, ensure_ascii=False, indent=1)

resume = {c: {"mediane": b["f0_mediane_population"], "clips": b["clips_analyses"], "source": b["source"]} for c, b in cats.items()}
with open(RESUME, "w") as f:
    json.dump(resume, f, ensure_ascii=False, indent=1)

lignes = [
    "/**",
    " * PLAGES F0 RÉELLES PAR CATÉGORIE DE VOIX — it.154 (GÉNÉRÉ).",
    " * Mesurées par autocorrélation sur les datasets publics consignés",
    " * dans data/banque-voix/banque-voix-it154.json (FLEURS fr_fr genre",
    " * vérifié par mesure F0 ; ESC-50 via esc50.csv). L'entrée enfant est",
    " * une HYPOTHÈSE de littérature signalée — pas une mesure.",
    " */",
    "",
    "export interface PlageVoix {",
    "  f0Mediane: number;",
    "  f0P25: number;",
    "  f0P75: number;",
    "  echantillons: number;",
    "  source: string;",
    "  licence: string;",
    "  type: string;",
    "}",
    "",
    "export const PLAGES_VOIX_IT154: Record<string, PlageVoix> = {",
]
for cle, v in sorted(cats.items()):
    lignes.append(
        f'  "{cle}": {{ f0Mediane: {v["f0_mediane_population"]}, f0P25: {v["f0_p25_population"]}, '
        f'f0P75: {v["f0_p75_population"]}, echantillons: {v["clips_analyses"]}, '
        f'source: {json.dumps(v["source"])}, licence: {json.dumps(v["licence"])}, type: {json.dumps(v["type"])} }},'
    )
lignes.append("} as const;")
with open(TS, "w") as f:
    f.write("\n".join(lignes) + "\n")
print("patch ok:", json.dumps({k: v["mediane"] for k, v in resume.items()}, ensure_ascii=False))
