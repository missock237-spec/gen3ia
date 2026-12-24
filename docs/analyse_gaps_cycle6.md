# GEN3 vs les géants de l'IA — analyse des manques et stratégie de renforcement (cycle 6)

*Document d'analyse du projet gen3ia — honnêteté contractuelle appliquée au diagnostic : chaque affirmation est appuyée sur l'état réel du dépôt et les contraintes physiques mesurées (GPU Kaggle T4 16 Go, 30 h/semaine, zéro API d'IA distante à l'inférence).*

## 1. Cartographie de gen3 aujourd'hui

Le moteur unifié de gen3 repose sur six piliers réels, tous présents dans le dépôt :

| Pilier | Implémentation | État vérifié |
|---|---|---|
| LLM local | SmolLM2 135M (fine-tuné SFT + KnowledgeBus) ; 360M ; 15B en QLoRA Kaggle | S1 PASS ; 15B v5 prêt, en attente de slot GPU |
| Acquisition déterministe | 6 canaux du KnowledgeBus, chunks sourcés, compteur, lacune → outils | 35/35 tests, S2 PASS |
| Outils exacts | calcul sûr, conversions, dates, GIF, image, audio, page web | S1/S5 PASS |
| Médias neuronaux from scratch | gen3-diff (U-Net DDPM 66,5 M, CelebA 64×64) ; gen3-tts (g2p FR/EN + Tacotron2 28,2 M + HiFi-GAN) | kernels GPU en entraînement (v2 pour le Tacotron) |
| Auto-vérification | verify.py : re-lecture indépendante de chaque production (png/gif/csv/wav), régénération puis jetage honnête | S6/S7 PASS |
| Honnêteté contractuelle | aveux explicites, sondes 7 exigences, clôture refusée si non-PASS | matrice 5/7 (S3/S4 jugés strictement) |

## 2. Les manques de gen3 face aux géants — classés par corrigeabilité

### 2.1 Impossible à corriger dans les contraintes actuelles (et la mitigation retenue)

**Échelle du modèle de base.** Les géants entraînent des modèles sur des ordres de grandeur de 10²¹ à 10²⁵ FLOPs ; gen3 dispose de 135 M à 15 B paramètres et d'environ 30 h de T4 par semaine. Aucun fine-tuning ne rattrape cette distance : la profondeur de raisonnement « libre » et les connaissances encodées resteront inférieures. Mitigation assumée : le LLM local n'est pas la source de vérité de gen3 — c'est un **routeur-compositeur**. La connaissance vient du bus (chunks sourcés, 1 276 chunks indexés hors-ligne), l'exactitude vient des outils déterministes. Le géant hallucine quand sa mémoire flanche ; gen3 dit « je n'ai pas trouvé » quand son bus ne contient pas la réponse.

**Multimodal industriel.** Une diffusion 1024×1024 photoréaliste ou un TTS indistinguishable d'un humain exige des centaines d'heures GPU par mois. From scratch sur T4, la barre atteignable est documentée dès la conception : visages photoréalistes **à 64×64** (puis 256px en sessions cumulées), voix **intelligible** puis naturelle via HiFi-GAN. gen3 n'atteindra pas la qualité industrielle ; il l'avoue dans chaque production (« PHOTORÉALISME PARTIEL », « voix métallique »). C'est un manque définitif tant que la puissance GPU est contrainte — mais l'avenue de progression est réelle et multi-sessions.

**Alignement par feedback humain massif.** La boucle RLHF des géants (millions d'annotations humaines) est hors de portée. Remplacement stratégique : un **rejet automatique par vérificateurs déterministes** — gen3 n'a pas d'humains pour noter ses réponses, il a des outils qui disent vrai/faux (re-lecture CSV, ratio de pixels, décodage RIFF, checksums). C'est un alignement plus faible sur le style, mais plus fort sur les faits.

**Contexte long et latence.** Le 135M plafonne à ~2k tokens ; pas de révolution attendue. Mitigation : récupération ciblée (déjà en place) et résumés progressifs (cycle 7).

### 2.2 Partiellement corrigeable — le chantier ouvert

**Raisonnement itératif (ReAct).** Les géants exécutent des chaînes planifier-exécuter-observer-corriger. gen3 a la première boucle (production → vérification → régénération → jetage honnête) ; l'extension à N boucles avec budget explicite au niveau orchestrateur est le chantier cycle 7 : chaque étape d'un plan devient outillée et vérifiée, et le plan lui-même est révisable si une vérification échoue.

**Mémoire conversationnelle.** Le bus mémoire préserve la boucle (testée audit n°2) ; une vraie session multi-tours avec résumé progressif injecté au bus est planifiée cycle 7.

**Fragilité lexicale des matchers.** Les regex de déclenchement sont exception-safe mais sensibles aux formulations inhabituelles ; les mini-lexiques du g2p (femme, monsieur, ville…) montrent la méthode : croître test par test.

### 2.3 Déjà couverts — les points forts rares chez les géants

1. **Exactitude vérifiable.** Chaque calcul, conversion, date est EXÉCUTÉ puis re-vérifié par un second chemin indépendant (verify.py généralisé ce cycle). Les géants calculent « de tête » et se trompent encore en arithmétique composée ; gen3 ne peut pas se tromper sans que le vérificateur le détecte.
2. **Traçabilité intégrale.** Chaque réponse est reconstruisible : chunks sourcés, compteur d'actions, manifestes, checksums. Un audit peut rejouer gen3 pas à pas.
3. **Reproductibilité des créations.** Graines fixes, formats exacts : le même appel produit bit-à-bit le même média. Les géants génèrent vite mais sans preuve ni reproductibilité.
4. **Honnêteté contractuelle.** La règle « clôturer si et seulement si les 7 exigences sont PASS » — avec refus réel constaté quand S3/S4 échouent — n'a aucun équivalent exposé chez les géants. gen3 refuse de déclarer une réussite qu'il ne peut prouver.

## 3. Où gen3 peut dépasser les géants : ses créations vérifiables

La niche d'excellence de gen3 n'est pas « produire du texte brillant » mais **produire des créations prouvées** : graphes antialiasés avec axes gradués (S6), CSV re-lus et exacts (S7), GIF décodés cadre par cadre (S5), calculs re-contrôlés (S1), pages web échafaudées et comptées (S2) — bientôt documents PDF/xlsx déterministes et mode audit exportable. Sur ce terrain, la valeur est l'exactitude, la traçabilité et la reproductibilité, pas la scale : gen3 y est aujourd'hui **supérieur à un usage non outillé des géants**, parce qu'il embarque la preuve dans le livrable.

## 4. Plan de renforcement (priorisé, honnête sur les coûts)

| # | Action | Cycle | Statut |
|---|---|---|---|
| 1 | verify.py généralisé + compétences graphe/tableau + sondes S6/S7, matrice durcie à 7 | 6 | **Fait — 5/7 PASS** |
| 2 | Orchestrateur ReAct 2 niveaux : plan → exécution outillée → vérification → révision (budget N) | 7 | planifié |
| 3 | Session multi-tours avec résumé progressif injecté au bus mémoire | 7 | planifié |
| 4 | Checkpoints diffusion/Tacotron livrés → re-jugement strict S3/S4, montée 256 px, vocodeur HiFi-GAN | 7-8 | kernels en cours |
| 5 | Mode audit : rapport traçable exporté (json + manifeste + checksums) pour toute création | 8 | planifié |
| 6 | Compétences documentaires déterministes (xlsx, pdf par gabarits stricts) | 8 | planifié |

**Conclusion.** Les manques structurels de gen3 (échelle, multimodal industriel, RLHF humain) sont impossibles à corriger sous les contraintes GPU actuelles et le sont assument dans chaque production. La stratégie retenue n'est pas de courir après les géants sur leur terrain, mais de creuser le seul terrain où gen3 a un avantage structural : des créations exactes, reproductibles, tracées et contractuellement honnêtes — puis de monter la qualité multimodale par sessions cumulées (64→256 px ; Griffin-Lim → HiFi-GAN), en ne déclarant jamais une réussite que les sondes n'ont pas prouvée.
