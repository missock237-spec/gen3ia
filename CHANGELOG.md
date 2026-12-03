# Changelog

## 2026-12-03 — Conformité de commercialisation (P0-1)

- **CGU** : nouvelle page publique `/cgu` (15 sections : éditeur, acceptation, version bêta, compte, engagements, agents IA, portefeuille/Chariow, propriété intellectuelle, responsabilité, résiliation, droit applicable) — desservie en liste blanche (`lib/security/user-access.ts`), sitemap, menu de compte et pied de page vitrine.
- **RGPD** : la politique de confidentialité (`/privacy`) porte désormais une section « Version bêta et vos données », croise la CGU et corrige les couleurs de paragraphe pour le thème sombre.
- **Mention bêta** : composant réutilisable `components/legal/beta-notice.tsx` (bandeau complet + badge compact) affiché sur la vitrine, la CGU, la politique de confidentialité et la page d'inscription.
- **Inscription** : case d'acceptation explicite des CGU + politique de confidentialité (bloquante) dans `EmailAuthForm` — exigence RGPD du consentement documenté.
- **Accès** : `/cgu` ajouté aux pages publiques testées (`lib/security/user-access.test.ts`).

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
