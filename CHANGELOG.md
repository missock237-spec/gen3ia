# Changelog

## 2027-01-01 — charte qualité média (références propriétaire) + valideur média

- **Charte qualité & style média** : `docs/charte-qualite-media.md` — dérivée des 4 fichiers de référence fournis par le propriétaire (2 images photoréalistes PNG, 1 vidéo verticale H.264 704×1280@24fps 8 s, 1 voix off WAV 24 kHz mono 57 s mean −19,1 dB ≈ 167 mots/min). Codifie les exigences minimales de toute sortie média gen3ia : images ≥ 1199 px photoréalistes lumière naturelle/golden hour ; vidéo verticale 9:16 ≥ 24 fps avec piste audio obligatoire, réalisme smartphone haut de gamme ; voix off FR ≥ 24 kHz, mean −25…−12 dB sans clipping, débit 150–190 mots/min, ton pédagogique direct avec CTA final. Les fichiers de référence (visages réels) restent hors dépôt ; seules leurs mesures sont codifiées.
- **Valideur média automatisé** : `scripts/charte/valideur-media.py` + source de vérité `scripts/charte/charte-media.json` — vérifie formats, résolutions, ratios, fps, durées, codecs, échantillonnage et loudness de tout fichier image/vidéo/audio (code 0 = conforme, bloquant dans un pipeline). Preuve d'exécution : les 4 fichiers de référence passent 4/4 CONFORME — la charte accepte exactement la qualité demandée.
- **Module de style pour les moteurs** : `lib/media/charte-style.ts` — `directivesImagePourPrompt()` / `directivesVideoPourPrompt()` (fragments de réalisme à concaténer aux prompts : scene-spec → professeurImage, video-worker), `ciblesVoixOff()` (prosodie cible ~167 mots/min, mean −19 dB, ton pédagogique), `grilleAcceptationVisuelle()` (critères de style non automatisables, revue humaine), `chargerCharteMedia()` lit la même source de vérité JSON que le valideur Python (repli sur défauts synchronisés, jamais d'invention).
- **Alignement collecte** : sujets vision priorisés vers portraits/scènes de vie, architecture résidentielle moderne, environnements tropicaux ; cible prosodique audio ≈ 167 mots/min ; contenus éducatifs actionnables priorisés côté texte.

## 2026-12-15 — it.169 : génération de sites web/apps (dataset sites_web) + amélioration performance des modules

- **Dataset sites_web** : `datasets/sites_web/` (MANIFEST + train.jsonl 336 exemples + sample 200) — 14 archétypes (vitrine, portfolio, restaurant, immobilier, clinique, école, agence, blog, boutique, rendez-vous, contact, liste, tableau de bord, notes) × 8 industries avec tokens de design par secteur, sections canoniques et rôles, exigences responsive/a11y/perf/SEO. Générateur : `scripts/gen3/dataset-sites-web.py` (graine 42, déterministe).
- **Générateur de sites étendu** : `lib/gen3/generateur-sites.ts` 6 → 14 familles TSX complètes + design systems par industrie + `genererSiteHtmlComplet()` — export d'un SITE WEB AUTONOME (un seul fichier HTML : responsive viewport/clamp, dark mode prefers-color-scheme, SEO title/description/Open Graph, a11y landmarks + lien d'évitement, scripts inline sans eval ni gestionnaires d'attribut). Déterminisme octet-pour-octet conservé, échappement HTML complet (echapperHtml).
- **Page publique /sites** : formulaire (archétype, industrie, nom, description) → aperçu live en iframe sandboxée + téléchargement HTML/TSX ; lien croisé depuis /code.
- **Performance — moteur-vision** : MODE EXPRESS `POST /generer {"rapide": true}` — pas=1, un seul essai, sans Real-ESRGAN (~900 Mo, minutes), sans profondeur ni veto CLIP → aperçu interactif < 3 min au lieu de > 10 min sur le VPS 2 Go ; le mode qualité reste le défaut. /sante documente les deux modes.
- **Performance — cache unifié** : `lib/perf/cache-memoire.ts` — LRU+TTL isomorphe avec empreintes de variante et statistiques mesurées (coups/ratés/évictions/taux de réussite), registre global borné pour le monitoring (/api/perf).
- **Garde 48ᵉ étendue** : 14 familles verrouillées (déterminisme, couverture, sanitisation, options conditionnelles, honnêteté) + 6 tests de l'export HTML (déterminisme, doctype/viewport/clamp/lang, scripts sûrs, échappement d'injection, tokens par industrie, repli honnête).
- Preuve locale : 14/14 familles TSX validées (export, identifiant dérivé, aucun `${`), 14/14 exports HTML validés (doctype, viewport, clamp, scripts sûrs), échappement d'injection mesuré, déterminisme mesuré, règle localStorage mesurée sur 14 familles.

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
