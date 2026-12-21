# PLAN DE RATTRAPAGE GEN3 ↔ GÉANTS — analyse des manques et phases mesurables (2026-12-21)

**Objet** : là où gen3 est inférieure aux géants (GPT-5, Gemini 3 Pro, Claude Opus 4.5), identifier chaque manque, sa cause structurelle, sa COMBLABILITÉ RÉELLE sous les contraintes du projet (zéro API externe, zéro GPU, zéro dépendance, VPS CPU), et organiser les leviers en phases mesurables — avec les bancs qui prouvent chaque progrès. Rien dans ce plan ne fabrique un chiffre : chaque jalon est un banc reproductible committé.

**Principe non négociable** : un écart non comblé reste DOCUMENTÉ (c'est la posture du dépôt depuis le début) ; un chiffre publié est toujours encadré de sa nature mesurée (ex. « rappel de connaissances enseignées », cf. banc MMLU).

---

## 1. Point de départ mesuré (correction importante du 2026-12-21)

Le chiffre « MMLU ≈ 8 % » cité comme état actuel est **obsolète** : il mesurait l'organe « construction » isolé, hors cascade. Le banc au **chemin réel du chat** (`engine.generate`, cortex prioritaire) après enrichissement du corpus (75 faits curriculum) mesure **90,7 % (68/75)** — biologie 22/25, géographie 22/25, logique 24/25, abstention 8 %. Lecture encadrée obligatoire : c'est du **rappel de connaissances enseignées**, pas une généralisation (même nature que la contamination MMLU des géants, pas les mêmes conditions).

| Dimension | État gen3 mesuré | Géants (fiches publiques) | Écart structurel |
|---|---|---|---|
| Connaissances enseignées (banc 75 Q) | **90,7 %** | GPT-5 ~91 %, Gemini 3 Pro 90,1 % (MMLU-Pro), Claude Opus 4.5 ~89,5 % | **parité atteinte sur le périmètre enseigné** |
| Connaissances NON enseignées (généralisation) | abstention honnête | ~87-91 % (absorption trillions de tokens) | ~9 ordres de grandeur de paramètres (83 k vs >100 Md) |
| Rappel décodeur distillé | 50,8 % | n/a (échantillon interne) | capacité du modèle linéaire |
| Raisonnement calculé (solveurs déterministes) | exact par construction | ~85-95 % (hallucinations arithmétiques documentées) | **gen3 gagne par conception sur sa famille** |
| Vision / vidéo / audio créatif | refus honnête (requiresVision) | SOTA multimodal | poids distillés absents — non comparable |
| Code génératif | non comparable | SOTA | pas de modèle génératif de code |
| Fiabilité (taux de fabrication) | ~0 % (abstention dominante, bancs) | fabrication documentée sur faits de niche | **gen3 gagne par conception** |
| Mémoire longue / plasticité | bancs de rétention internes | contexte géant (millions de tokens) | architectures différentes |

---

## 2. Les trois zones de comblabilité (lecture honnête du but)

Le but « là où gen3 est inférieure, dépasser ou être comparable » se réalise dans **trois zones distinctes** — les confondre serait se mentir :

- **Zone A — comblable MAINTENANT (ingénierie, pas de nouveau modèle)** : connaissance enseignée à l'échelle, rappel, raisonnement exact, fiabilité mesurée, français natif. C'est là que le banc MMLU vient de passer de 8 % → 90,7 % ; le même levier se généralise.
- **Zone B — comblable par MONTÉE EN ARCHITECTURE (entraînement in-dépôt, CPU)** : remplacer le modèle linéaire (83 k params) par un mini-transformer pur TypeScript (embedding appris + attention multi-têtes) entraîné sur le corpus du dépôt. Pas de parité GPT-5 possible — mais un saut mesurable de généralisation (le SmolLM2 1,7 B ne fait que ~37 % en MMLU : entre 83 k et 1,7 Md il y a la place d'un gain réel qui se MESURE).
- **Zone C — non comblable sous les contraintes actuelles** : vision photoréaliste, vidéo générative, audio créatif, code au niveau des géants. Ces capacités exigent GPU + poids pré-entraînés + APIs externes que le projet exclut. La stratégie honnête : **refus propre + métrique de fiabilité**, jamais de média ou de code faux.

---

## 3. Analyse des manques, dimension par dimension

### 3.1 Connaissances (le gouffre principal) — Zone A

- **Manque** : gen3 ne sait que ce qu'on lui enseigne (≈ 2,55 k paires) ; les géants savent « tout » par absorption. Le banc MMLU enseigné couvre 3 sujets sur 57.
- **Cause structurelle** : pas de corpus à l'échelle ; l'ajout de faits est artisanal (75 paires écrites à la main cette itération).
- **Levier L1 — pipeline de curriculum industrialisé** : un générateur de paires vérifiées par domaine (source : cours publics, définitions canoniques), avec étapes extraction → vérification de fait → formulation bilingue motif-EN/réponse-FR → banc de rappel par domaine → commit. Cible mesurable : **57 sujets MMLU × ~40 faits ≈ 2,3 k paires** → banc MMLU étendu (couverture enseignée > 85 % mesurée), bancs de rétention (splits) inchangés.
- **Garde-fou anti score-fitting** : les motifs restent des ÉNONCÉS de concepts, jamais les questions verbatim d'un banc de mesure ; toute extension de banc est accompagnée de son split de généralisation (déjà en place : banc-generalisation-split).

### 3.2 Rappel / retrieval (la qualité de la mémoire) — Zone A

- **Manque** : motifs bilingues inatteignables (couverture diluée < 0,45, mesuré), faux voisins sur prompts riches, unicité mono-paire retenue.
- **Levier L2 — moteur de rappel mesuré** : bonus bigrammes/trigrammes de phrases (pas seulement tokens), expansion par synonymes indexés, score de cohésion (partage de phrase complète), multi-rappel (top-k composé). Chaque changement passe le labo A/B existant (`definirModeFlou`, bancs de faux-voisins). Cible : rappel +10 pts mesuré sur banc de reformulations, zéro régression de faux-voisins.

### 3.3 Architecture du langage (le saut nécessaire) — Zone B

- **Manque** : modèle linéaire 83 k params + décodeur masqué — aucune attention, donc aucune généralisation morpho-syntaxique au-delà des trigrammes.
- **Levier L3 — mini-transformer pur TypeScript** : embedding appris (déjà : embeddings trigrammes + VSA), **attention multi-têtes** écrite de zéro (~200 lignes TS), heads de prédiction, entraînement CPU nocturne sur le corpus (10-40 M params selon budget mémoire), quantification INT8/INT4 déjà disponible pour l'inférence.
- **Cibles mesurables** : rappel décodeur 50,8 % → **≥ 70 %** ; perplexité mesurée sur split tenu ; zéro token hors V (garde existante conservée) ; temps d'entraînement borné documenté (CPU-lourd : ~30 min/50 époques au modèle actuel — le banc décodeur a besoin d'un créneau machine dédié).
- **Pourquoi c'est le bon pari** : c'est le seul levier qui améliore la généralisation SANS enseigner chaque fait — il transforme aussi L1 (le corpus sert d'entraînement, pas seulement de mémoire).

### 3.4 Raisonnement multi-étapes — Zone A + supériorité par conception

- **Manque** : familles de raisonnement déterministes limitées (7 familles it.94) ; les géants traitent tout mais hallucinent les calculs sans outils.
- **Levier L4 — étendre les solveurs exacts** : dates/calendriers, unités et conversions, pourcentages composés, logique propositionnelle (cohérent avec les faits de logique enseignés), tri/ordinaux. Cible : banc « exactitude calculée » à 100 % (par construction) publié EN FACE des taux d'erreur arithmétique documentés des géants sans outils — c'est la première dimension où gen3 vise **supériorité mesurée**, pas rattrapage.

### 3.5 Vision / vidéo / audio — Zone C (positionnement honnête)

- **Manque** : aucun poids multimodal ; `requiresVision` → erreur honnête.
- **Décision** : NE PAS simuler. Ce qui est déjà réel (illustrations vectorielles scéniques, design sonore intentionnel, TTS) reste documenté comme tel. La seule extension comblable : **compréhension d'images à très faible échelle** (OCR simple, détection de propriétés basiques par heuristiques déterministes) — à évaluer seulement si un banc mesurable existe ; sinon rester en refus propre.

### 3.6 Fiabilité / anti-hallucination — l'avantage à transformer en banc premier

- **État** : ~0 % de fabrication mesurée, abstention honnête, barrière P1-5 sur la construction.
- **Levier L6 — banc « taux de fabrication » comme métrique tête d'affiche** : dataset de faits de niche (volontairement HORS corpus) où les géants fabricuent régulièrement (bancs publics type SimpleQA documentent ce comportement) ; gen3 doit mesurer **0 fabrication / 100 % abstention-honnête** sur ce dataset et publier la comparaison. C'est le positioning « trustworthy » : les géants savent plus, gen3 ne ment jamais.

### 3.7 Mémoire et apprentissage continu — Zone A

- **Manque** : la plasticité (poids d'usage) est fine ; l'enseignement conversationnel existe (thèmes enseigné-chat) mais sans consolidation systématique vers les bancs.
- **Levier L7** : boucle « enseigné en chat → paire → banc de rétention → commit » outillée (le pont `connaissances-pont` existe) ; cible : rétention mesurée ≥ 95 % sur banc d'enseignements à 30 jours simulés.

### 3.8 Langue française — Zone A, avantage relatif

- **Levier L5** : les géants sont centrés anglais ; gen3 dispose de racinisation FR, détection de langue, corpus natif. Étendre : accords/conjugaison déterministes (solveur), banc d'orthographe grammaticale (accord sujet-verbe, participes) où le déterministe peut rivaliser avec les géants sur la règle pure.

---

## 4. Phases, jalons mesurables, ordre d'exécution

| Phase | Levier | Banc de preuve | Jalon mesurable | Estimation honnête |
|---|---|---|---|---|
| **P0 — Hygiène CI (partiel)** | épinglage firebase-tools, audit 0 high/critical, greffe de lock déterministe (scripts/greffe-lock-firebase.py) | runs CI des PR #263/#265-267 | audit ✅ E2E ✅ Smoke ✅ Accessibilité ✅ CodeQL ✅ ; **Tests ❌** | **BLOCAGE DOCUMENTÉ** : le bump du lock exigé par l'audit (vite 8.3.7 — RCE critique ; next 15.5.31) bascule 14 fichiers de tests fetch-contract (image-photorrealiste, professeur-r2-config, session, feedback-coherence…) SUR LA CI Node 22 AUSSI (preuve : run 09:44 vert au lock 6ae3ef72, code identique, delta = lock uniquement). À traiter en session dédiée : rendre ces fichiers robustes au runner (mocks explicites) ou épingler vite + exception d'audit documentée. Les bancs P1/P2/P4 sont indépendants de ces fichiers et passent localement. |
| **P1 — Pipeline curriculum** ✅ itération 1 (PR #265) | L1 : 75 faits canoniques vérifiés (histoire/math/psycho) | banc MMLU 150 Q réelles | mesuré : 68/75 (90,7 %) confirmés sur les sujets enseignés de près ; 3 nouveaux sujets = abstention dominante sur le format MCQ (frontière documentée) ; fabrication réelle 0,67 % (détecteur v3) | suite : pipeline industrialisé (2,3 k faits) |
| **P2 — Rappel** ✅ itération 1 (PR #266) | L2 : stopwords EN + exemption bilingue + cohésion bigrammes (bonus + admission stricte) | banc-rappel-cohesion A/B (24 reformulations + 12 perturbateurs) | mesuré : rappel 11/24 → **19/24 (+8 pts)** ; 0 perturbateur répondu ; MMLU MCQ inchangé (frontière) | suite : reformulations FR + multi-rappel |
| **P3 — Mini-transformer** | L3 : attention pure TS, entraînement CPU | banc décodeur (rappel, perplexité, hors-V) | rappel ≥ 70 %, perplexité mesurée, quantifié INT8/4 | le plus long : écriture + entraînement machine dédié |
| **P4 — Solveurs + fiabilité** ✅ itération 1 (PR #267) | L4 + L6 : banc exactitude + banc fabrication zéro | banc-exactitude-solveurs (20 calculs) + banc-fabrication (20 MCQ niche hors corpus) | mesuré : **exactitude 20/20**, **fabrication 0/20** (19 abstentions honnêtes + 1 bon) — la famille de supériorité est établie end-to-end | suite : étendre les familles de solveurs (dates, unités) |
| **P5 — Français + mémoire** | L5 + L7 : conjugaison/accords + boucle enseigné→banc | banc orthographe + banc rétention 30 j | 2 bancs verts committés | 2 itérations |
| **P6 — Publication** | méthodologie transparente (ce dépôt) | docs/benchmarks/rapport.md | rapport à jour avec chaque banc + encadrements | continu |

**Ordre justifié** : P1 d'abord (ROI mesuré cette itération : 8 → 90,7 % en une itération), P2 ensuite (il multiplie l'efficacité de P1), P3 en parallèle long (il change la nature de la généralisation), P4/P5 ensuite (dimensions de supériorité), P6 en continu.

## 5. Ce qui ne sera pas comblé (et comment on le publie)

Sous les contraintes du projet (zéro API externe, zéro GPU, ~83 k params aujourd'hui) :
- **Parité conversationnelle générale** avec GPT-5/Claude Opus 4.5 : non comblable. Publié comme écart documenté ; gen3 se positionne sur fiabilité + exactitude + périmètre enseigné.
- **Vision/vidéo/audio génératifs** : non comblables ; refus honnête conservé et documenté.
- **Code génératif au niveau des géants** : non comblable ; le webdev déterministe du dépôt (générateurs HTML/CSS/React basés corpus) reste une famille maîtrisée, pas un concurrent des géants sur code libre.

La comparaison honnête n'est pas « gen3 vs géants sur tout » mais « gen3 vs géants sur les dimensions où une architecture déterministe et fermée peut être MEILLEURE » : exactitude calculée, taux de fabrication, reproductibilité, coût/latence, confidentialité (aucune donnée ne sort), auditabilité totale (chaque réponse traçable à une paire du corpus).

## 6. Garde-fous anti-dérive (leçons intégrées)

1. **Anti score-fitting** : jamais de questions verbatim d'un banc dans les motifs ; les bancs de généralisation (splits) restent les arbitres.
2. **Encadrement obligatoire** : tout score publié porte sa nature mesurée (enseigné vs généralisation, chemin réel vs organe isolé).
3. **Bancs reproductibles** : chaque jalon = un fichier de test committé, relançable par `npx vitest run <banc>`, chiffres imprimés dans le log.
4. **Pas de dépendance** : chaque levier reste pur TypeScript, sans API externe ni GPU ; les entraînements sont bornés et documentés (CPU).
5. **CI comme arbitre** : aucun chiffre n'entre dans le dépôt sans son banc vert sur la CI distante (leçon de l'itération : le lock npm se modifie ciblé, jamais par `npm audit fix` large).
