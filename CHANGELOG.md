# Changelog

## 2026-12-15 — it.169 : génération de sites web/apps (dataset sites_web) + amélioration performance des modules

- **Dataset sites_web** : `datasets/sites_web/` (MANIFEST + train.jsonl 336 exemples + sample 200) — 14 archétypes (vitrine, portfolio, restaurant, immobilier, clinique, école, agence, blog, boutique, rendez-vous, contact, liste, tableau de bord, notes) × 8 industries avec tokens de design par secteur, sections canoniques et rôles, exigences responsive/a11y/perf/SEO. Générateur : `scripts/gen3/dataset-sites-web.py` (graine 42, déterministe).
- **Générateur de sites étendu** : `lib/gen3/generateur-sites.ts` 6 → 14 familles TSX complètes + design systems par industrie + `genererSiteHtmlComplet()` — export d'un SITE WEB AUTONOME (un seul fichier HTML : responsive viewport/clamp, dark mode prefers-color-scheme, SEO title/description/Open Graph, a11y landmarks + lien d'évitement, scripts inline sans eval ni gestionnaires d'attribut). Déterminisme octet-pour-octet conservé, échappement HTML complet (echapperHtml).
- **Page publique /sites** : formulaire (archétype, industrie, nom, description) → aperçu live en iframe sandboxée + téléchargement HTML/TSX ; lien croisé depuis /code.
- **Performance — moteur-vision** : MODE EXPRESS `POST /generer {"rapide": true}` — pas=1, un seul essai, sans Real-ESRGAN (~900 Mo, minutes), sans profondeur ni veto CLIP → aperçu interactif < 3 min au lieu de > 10 min sur le VPS 2 Go ; le mode qualité reste le défaut. /sante documente les deux modes.
- **Performance — cache unifié** : `lib/perf/cache-memoire.ts` — LRU+TTL isomorphe avec empreintes de variante et statistiques mesurées (coups/ratés/évictions/taux de réussite), registre global borné pour le monitoring (/api/perf).
- **Garde 48ᵉ étendue** : 14 familles verrouillées (déterminisme, couverture, sanitisation, options conditionnelles, honnêteté) + 6 tests de l'export HTML (déterminisme, doctype/viewport/clamp/lang, scripts sûrs, échappement d'injection, tokens par industrie, repli honnête).
- Preuve locale : 14/14 familles TSX validées (export, identifiant dérivé, aucun `${`), 14/14 exports HTML validés (doctype, viewport, clamp, scripts sûrs), échappement d'injection mesuré, déterminisme mesuré, règle localStorage mesurée sur 14 familles.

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
