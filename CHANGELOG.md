# Changelog

## 2026-12-03 — Mise en œuvre des recommandations de l'audit de plateforme (P0)

- **Multimodalité (P0 ASR)** : transcription vocale 100 % locale (Whisper ONNX q8, WAV PCM 16 mono) — rééchantillonnage 16 kHz déclaré, plafond de durée déclarant la troncature, refus honnêtes (`lib/neural/multimodal/transcription-voix.ts`).
- **Multimodalité (P0 OCR)** : lecture locale de documents (Tesseract WASM, pré-traitement sharp gris + normalisation, fra+eng) — confiance reportée, `aucunTexte` au lieu de contenu inventé (`lib/neural/multimodal/lecture-document.ts`).
- **Multimodalité (P1 anticipé)** : vision sémantique locale CLIP zero-shot contre une grille bilingue de 28 scènes déclarées — seuil de fiabilité, refus d'inventer (`lib/neural/multimodal/vision-semantique.ts`).
- **Multimodalité (agrégateur)** : compréhension étendue 4 niveaux (mesures → OCR → transcription → sémantique), échec isolé par étape et rapporté honnêtement (`lib/neural/multimodal/comprehension-etendue.ts`) + route protégée `POST /api/media/comprendre` (session, rate limit 30/5 min, 25 Mo).
- **Conformité (P0 légal)** : CGU complètes (12 sections : bêta, FCFA/Chariow/escrow, usage acceptable, PI, responsabilité plafonnée) et mention bêta structurée — pages indexables, liées au menu de compte et au sitemap (`app/legal/*`).
- **Exploitation (P0 TLS)** : runbook certificat (diagnostic openssl, causes racines de `ERR_TLS_CERT_ALTNAME_INVALID`, 5 pièges connus) + script idempotent `renew-ssl.sh` (émission apex+www, contrôle fullchain, auto-vérification SAN, alarme si DNS divergent).
- **Dépendances** : `@huggingface/transformers` 3.8.1 (déjà dans l'arbre via kokoro-js, désormais directe) et `tesseract.js` 6.0.1 — lock régénéré, packages externes au bundle serveur.
- **Vérifications** : `tsc --noEmit` 0 erreur ; suite multimodale 80/80 verte (4 nouvelles suites, médias réels, injections sans réseau).

## 2026-11-29 — Programme 10 axes (viser 9,5/10 par preuve mesurée)

- **Raisonnement** : raisonneur déductif (4 règles, chaînes auditées), prime de déduction ×0.85, H-R1 validée — 100 % ± 0 (n=5).
- **Génération** : discours par type de question, garde anti-doublon de connective, banc qualité à 6 critères objectifs (H-G1 ≥ 90 %, diversité 100 %).
- **Énergie** : évaluation adaptative à deux vagues + sortie anticipée comptée (21,4 % d'évaluations évitées), banc à parité de tâche — Gen3 86 % à 75 mult-adds (×3 moins que kNN dense, ×37 moins que MLP dense).
- **Apprentissage** : consolidation par rappel espacé + banc courbe/interférence/récupération (H-A1 : 0→50→100 %, renforcement +0.15).
- **Multimodalité** : preuve croisée image+audio+discours liés par la même analyse de scène (H-M1).
- **Mémoire** : preuve des 3 étages — fenêtre FIFO, anaphore par contexte avec HÉRITAGE DE RÉFÉRENT, ondes SNOU (H-MÉM1).
- **Architecture neuronale** : audit mesuré — convergence RPIA 87,5 % (7/8), résonances réelles par tour, métabolisme (H-N1).
- **Originalité** : 5 ADRs documentés (`docs/architecture/decisions-architecture.md`) + reçu cérébral auditable (7 sections, zéro champ inventé).
- **Industrialisation** : autodiagnostic de santé CI-ready (21/21), protocole scientifique reproductible (`experiences/protocole.md`), statistiques partagées (moyenne ± σ, IC95).
- **Bugs réels corrigés pendant la validation** : vérificateurs sensibles aux accents (faux échecs), anaphore accrochant le verbe de commande (« Décris… »), référent non hérité dans l'énergie évaluée, MLP de référence non semé (non reproductible), `theme` requis par `apprendre`.
