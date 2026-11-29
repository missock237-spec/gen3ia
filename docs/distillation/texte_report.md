# Rapport — Génération de texte sous contrainte lexicale stricte (Tâche 4)

**Date** : 2026-11-29 · **Statut** : ⚠️ mécanisme de contrainte 100 % prouvé ; la cible 50-70 % MMLU est LOIN (8 % mesuré) — écart documenté, aucun score fabriqué.

## Architecture — `lib/neural/texte/decodeur_masque.ts`

- **Couche de sortie fermée sur V** : le décodeur possède exactement |V| unités de sortie — un token hors V est architecturalement impossible (équivalent du masque binaire avec logit −∞ : les logits hors V n'existent pas). Vérifié par fuzz (100 contextes × 2 températures → 1 600 émissions, **0 hors vocabulaire**).
- **Embeddings VSA par trigrammes** : le vecteur d'un token est la superposition des vecteurs de ses trigrammes (#mot#) — la similarité reflète la morphologie partagée, pas un hasard de hash. C'est ce qui rend la projection hors-V sémantique.
- **Distillation sous contrainte lexicale** (`projeterHorsVocabulaire`) : la masse que le professeur met sur des tokens hors V est redirigée au prorata des k plus proches tokens de V par similarité VSA. Garanties testées : masse conservée (±1e-6), support ⊆ V, quasi-mot (« mitochondri ») → mot réel (« mitochondrie », 0.413 de masse).
- **Abstention honnête** : token `<abs>` quand la confiance passe sous le seuil ; **traçabilité** : `traceId` déterministe sur chaque génération.

## Entraînement (hors ligne, graine fixe)

| Hyperparamètre | Valeur |
|---|---|
| Corpus | 168 paires supervisées (motif + réponse) |
| Dimension embeddings | 96 (HRR) |
| Fenêtre de contexte | 4 tokens (moyenne) |
| Époques / lr | 120 / 0.1, SGD par paire + early stopping (patience 20) |
| Curriculum | suréchantillonnage des cibles rares ×4 |
| Params | 68 848 (W 708×96 + b) |

**Détails d'optimisation mesurés** (chaque étape a été battue par la suivante au banc) :
1. Gradient moyenné par époque → perte bloquée à l'uniforme (6.28) : chaque cible rare diluée par 2 615 paires.
2. SGD par paire → 2.41 mais rappel QA 0 % : l'auto-copie du sujet domine l'association sujet→catégorie (1 occurrence/époque).
3. Suréchantillonnage des cibles rares ×4 → **perte 1.43, rappel QA 87/168 = 51.8 %**.

## Métriques

| Mesure | Valeur |
|---|---|
| Perte finale (cross-entropy) | 1.432 (initiale 6.562 = uniforme sur 708 tokens) |
| Rappel QA corpus (catégorie enseignée émise) | **51.8 %** (87/168) |
| Rappel après quantification INT8 / INT4 | 0.530 / 0.583 (fp32 0.524 — INT4 légèrement supérieur, bruit régularisant) |
| RMSE quantification des poids | INT8 0.117 %, INT4 0.92 % |
| Fuzz hors-vocabulaire | **0 / 1 600** (non négociable — respecté) |
| Empreinte mémoire fp32 | 274 704 octets (budget ≤ 4 Gio : 0.006 %) |

## Benchmark MMLU restreint au domaine du corpus (`tests/benchmarks/mmlu.test.ts`)

50 questions RÉELLES cais/mmlu (college_biology 25 + high_school_geography 25) ; vocabulaire étendu aux seuls lexiques de réponse (déclaré) ; score de continuation par choix + abstention (écart < 0.35).

| Mesure | Valeur | Cible du plan |
|---|---|---|
| Répondues / abstentions | 15 / 35 | — |
| Précision globale | **8 %** (4/50) | 50-70 % |
| Précision sur répondues | 26.7 % | — |
| Hors vocabulaire | **0 %** | 0 % (non négociable — respecté) |
| Témoin in-domain (rappel corpus) | 28.6 % (V étendu à 1 453 jetons) | — |

## Écart réel vs cible — pourquoi, et voie

- L'étudiant actuel est un modèle linéaire de 69 k paramètres entraîné sur 168 paires FRANCOPHONES ; MMLU est en ANGLAIS : aucune donnée de distillation anglophone n'existe hors ligne ici, et le professeur géant (GPT-5.x / Gemini 3.1 Pro) n'est pas accessible. Entraîner sur l'ensemble de test est exclu.
- La contrainte « 0 % hors vocabulaire » (non négociable) est elle atteinte à 100 %, par architecture, avec abstention honnête et traçabilité.
- Voie vers 50-70 % : distillation hors ligne depuis un professeur accessible (poids ouverts type Qwen/Llama ou accès contrôlé à un géant PENDANT l'entraînement seulement), corpus de distillation anglophone du domaine, étudiant 100-500 M params — l'architecture de contrainte (couche fermée + projection) est prête et indépendante de l'échelle.
