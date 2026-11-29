# Protocole de validation scientifique — Gen3ia

**Version :** 29 novembre 2026 · **Principe :** toute revendication de capacité est une HYPOTHÈSE testée par un banc reproductible (graine fixée, N répétitions, moyenne ± écart-type, IC95 via `scripts/lib/statistiques.ts`).

## Hypothèses et verdicts

| ID | Hypothèse | Banc | N | Verdict |
|---|---|---|---|---|
| H-R1 | Les multi-sauts (cible non écrite à sujet X) sont atteignables par déduction, ≥ 90 % | `scripts/benchmark-raisonnement-gen3.ts` | 5 | **VALIDÉE** — 100 % ± 0 [100–100] |
| H-G1 | ≥ 90 % de critères objectifs de qualité de texte (forme, non-répétition, pertinence, longueur) + diversité ≥ 80 % + déterminisme | `scripts/benchmark-qualite-texte-gen3.ts` | 3 | **VALIDÉE** — diversité 100 % |
| H-É1 | Gen3 répond à réussite comparable avec moins d'opérations que les références denses ; la sortie anticipée économise des évaluations à qualité égale | `scripts/benchmark-energie-gen3.ts` | — | **VALIDÉE** — 86 % (75 mult-adds) vs kNN 100 % (224) et MLP 24 % (2832) ; 21,4 % d'évaluations évitées à réussite identique |
| H-A1 | Courbe d'apprentissage croissante, interférence mesurée, consolidation récupératrice | `scripts/benchmark-apprentissage-gen3.ts` | 3 | **VALIDÉE** — 0→50→100 % ± 0, renforcement +0.15 |
| H-M1 | Un même prompt lie image, audio et discours par la même analyse de scène | `tests/preuve-multimodal-croisee.test.ts` | — | **VALIDÉE** (liaison lexicale, signatures, déterminisme d'octets) |
| H-MÉM1 | Fenêtre FIFO bornée, reprise anaphorique par contexte, résurgence par ondes | `tests/preuve-memoire-gen3.test.ts` | — | **VALIDÉE** (anaphore résolue : référent hérité) |
| H-N1 | Parcimonie événementielle + convergence RPIA + métabolisme réel mesurés | `tests/audit-architecture-neuronale.test.ts` | 8 tours | **VALIDÉE** — convergence 87,5 % (7/8) |
| H-GÉN1 | Généralisation de forme, refus honnête hors mémoire, multi-sauts | `scripts/benchmark-generalisation-gen3.ts` | — | **VALIDÉE** — A 100 %/66,7 %, B 5/5 refus, C atteint |
| H-P0-2 | Le pont multimodal produit des artefacts réels signés + cache déterministe | `tests/verifie-pont-multimodal.test.ts` | — | **VALIDÉE** — 5/5 niveaux |

## Règles d'honnêteté du protocole

1. **Vérité terrain littérale** : extraite des corpus par le même extracteur que Gen3 (le fait testé EST dans la phrase) — jamais écrit à la main.
2. **Vérificateur normalisé** : comparaisons insensibles aux accents/diacritiques (deux faux échecs historiques corrigés — le vérificateur, pas le système).
3. **Références implémentées, pas citées** : exact-match, TF-IDF kNN, MLP dense entraîné (PRNG SEMÉ — mulberry32) — tout est exécuté ici, aucun chiffre de littérature.
4. **Comptes, pas estimations** : économies d'énergie comptées par la façade (`energieEvitees`) ; latences mesurées (`performance.now`, état chaud) ; mult-adds documentés par formules dans le code.
5. **Limites déclarées** : (a) le seuil de sortie anticipée n'est pas une borne stricte — compromis mesuré ; (b) latence wall-clock Gen3 supérieure au kNN sur micro-corpus (pipeline de justification plus riche) ; (c) l'exactitude du protocole de généralisation A est 66,7 % (choix du fait rapporté) ; (d) pas de conversion en joules matériels (hors périmètre CPU).

## Reproduction

```bash
npx tsx scripts/benchmark-raisonnement-gen3.ts      # H-R1
npx tsx scripts/benchmark-qualite-texte-gen3.ts     # H-G1
npx tsx scripts/benchmark-energie-gen3.ts           # H-É1
npx tsx scripts/benchmark-apprentissage-gen3.ts     # H-A1
npx tsx scripts/benchmark-generalisation-gen3.ts    # H-GÉN1
npx vitest run tests/preuve-multimodal-croisee.test.ts \
                 tests/preuve-memoire-gen3.test.ts \
                 tests/audit-architecture-neuronale.test.ts \
                 tests/verifie-pont-multimodal.test.ts   # H-M1, H-MÉM1, H-N1, H-P0-2
npx tsx scripts/sante-gen3.ts                        # autodiagnostic (code de sortie CI)
```

Chaque banc écrit son JSON horodaté dans `var/<banc>/` et copie le résultat dans `download/`.
