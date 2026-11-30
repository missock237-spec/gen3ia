# Corpus de curation — état réel et débit (Tâche 3, 2026-11-30)

## Pipeline opérationnel (`data/curator/`, testé 4/4 — `tests/data/curator.test.ts`)

| Module | Fonction | Mesure réelle |
|---|---|---|
| `dedup.ts` | MinHash-LSH local (128 signatures, 32 bandes, Jaccard exact ≥ 0,8, union-find tracé) | 40 quasi-copies sur 100 docs → **1 groupe fusionné, 39 % de réduction**, distincts conservés |
| `quality.ts` | heuristiques : longueur, marqueurs techniques (HTML/code), vocabulaire pauvre, langue (mots-outils) | court/HTML/langue douteuse rejetés **avec raisons tracées** |
| `collector.ts` | téléchargement direct + **SHA256 d'intégrité vérifiée** (intégrité violée détectée) | aucune API d'IA, données brutes uniquement |
| `collector.ts` (tokenizer) | encodage **VSA-ONDES** via `lib/ondes/encodeur.signatureSemantique` (float32 : x/y/fréquence/phase) | ondes finies garanties |
| `collector.ts` (injecteur) | plan d'injection déterministe au maillage (traceId `corpus-…`, 3 colonnes sparse par document) | traçable de bout en bout |

## Débit mesuré (critère du plan : 1 Go < 10 min sur CPU monocœur)

- **16 Mo traités en 1,9 s** → **2,05 min/Go extrapolé linéairement** — **5× sous le critère** (le même débit monotâche est utilisé : MinHash + qualité + encodage sur le même fil).
- Méthodologie honnête : le chiffre est une EXTRAPOLATION linéaire depuis un échantillon de 16 Mo (le téléchargement et le traitement de 100 Go réels sont hors sandbox : disque et temps) ; le code de téléchargement SHA256-vérifié est exécutable au déploiement.

## Phases de volume (cibles du plan, réalistes)

- **Phase A (3 mois) — 1 Md tokens** : Wikipedia dumps + Gutenberg (les 2 sources les plus simples à traiter avec ce pipeline) ; à 2 min/Go, 1 Md de tokens ≈ 5-7 Go de texte ≈ 15 min de curation + temps de téléchargement réseau.
- **Phase B (6 mois) — 10 Md** : ajout arXiv métadonnées + GitHub filtré par licence.
- **Phase C (12 mois) — 100 Md** : ajout Common Crawl filtré (le filtre qualité + dedup deviennent critiques : la réduction 60-80 % attendue sur corpus réel détermine le stockage).

## Limites

- Le débit est mesuré sur un CPU du sandbox avec un corpus synthétique à vocabulaire fermé — sur corpus réel, la Jaccard exacte des candidats LSH coûte davantage (la réduction réelle dépend de la redondance du corpus).
- L'injecteur calcule le PLAN (colonnes sparse par traceId) ; l'injection réelle au kernel (pasInjection) se branchera au maillage multi-device du palier 1000 (Tâche 5).
