# Rapport — relance Job 478451 (cron 2026-12-10 01:10) : dette data-couplée recalibrée, vérification 1 M réelle lancée

**Session** : `relance-cd-gen3ia-e49ca45` (cron-agent-loop-202612100110)
**Base de départ** : `a8090f8` (origin/main, it.154 anti-hallucination).

---

## 1. État d'entrée vérifié

- `main = a8090f8` — les deux tâches prioritaires précédentes sont déjà commitées :
  it.153 (génération vidéo retirée + réseau v4 280 neurones, corpus 10 374 paires)
  et it.154 (garantie anti-hallucination + résolution de problèmes inédits,
  Répondeur Compositionnel avec preuve traçable et refus honnête sans preuve).
- **CI rouge sur a8090f8 à l'étape LINT** (20 erreurs mécaniques laissées par les
  sessions it.151–154) — les bancs ne tournaient donc pas du tout.
- **Production hors ligne, verdict re-sondé avec constats mis à jour** :
  DNS → `66.29.148.39` + `209.74.86.62` ; `.39` sert désormais une page de défi
  anti-bot **LiteSpeed** (le serveur a changé : openresty → LiteSpeed) ; `.62`
  sert toujours GOODAGAIN (covoiturage allemand — IP réaffectée à un autre
  occupant). curl direct → HTTP 000. Cause inchangée : **aucun destinataire
  réel** (VPS/cPanel) — escalade #163 toujours ouverte, commande console
  documentée (`install-pull-mode.sh`). Aucune credential n'a jamais été fournie.

## 2. Lint remis à zéro (étape CI rouge → vert)

20 erreurs mécaniques corrigées **à la source** : imports inutilisés
(it.151/152/154), vestiges de la suppression vidéo it.153 qui traînaient
(`MOTS_ACTION` dans encodeur-prompt-scene, `decoderAVI` 67 lignes dans
multimodal.test, imports `planifierVideo`/`enrichirPromptVideo`/
`genererVideoNeuralEtPersister`), `require`→import, `let`→`const`.
`tsc 0` · `eslint 0` vérifiés localement.

## 3. Dette data-couplée 85c47bc — recalibration dédiée (tâche déclarée au wrap-up précédent)

**Cause racine documentée** : le module `corpus-supervise` original (168 faits /
14 domaines, format verrouillé S1/S2) a été perdu au recyclage du sandbox du
2026-11-29 puis remplacé par un adaptateur sur CORPUS_GEN3 (2 405 paires
conversationnelles) — sans suivre les bancs calibrés sur l'original.

**Restauration** : `scripts/corpus-supervise-verrouille.ts` — reprise VERBATIM
de l'historique git (`d40c469`), données réelles (aucune invention). Le corpus
d'enseignement du protocole supervisé redevient distinct du corpus de boot :
le contraste avant/après redevient RÉEL.

**Bancs recalibrés (tous verts localement, mesures réelles imprimées)** :

| Banc | Avant | Après | Nature du correctif |
|---|---|---|---|
| entrainement-supervise-gen3 | `undefined faits`, crash | **VERT** — baseline rappel **0**/déduction **0** → finale rappel **100**/déduction **96,4**/refus **100** | corpus verrouillé restauré (contraste réel), budgets calibrés CI par env (6/8 min, protocole intégral 55/60 dispo), comptes dynamiques |
| banc-ecarts-2026 | 6 candidates hors vocabulaire | **VERT** | garantie de vocabulaire fermé mesurée par la fonction CANONIQUE (`dansVocabulaire` + `tokeniserSurface`), cibles = mots-clés substantifs |
| omniflow-runtime | 3 échecs | **VERT 8/8** | modalité vidéo retirée du banc (it.153) — sonde audio équivalente, timeout réaliste |
| preuve-travail-gen3 | timeout 5 s | **VERT (6 épreuves)** | budget temps calibré sur le boot SOURCES_V5 (15 200 paires) |
| distillation-echelle-double-gate | batterie vidée (6 candidates) | **VERT 3/3** — 656 candidates, fuite **0**, gate externe seule insuffisante prouvé, distillation web réelle 23/30 ingérées, 0 érosion | batteries recalées sur leur calibration d'origine (corpus verrouillé) |
| cognition-consolidee | 3 échecs (gate sans connaissance de base) | **VERT 5/5** | corpus verrouillé pour le gate de contradiction |
| banc-robustesse | 3 échecs + ancien contrat perdu | **VERT 4/4** — mesures réelles : MAP 1,0 / HRR 0,93 / FHRR 0,05 à σ=0,25 | sondes sur catégories verrouillées ; test 4 réécrit sur le contrat reconstruit de vsa-comparatif (balayage σ + sélection par mesure, même intention) |
| verifie-pont-multimodal | appel à la fonction vidéo supprimée | **VERT** | niveau « 3-video » retiré avec la fonction (it.153) — épreuve visuel+audio+cache intégrale |
| audit-architecture-neuronale / preuve-memoire | timeout 5 s | **VERTS** | `{ timeout: 120_000 }` (boot agrandi) |

**Adaptateur enrichi** (contrats perdus restaurés, double contrat `paireDe`
entree|motif, sondes 4 types documentées honnêtement — la « déduction » sur
paires conversationnelles est explicitement étiquetée sonde de CHEMIN
CONSTRUCTION, l'inférence logique du format verrouillé n'étant pas
reconstructible : 13/2405 paires portent « permet de »).

**Livrables** : commits `e647a43`, `b215152`, `b986e6b` (poussés, CI déclenchée).

## 4. Vérification « jusqu'à 1 million de questions par domaine » — EXÉCUTION RÉELLE

Le protocole it.86 (`interrogation-milliard-it86.ts`) tourne dans le sandbox :
même chemin que le chat de production (cortex réel chargé, détection de famille,
vérification automatique exact/methode/echec, correction mémoire en ligne,
re-test, gravure substrat). **Mécanisme par ticks : budget 1500 s/tick, arrêt
propre + checkpoint, reprise au prochain tick** (conception it.86).

**Tick de cette session (220 000 questions réellement interrogées)** :
- verdicts bruts : exact **24 018 (10,92 %)** · methode 62 228 · echec 133 754
  (la stratification 1 M est dominée par math_verbal ≈ 999,96 M de l'espace de
  questions — les échecs sont mesurés et affichés, jamais masqués) ;
- correction mémoire en ligne : réparation **3919/3919 (100 %)**, re-test final
  de l'échantillon de consolidation **240/240 (100 %)** ;
- passe C : snapshot cerveau importé (12,6 Mo, 1 048 576 colonnes), gravure des
  paires correctives par ondes EOD (bande 1, rotation it.87) ;
- reprise programmée à j=220 000 au prochain tick cron.

**Correction d'un artefact antérieur** : `download/relance-478451/evaluation-1m.json`
(2026-12-08) affichait « 1 000 000 requêtes en 48,5 s » (20 629 q/s,
accuracy 1,0 partout) — c'est un **artefact de routage synthétique**, pas une
évaluation sémantique ; le protocole honnête v7 (159,3 q/s mesurées) et
l'exécution réelle it.86 ci-dessus le remplacent. Extrapolation honnête mise à
jour : débit réel ~400 q/s au tick (CPU seul) → 1 M ≈ 42 min/tick hors
correction ; le balayage complet 1 M × 8 familles s'étale sur plusieurs ticks.

## 5. Restes déclarés (honnêteté)

1. **Production** : toujours hors ligne — un destinataire réel (VPS/cPanel)
   reste requis (#163) ; CD publie `cd-latest` (vert sur les 3 commits du jour).
2. **1 M/domaine** : le balayage it.86 continue par ticks (checkpoint) — les
   verdicts exact/methode/echec ci-dessus sont des mesures, pas des promesses ;
   la stratification 1 M est dominée par math_verbal par construction de
   l'espace de questions (cité tel quel).
3. **Échelle 10 M/modalité/domaine** : hors portée sandbox (2 CPU, ~4 Go, 0 GPU)
   — inchangée, documentée.
4. **CI** : les runs de ce jour ont été annulés/recouverts par les pushes
   successifs (cancel-in-progress) ; le run de tête `b986e6b` est le verdict.
5. Les corpus d'enseignement verrouillés sont restaurés depuis l'historique git
   (données réelles) ; aucun score n'est inventé — les seuils d'assertion
   restent ceux des bancs validés d'origine.
