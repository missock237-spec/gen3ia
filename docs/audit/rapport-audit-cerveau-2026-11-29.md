# Rapport d'audit du cerveau neuronal Gen3ia — ÉTAPE A (Phase 1)

**Date :** 29 novembre 2026 · **Méthode :** suivi des appels EFFECTIFS depuis `app/api` → `lib/neural/runtime.ts` → `lib/neural/engine.ts` (grep d'imports + chaînes réelles). La présence d'un fichier dans le dépôt ne vaut pas intégration — chaque ligne ci-dessous a été vérifiée par la liste des importeurs.

---

## 1. Moteur neuronal principal — `lib/neural/engine.ts`
- **Responsabilités :** boucle cognitive complète : encodage (`encodeText`), cycle SNN (NoyauCentralGen3), résonance (EspaceFiltreResonant), couche RPIA (ondes), routage d'organes (détection intention → devWeb / corpus prioritaire / construction / vocation / composer cortex / décodeur de domaine), métabolisme d'effecteurs, mémorisation (hippocampe + ondes + memoirePermanente), auto-apprentissage (`ingererDialogue`).
- **Dépendances (réelles, vérifiées par imports) :** noyau, espace, coucheRPIA, cortex, hippocampe, GestionnaireOndesUnifie, MemoirePermanente, MoteurEvolutionGen3, composerDepuisConstruction, composerDepuisConnaissances, composerDepuisVocation, ingererDialogue, detecterMethodeRaisonnement, PROFILS_ENERGIE.
- **Entrées/sorties :** `generate({task, messages, userId?, conversationId?, options?})` → `{text, raw, usage, latenceMs}` ; `raw` porte la télémétrie (moteur, intention, scoreResonance, resonances, langage.construction, rpia, metabolisme, domaine).
- **Tests :** `preuve-travail-gen3` (6 épreuves), `engine-tous-domaines`, intégration-moteur, + ~150 fichiers de tests au total (8082 tests verts).
- **Limitation :** la hiérarchie de décision est une échelle de `if` monolithique — les organes activés ne sont pas une donnée traçable ni un choix explicite (→ ÉTAPE B).

## 2. Runtime neuronal — `lib/neural/runtime.ts`
- **Responsabilités :** assemblage singleton : noyau, espace, cortex (corpus + hippocampe câblés), moteur d'évolution, couche RPIA, compartiments, gestionnaire ondes (optionnel, armé si disque OK), memoirePermanente (journal disque), `NeuralEngine`.
- **Appels effectifs :** `getNeuralRuntime()` utilisé par `app/api/*` (cycle, feedback, compartiments, passerelle, capabilities, arene...).
- **Problème :** le runtime instancie AUSSI `CentralSupervisor` — mais le superviseur n'est PAS dans le chemin de requête du chat (voir §7).

## 3. Cortex linguistique — `lib/neural/generation/language.ts`
- **Responsabilités :** apprentissage associations (corpus + personnalisees + pourMesure), poids d'usage, rappel IDF, consolidation auto, anaphores, `exporterEtat`/`cleDeMotif` (persistance), `evoluer` (plasticité).
- **I/O :** `apprendre(paires, opts)`, `repondre(motif, contexte?)` → `{texte, source, score}` ; état exportable.
- **Tests :** language.test.ts (implicite dans la suite) + bancs apprentissage (H-A1).
- **Doublon partiel :** trois « mémoires de faits » coexistent (hippocampe, memoirePermanente, carte-memoire/domaines) — hiérarchie non explicite (→ ÉTAPE D).

## 4-6. Système par ondes / gestionnaire / SNOU — `lib/neural/fusion/`
- **Intégrés au moteur (vérifiés) :** `noeud-ondes-unifie.ts` (gravure + résonance Kuramoto, `comprendre`/`memoriserEchange`), `gestionnaire-ondes.ts` (nœuds par clé compte|conversation), couche RPIA (`lib/neural/brain/cerveau-ondulatoire.ts` — utilisée par engine+runtime+persistence).
- **Chaîne réelle :** requête → coucheRPIA (ondes de cerveau) → engine consulte `gestionnaireOndes.noeudPour(cle).comprendre(prompt)` → ResonanceMemoire enrichit le contexte ; après réponse → `memoriserEchange`.
- **Tests :** fusion.test.ts, preuve-mémoire Mém-c, audit architecture (convergence 87,5 %).
- **ISOLÉS (jamais importés par le chemin de requête) :** `raisonnement-ondes.ts` (0 importeur), `entrainement-autosupervise.ts` (0), `creativite-ondes.ts` (importeur : aucun hors fusion), `execution-autonome.ts` + `raisonnement-inedit.ts` + `generateur-rapports.ts` (chaîne fermée sur elle-même, hors moteur), `moteur-materiel-ondes.ts` (0 importeur).
- **Limitation mathématique :** fréquences/phases/amplitudes EXISTENT (r de Kuramoto, pics de latence) mais ne sont pas présentées comme opérations formelles avec définitions testées indépendamment (→ ÉTAPE C).

## 7. Hippocampe et mémoire — `lib/neural/memory/hippocampus.ts`
- **Intégrés :** `HippocampusMemory` (fenêtre FIFO, branchée au moteur et au runtime) — câblée au cortex et au moteur.
- **`CentralSupervisor` :** instancié au runtime, **mais `engine.generate` ne passe pas par lui** — le chemin de requête réel est engine → hippocampe directement. Le superviseur est un doublon d'orchestration (→ ÉTAPE B : le remplacer par l'orchestrateur cognitif réel, ou le brancher).
- **memoirePermanente (fusion/memoire-permanente.ts) :** intégrée au moteur (consultation + gravure).
- **carte-memoire.ts / memoire-domaines-donnees.ts (generation/) :** utilisés par corpus/compositeur — mémoires sémantiques du domaine.

## 8. Construction sans prédiction — `lib/neural/construction/`
- **Intégrée :** `composerDepuisConstruction` appelée par le moteur AVANT vocation/composer ; garde de substantivité (≥60 chars) ; justification complète dans `raw.langage.construction`.
- **Chaîne :** extraction (graphe, vocabulaire fermé V) → planificateur (tableau noir 5 sous-buts, anaphore avec héritage de référent) → proposeur (patrons × faits) → évaluateur énergie (adaptatif 2 vagues, prime de déduction) → linéariseur (accords, genre) → façade.
- **Tests :** 41+ tests construction, bancs H-R1/H-G1/H-É1.

## 9. Raisonneur déductif — `lib/neural/construction/raisonneur-deductif.ts`
- **Intégré :** appelé par le planificateur (but 4) — 4 règles, chaînes auditables, H-R1 100 %.
- **Limitation :** déductif seulement ; pas d'induction/analogie/causalité/comparaison formalisées ni de statut épistémique par fait (→ ÉTAPE E).

## 10. Auto-apprentissage — `lib/neural/construction/auto-apprentissage.ts`
- **Intégré :** `ingererDialogue` appelé par le moteur APRÈS chaque tour ; `pairesAutoPourConstruction` fusionne au graphe (cache versionné).
- **Limitation :** pas d'évaluation avant/après ni de rollback si dégradation (→ ÉTAPE G).

## 11. Consolidation — `lib/neural/apprentissage/consolidation.ts`
- **ISOLÉE du moteur :** importée UNIQUEMENT par les bancs (`benchmark-apprentissage-gen3`, `sante-gen3`). Le mécanisme réel de renforcement (rappel → poids d'usage) est dans le cortex, mais la BOUCLE de consolidation n'est jamais déclenchée par le moteur (→ ÉTAPE D : brancher un déclencheur).

## 12. Multimodal — `lib/neural/multimodal/`, `professeur-media.ts`, `media-service.ts`
- **Intégrés :** pont professeur (production réelle 5/5 — PNG 391 Ko, WAV), analyse de scène (`analyserScene`), intention audio, preuve croisée H-M1.
- **Séparation honnête :** le photoréalisme/TTS/vidéo réels sont conditionnés à la configuration de production (repli neural documenté) ; le storyboard SVG N'EST PAS de la vidéo (documenté).

## 13. Générateurs — `lib/neural/generation/` (texte), `media-service` (image/audio), `lib/video/` (vidéo)
- **Texte :** compositeur, linéariseur, décodeur, corpus (~40 fichiers, tous chargés au runtime via cortex).
- **Image/audio :** visual-scene (SVG→PNG signé), audio-composition (WAV signé), cache réponses déterministe.
- **Vidéo :** pipeline production `lib/video/` (render-queue, capcut-studio...) — OUTIL DE PRODUCTION, PAS une « compréhension vidéo » du cerveau (la compréhension vidéo = video-understand externe — cf. pont).
- **RAS de doublon majeur**, mais `lib/video/` est hors périmètre cérébral (clarifier dans la doc).

## 14. Validation et évaluation — `lib/neural/construction/evaluateur-energie.ts`, `lib/neural/evaluation/`
- **Intégré :** évaluateur d'énergie (dans la boucle de construction), bancs `scripts/` (12 bancs), laboratoire de capacités.
- **ISOLÉ :** `laboratoire-capacites.ts` (0 importeur hors évaluation) — doublon potentiel avec les bancs `scripts/` (→ ÉTAPE L : unifier la validation dans le protocole `experiences/`).

---

## Synthèse des problèmes (priorisée)

| # | Problème | Impact | Étape |
|---|---|---|---|
| P-1 | Échelle de décision du moteur non traçable, organes activés non explicités | Traçabilité, coûts | B |
| P-2 | CentralSupervisor = orchestration fantôme (jamais dans le chemin de requête) | Doublon d'architecture | B |
| P-3 | Consolidation jamais déclenchée par le moteur | Apprentissage théorique | D/G |
| P-4 | Mémoires non hiérarchisées (hippocampe / permanente / carte-mémoire) sans provenance/confiance/contradiction | Fiabilité des connaissances | D/J |
| P-5 | Raisonnement déductif seul, sans statuts épistémiques ni multi-types | Compréhension vs matching lexical | E/J |
| P-6 | Pas de vérification de sortie (contradiction avec les faits connus) avant transmission | Réponses fausses acceptées | F |
| P-7 | Apprentissage sans éval avant/après ni rollback | Risque de dégradation | G |
| P-8 | 6 modules fusion isolés (raisonnement-ondes, entrainement-autosupervise, creativite-ondes, execution-autonome, raisonnement-inedit, generateur-rapports, moteur-materiel-ondes) | Code mort ou à intégrer | B/C |
| P-9 | Pas de split train/val/test explicite | Fuite possible | H |
| P-10 | laboratoire-capacites vs bancs scripts = validation dupliquée | Biais de mesure | L |

**Verdict d'audit :** le noyau (moteur → ondes → construction → cortex → hippocampe → évolution) est RÉELLEMENT intégré et testé ; autour de lui subsistent un superviseur fantôme, une consolidation non déclenchée, un anneau de modules fusion isolés et des mémoires non hiérarchisées. La suite des étapes B→L traite ces problèmes dans l'ordre de dépendance.
