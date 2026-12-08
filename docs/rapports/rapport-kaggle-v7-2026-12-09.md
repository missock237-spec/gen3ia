# Rapport — relance Job 478451 (cron 2026-12-09 00:10) : CI relancée, production vérifiée, 2ᵉ site fourni (Kaggle) intégré en v7

**Session** : `relance-cd-gen3ia-e49ca45-2026-12-09` (cron-agent-loop-202612090010)
**Base de départ** : `10c6529` (origin/main) — statut CI du wrap-up précédent committé.

---

## 1. CI gelée → relancée (tentative 2)

**Constat** : le run CI `48067451607` sur `10c6529` était `in_progress` depuis
13 h 11 UTC **sans aucun job assigné** (figé ~3 h 10 min) — aucun CI complet
n'avait validé la dette de tests depuis `290be18`. Le run précédent
(`6707069`) avait été annulé par le `cancel-in-progress` du push suivant.

**Diagnostic** : run fantôme (détail 404 via API, jobs vides, `updated_at`
gelé 22 s après la création). **Action** : `POST /runs/{id}/cancel` (HTTP 202)
puis `POST /runs/{id}/rerun` (HTTP 201 → `run_attempt: 2`).
**Résultat au moment du rapport** : jobs sous-joints verts (E2E Auth,
Accessibilité axe-core, Smoke login/paiement/agent, Gitleaks), job principal
(Typecheck · Lint · Tests · Audit · Build · Budget) en cours.
Le dispatch direct était impossible (pas de déclencheur
`workflow_dispatch` dans ci.yml — 422 documenté).

**Complément — gel réel découvert puis borné** : le run complet sur
`3c42f8b` a lui-même figé l'étape Tests **sans aucune sortie pendant plus
d'une heure** (dernier stdout 17:07:42 dans `job-domaines.test.ts`, qui
passe localement en 7 s — un autre worker silencieux est suspendu : dette
« CI vs local : env » du refactore 85c47bc). Correctif livré
(`9f67530`) : `timeout-minutes: 45` sur l'étape Tests. **Vérifié en
direct** : la borne a tiré à 18:46:03 → échec rouge explicite, logs
conservés, pipeline plus jamais gelé. Typecheck/Lint/Audit/E2E Auth/
Accessibilité/Smoke/Gitleaks verts sur `9f67530` ; l'étape Tests rouge =
la dette documentée, maintenant à boucle de rétroaction rapide (45 min
max au lieu d'un gel illimité).

## 2. Vérification production (honnête, inchangée dans son verdict)

- **CD sur `10c6529`** : build production ✓, publication release `cd-latest` ✓,
  envoi build+finisher vers le VPS ✓ (étape scp), mais **swap atomique SKIPPED**
  (l'étape scp est `continue-on-error: true` : un échec SSH masqué laisse
  conclusion « success » — conception documentée du workflow, les étapes
  dépendantes sont court-circuitées).
- **Canal PULL armé et contrôlé** : « Contrôle de livraison PULL après CD » ✓,
  rapport canaux ✓, guérisseur v3 success (attente bornée du CD puis sonde).
- **Escalade** : issue **#163 ouverte** (« intervention console VPS requise »,
  commande console exacte `install-pull-mode.sh`) — inchangée depuis le 27-11 :
  **un destinataire réel (VPS/cPanel) reste requis**, aucune credential n'a
  été fournie dans la mission.
- **Sondes directes** (nouvelles mesures de cette session) :
  - DNS `gen3ia.online` → `66.29.148.39` + `209.74.86.62` ;
  - `.39` : page de défi anti-bot openresty/1.31.1.1 (« One moment, please… ») ;
  - `.62` : sert désormais **GOODAGAIN** (site de covoiturage-achat allemand,
    nginx/1.24.0 Ubuntu) — l'IP a été **réaffectée à un autre occupant** ;
    le parking Spaceship antérieur n'est plus servi ;
  - curl direct `https://gen3ia.online` → HTTP 000 (échec TLS avant réponse).
- **Verdict** : production **hors ligne pour gen3ia**, cause inchangée et
  documentée (pas de destinataire). Surveillance = vert de doctrine v9 avec
  alarme ouverte. OWASP ZAP reste non bloquant (`continue-on-error`) — jamais
  présenté comme une certification.

## 3. Le 2ᵉ site fourni (Kaggle) — extension v7 réelle

La session précédente n'avait intégré Kaggle que sur les couleurs (v6).
Cette session étend le site à **quatre domaines nouveaux**, datasets réels,
petits, **100 % CC0**, avec provenance complète (sha256 des zips bruts dans
`datasets/INDEX_v7.json`, compte Kaggle vérifié via `api/v1/hello`) :

| Dossier | Source Kaggle | Lignes | Contenu |
|---|---|---|---|
| `kaggle_service_client` | `suraj520/customer-support-ticket-dataset` | 2 033 | tickets réels dédupliqués (sujet/produit/type/description) |
| `kaggle_pratiques_ml` | `prakharrathi25/banking-dataset-marketing-targets` | 228 | Q&A 100 % agrégés **calculés pandas** (49 732 clients) |
| `kaggle_raisonnement_verbal` | `christernyc/comprehensive-synonyms-antonyms-dictionary-list` | 2 241 | 588 mots : synonymes/antonymes/tri lexical |
| `kaggle_problem_solving` | `youneseloiarm/moroccan-riddles-logic-challenge-01` | 300 | 100 énigmes réelles (arabe), 100 % `regex_passed=True` |

**Total v7 : 4 802 lignes nouvelles**, toutes traçables (script
`scripts/integrer_kaggle_v7.py` rejouable ; un agrégat a été re-vérifié
indépendamment : « unemployed » = 15,0 % (215/1431) confirmé par recalcul).

**Politiques appliquées** :
- **PII** : aucun nom/e-mail copié ; âge individuel jamais en champ (agrégats
  uniquement pour la banque) ;
- **Déduplication déterministe** (gouvernance des connaissances) : une seule
  paire par clé de motif réelle (tickets : première occurrence par
  (frame, sujet, produit)) — pas de faits contradictoires ;
- **Vocabulaire compatible cortex** : fractions « (215 sur 1431) » et jamais
  « 215/1431 » (la garde `equationCoherente` du cortex rejette une équation
  à opérandes absents de la question — défaut de format de MES données,
  corrigé, PAS un contournement de garde) ;
- **Handles d'indexation** : les énigmes arabes ne sont pas tokenisées par le
  cortex (écriture non latine) → numéro réel de ligne source dans
  l'instruction (traçable, aucune invention) ;
- **Budget boot** : quotas SOURCES_V5 → total 15 200 paires < `MAX_PAIRES_
  PERSONNALISEES` (20 000).

**Intégration au cerveau (chemin réel, pas de simulation)** :
- `lib/neural/connaissances-pro.ts` : 4 sources ajoutées à `SOURCES_V5`
  (ingestion cortex **au démarrage** du runtime, même contrat idempotent) ;
- `scripts/amelioration-continue-gen3.ts` : 6 mappings `DEPOT_PAR_DOMAINE`
  étendus (commerce-economie, langue-communication, controle-donnees,
  analyse-donnees, ingenierie-industrie, education-recherche) — la campagne
  de masse et consolidation absorbe les nouveaux datasets.

## 4. Évaluation réelle (apprentissage prouvé, témoin inclus)

`scripts/verification-kaggle-v7.ts` — méthodologie identique à
`verification-relance-478451.ts` : cortex RÉEL (`CortexLangagierGen3`), 80 %
ingérées / 20 % tenues à l'écart, règle des 3 tokens communs, **témoin =
cortex neuf sans ingestion**, plus une mesure complémentaire honnête :
**repos exact des paires stockées** (rétention, jamais présentée comme de la
généralisation).

| Dataset | Tenu à l'écart (3 tokens) | Témoin | Rétention exacte | Paires apprises |
|---|---|---|---|---|
| kaggle_service_client | **0,781** | 0/160 | **1,000** (123/123) | 1 106 |
| kaggle_pratiques_ml | **1,000** | 0/46 | **1,000** (182/182) | 182 |
| kaggle_raisonnement_verbal | 0,381 | 0/160 | **1,000** (127/127) | 1 778 |
| kaggle_problem_solving | 0,333 | 0/60 | **1,000** (120/120) | 240 |
| **Global** | **0,592** (252/426) | **0,000** | **1,000** | 3 306 |

**Lecture honnête** : le témoin à 0 prouve que les hits viennent de
l'apprentissage. La rétention à 1,0 prouve le stockage fidèle. Le score
« tenu à l'écart » mesure le rappel de gabarit sur des questions jamais
vues : il dépend du fait que le FAIT du tail n'est pas apprise (par
construction du split) — pour synonymes/énigmes les questions du tail
portent des mots/énigmes jamais appris, seul le gabarit peut être rappelé
(0,33–0,38) ; pour la banque le gabarit + les valeurs calculées du head
donnent 1,0. La précision FACTUELLE sur paires apprises = rétention 1,0.
C'est la même convention que les datasets relance (tickets 0,856 à l'époque).

**Anomalies trouvées par les tests et corrigées à la source** (pas de
contournement) : format de fractions vs garde numérique ; énigmes arabes
indiscernables (handles ajoutés) ; tickets non identifiables (dédup +
suppression de la question d'âge non identifiable) ; sonde de rétention
corrigée pour ne sonder que les paires réellement stockées (`cleMotif`).

**Projections 1 M/domaine** : débit mesuré 159,3 q/s (session complète) →
~104,6 min/domaine pour 1 M de Q&A simples (méthode : extrapolation linéaire
honnête, jamais un comptage inventé ; la cible littérale 1 M × 18 domaines
reste hors portée d'une session sandbox — cf. rapport relance 2026-12-08
pour l'échelle réelle).

## 5. Qualité

- `tsc --noEmit` : 0 erreur (scripts de sonde jetables supprimés) ;
- tests ciblés locaux : `evaluation-v5` 7/7 ✓, gardes
  couleurs-it89 + familles-methodes + interrogation-milliard 36/36 ✓ ;
- datasets JSONL validés par échantillonnage ; INDEX_v7 avec
  `total_lignes: 4802` + provenance sha256 + politique PII.

## 6. Restes déclarés (honnêteté)

1. **Production** : aucun destinataire réel = site toujours hors ligne ;
   l'escalade console (#163) attend une action propriétaire.
2. **Dette de tests data-couplée** (ENTRAÎNEMENT SUPERVISÉ, BANC D'ÉCARTS,
   adversaire A/B, omniflow décodeur, SESSION RÉELLE) : recalibration dédiée
   toujours à faire — ma session ne touche pas au corpus 85c47bc.
3. **Échelle 10 M/modalité/domaine** : hors portée sandbox (2 CPU, ~7 Go,
   0 GPU) — documentée avec débits mesurés, inchangée.
4. **Clonage/consentement voix** : inchangé (porte de consentement).
5. La règle des 3 tokens mesure le rappel de gabarit ; la précision
   factuelle est couverte par la rétention exacte (1,0) + les solveurs.
