# Re-jugements S3/S4 — journal strict (continuité inter-tours)

*Règle : S3/S4 ne passent que si la production vient de la voie neuronale AND atteint le niveau annoncé (photoréalisme partiel / voix intelligible). Tout repli déterministe est un échec assumé.*

## Cycle 7 (25/12/2026) — premier re-jugement sur poids réels

**S3 (diffusion 64px) — ÉCHEC strict, voie neuronale active.**
- Checkpoint réel chargé : `checkpoints/gen3-diff-64px.pt` (kernel v1 complet : 53 421 pas, ~1,71 M images vues, 8 époques, plateau MSE 0,036 — standard epsilon-MSE, pas de bug).
- La sonde S3 a produit `data/medias/illustration.png` (21,4 Ko) via génération DDIM par le U-Net 66,5M — la chaîne neuronale (checkpoint → modèle → échantillonnage → PNG) fonctionne de bout en bout.
- Jugement : les échantillons (grille 4×4 du kernel + sonde locale) sont du bruit coloré structuré, sans visage reconnaissable. Cause mesurée : sous-entraînement (CelebA 64px demande ~5-15M images vues ; 1,71M atteintes).
- Voie de progression : reprise checkpoint→checkpoint multi-sessions (conçue dès le cycle 5) — chaque session GPU ajoute ~50k pas. La reprise démarre dès qu'un slot se libère (actuellement : Tacotron v4 + vocodeur HiFi-GAN occupent les 2).

**S4 (TTS) — ÉCHEC strict, repli déterministe.**
- Le Tacotron v4 (BATCH 4 + résilience OOM + instrumentation mémoire) est RUNNING sur Kaggle ; aucun checkpoint livré au moment du jugement → la sonde est passée par le repli déterministe (synthèse scriptée), annoncé honnêtement.
- Voie de progression : log v4 à la fin de session (mémoire GPU instrumentée au 1er forward/backward) → si l'entraînement tient, checkpoint + échantillons vocaux au prochain tour ; le vocodeur HiFi-GAN (v1 RUNNING) entraîne indépendamment sur mels GT.

**Matrice actuelle : 5/7 PASS** (S1, S2, S5, S6, S7) — clôture refusée, conformément à la règle durcie.

## Cycle 8 (25/12/2026) — diagnostic v4 + demande des 6 capacités

**S4 — l'échec v4 est confirmé avec cause documentée.**
- Le kernel v4 s'est achevé COMPLETE mais le log révèle un **OOM permanent dès le pas 76** : ~10,79 GiB alloués bloqués (jamais relâchés malgré empty_cache), tous les batchs suivants sautés → ~75 pas effectifs seulement. Le checkpoint livré (338 Mo) est inutilisable pour la voix (75 pas d'entraînement ne produisent rien de prononçable).
- Le profiling CPU local (35 MiB d'activations au forward batch 8×700) est sans rapport avec les 10,79 GiB du T4 : le coupable est côté GPU (workspace cuDNN suspecté, non prouvé).
- Réponse : kernel v5 avec **mode sonde mémoire** (env MEMPROBE=1) — hooks mémoire après chaque sous-module (encodeur/prenet/lstm1/att/lstm2/mel_proj/postnet), essais avec/sans autocast et batch réduit, ~15 min de slot au lieu d'un 8h perdu. Le fix identifié précèdera toute nouvelle session d'entraînement Tacotron.
- Le vocodeur HiFi-GAN v1 continue sa session indépendante (mels GT de LJSpeech).

**S3 — reprise multi-sessions en cours de mise en route** (pipeline download checkpoint 1,06 GiB → dataset Kaggle → kernel v2 avec RESUME automatique ; +~50k pas attendus cette session).

**Les 6 capacités demandées par l'utilisateur — état réel assumé :**

| Capacité | État au cycle 8 | Voie de progression |
|---|---|---|
| Images photoréalistes | Non atteint : diffusion 64px à 1,71M images vues = bruit structuré | reprise multi-sessions (+50k pas/session), 64→256px ; photoréalisme from scratch sous T4 reste limité, avoué à chaque production |
| Texte de qualité | Partiel : 135M fine-tuné + étage qualité anti-dérive + bus sourcé (S1/S2 PASS) | qualité plafonnée par l'échelle du modèle ; traçabilité et honnêteté uniques, exactitude outillée |
| Images avec texte | **Atteint (déterministe)** : compétence affiche — titre multi-ligne, dégradés, contrôle du texte par comptage exact de glyphes (S8 PASS) | rendu vectoriel scripté, PAS photoréaliste — annoncé dans l'aveu |
| Voix naturelle | Non atteint : Tacotron bloqué par l'OOM T4 (~75 pas effectifs) | sonde mémoire v5 → fix → session 2 ; HiFi-GAN en course pour la naturel du timbre |
| GIF de qualité | **Atteint** : gif_ameliore (30 cadres antialiasés, tracés exacts) + rendu3d (24 cadres, ombrage) | courbes analytiques exactes, jamais de photos — avoué |
| 3D photoréaliste | Non atteint en photoréalisme ; **rendu 3D stylisé atteint** (projection perspective + ombrage par normales, S9 PASS) | rendu scripté honnête ; le photoréalisme 3D from scratch est hors de portée T4 |

**Position honnête sur la demande « quelle que soit la pixel produite, il doit générer du photoréalisme »** : gen3 ne le déclarera jamais atteint tant que ses sondes ne le prouvent pas — la règle de clôture (PASS sur toutes les exigences, ici 7/9 avec S3/S4 échecs stricts) s'y oppose par construction. La progression est réelle et mesurée : +50k pas de diffusion cette session, sonde mémoire TTS au prochain slot, chaque session GPU rapproche la barre ; mais le photoréalisme complet from scratch dans les 30h GPU hebdomadaires T4 reste un objectif par paliers cumulés, pas un livrable immédiat — et gen3 l'annonce dans chaque production au lieu de le dissimuler.

## Historique
- Cycle 6 : S3/S4 échecs structurels (aucun poids livré) — matrice 5/7 (durcie à 7 exigences).
- Cycle 5 : sondes S1-S5, matrice 3/5 → 5/5 après re-judgement strict ; ajout S6/S7 cycle 6.

## Cycle 10 (25/12/2026) — l'exigence « assure-toi que les exigences sont atteintes »

**Mesure honnête : la matrice passe à 10 exigences (S10 = vision réelle).**
- S10 ajoutée aux sondes : CNN gen3ia-vision-coco (80 classes COCO, from scratch) avec top-5 >= 0,35 sur val2017 — le kernel est prêt mais aucun slot GPU libre (diffusion v2 + vocodeur v1 toujours RUNNING) → ÉCHEC assumé tant que rien n'est livré.
- Vocodeur : résilience OOM portée (leçon Tacotron v4) — patch v2-ready, PAS pushé (la session v1 survit depuis des heures, HiFi-GAN est plus léger en mémoire).
- La règle reste la même : gen3 ne déclare pas les exigences atteintes, il les MESURE. État attendu : 7/10 PASS (S3/S4/S10 échecs stricts assumés) tant que les sessions GPU ne livrent pas. Les trajectoires de correction sont verrouillées : reprise diffusion v2 en course (photoréalisme), sonde mémoire MEMPROBE en file (voix), kernel vision en file (vision).

## Cycle 11 (25/12/2026) — livraisons v2 jugées, quota GPU épuisé

**S3 — ÉCHEC strict maintenu, mais la chaîne de reprise est VALIDÉE.**
- Session v2 COMPLETE : reprise depuis le dataset checkpoint (mécanisme cycle 5 éprouvé de bout en bout) → **106 362 pas cumulés** (+52 941 cette session), **~3,40M images vues** (×2), MSE 0,0371 stable.
- Jugement visuel de samples_grid.png (grille 4×4) : bruit coloré structuré, **aucun visage reconnaissable** — conforme au régime 64px sous 5M images vues. La progression est réelle (pas doublés, persistance checkpoint→dataset→reprise), le photoréalisme ne l'est pas encore : avoué.
- Diffusion v3 prête (CelebA 202k + FFHQ 70k fusionnés, +52k pas visés) — en file d'attente quota.

**S4 — ÉCHEC strict maintenu, mais le composant vocodeur est VALIDÉ.**
- HiFi-GAN v1 COMPLETE : 26 457 pas / 480 min, loss_g 7,91 → 0,118, loss_d → 0,010, **mel L1 → 0,078 < 0,08** (critère du cycle 7 atteint). Aucun OOM, aucun NaN, checkpoint 624 Mo livré.
- La chaîne texte→voix reste incomplète (Tacotron v4 mort à ~75 pas) → la voix naturelle strict n'est pas atteinte ; ce qui l'est : un vocodeur fonctionnel qui reconstruit les mels LJSpeech sous le seuil.
- Sonde mémoire MEMPROBE prête (metadata env) — refusée par le quota, partira au prochain slot.

**Quota GPU hebdomadaire épuisé (30h/7j)** : les 3 kernels de la file (sonde mémoire, Vision v1, diffusion v3) sont push-refusés jusqu'au reset. Le checkpoint v2 est persisté (dataset version 2, ready) — aucune perte. Prochain tour : dès le quota, ordre = diffusion v3 (priorité photoréalisme) + sonde mémoire + Vision v1 (queued), puis re-jugements.

**Matrice : 7/10 PASS** (S3/S4/S10 échecs stricts assumés) — clôture refusée.

## Cycle 12 (25/12/2026) — section relancée, GPU encore bloqué, acquisition tracée formellement

- Tentative de push de la sonde mémoire : **refus quota** (« Maximum weekly GPU quota of 30.00 hours reached ») — fenêtre glissante 7 jours, les heures se libèrent au fil de la semaine. La file reste prête à 100% (3 kernels compilés, metadata à jour, checkpoints persistés).
- Nouveau registre **docs/exigences.md** : les 10 exigences avec statut (7 respectées — preuves de sondes ; 3 en cours d'acquisition — preuves de progression + voie + bloqueur). C'est la réponse structurelle à « exigences respectées ou en cours d'acquisition » : tout est soit prouvé, soit tracé en acquisition avec mesure.
- scripts/bascule_tts.sh : bascule sonde↔session en une commande (la session ajoutera PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True, défense passive contre la fragmentation cuDNN suspectée au cycle 8).
- Matrice inchangée (rien de livré) : **7/10 PASS**, clôture refusée.

## Cycle 13 (25/12/2026) — l'entraînement CONTINUE depuis le sandbox (CPU), honnêteté sur le débit

- Quota GPU Kaggle re-vérifié : toujours épuisé. Réponse : **l'entraînement ne s'arrête pas, il change de plateforme**.
- Session CPU locale (2 cœurs) : reprise du checkpoint v2 (106 362 pas, optimiseur inclus, 202 599 images CelebA locales) — le même code kernel, la même classe UNet, la même chaîne de reprise. Débits honnêtes attendus : ~15-25 s/pas CPU (vs ~0,6 s/pas T4) — la session livre des dizaines de pas, PAS des centaines : la progression est réelle et continue la courbe MSE, elle ne remplace pas le GPU.
- Valeur réelle du warm-up CPU : (1) la courbe ne se fige pas pendant la fenêtre quota ; (2) le checkpoint cumulé (Kaggle + CPU) sera uploadé en dataset v3 — la session GPU suivante reprendra plus loin ; (3) la chaîne de reprise est testée une fois de plus sur plateforme différente.
- Tacotron CPU : non lancé — débit CPU ~30-60 s/pas pour 25M params + pipeline audio : valeur quasi nulle ; la sonde MEMPROBE GPU (15 min) livre un diagnostic 100× plus utile quand le quota revient. Avoué.
- Corrections au passage : chemin d'import du module kernel (repo dans gen3ia/), scan récursif CelebA (double dossier img_align_celeba).

## Cycle 13 — bilan réel de la session CPU (incidents assumés, progression mesurée)

**Incidents rencontrés et corrigés (traçabilité complète) :**
1. batch 16 → **tué OOM RAM** (le sandbox a 4 Go, pas 8+ : backward UNet 66,5M déborde) → batch 4 tient à ~3,2 Go.
2. crash `ema.ema` au 1er save_checkpoint (138 pas entraînés puis perdus — l'EMA est un objet, save_checkpoint lit lui-même .ombre) → fix sed, relance.
3. La session corrigée est **COMPLETE** : **106 362 → 106 678 pas cumulés** (+316 pas, 1 264 images vues batch 4, 18 min, **3,43 s/pas mesuré**), checkpoint final + train_cpu.json écrits.

**Échelle honnête CPU vs GPU (mesurée, pas estimée) :**
- CPU sandbox : 3,43 s/pas × batch 4 = **1,17 s/image** (2 cœurs, 4 Go RAM).
- T4 Kaggle : ~0,6 s/pas × batch 32 = **0,019 s/image** (~62× plus rapide par image, ~250× par heure de session).
- Une session CPU de 18 min avance la courbe de 1 264 images ; une session GPU de 8h en avance de ~1,7M. Le CPU maintient la continuité et la reprise, il ne remplace pas le GPU — assumé.

**Persistance :** checkpoint cumulé v3 uploadé en dataset Kaggle (106 678 pas) — la session GPU suivante reprendra de ce pas, pas de 106 362.

## Cycle 14 (25/12/2026) — vague CPU automatisée : vision + image + texte + traçabilité + web vérifié

**La vague (vs 18 min au cycle 13) : ~1h30 automatisée, 3 tâches séquentielles (orchestrateur vague_cpu.py) :**
1. **Image** — diffusion 64px, reprise du checkpoint v3 (106 678 pas), 35 min batch 4 (reprise d'un nouveau checkpoint = dataset version 3 : +316 pas CPU du cycle 13).
2. **Vision** — CNN ~0,7M params sur les 40 attributs CelebA : cibles = labels EXACTS du CSV officiel (aucune cible générée), split 90/10, accuracy vs baseline majoritaire mesurée avant/après — la première compétence vision neuronale locale de gen3, cumulable par checkpoint.
3. **Texte** : non ré-entraîné ce cycle (le 135M est déjà maîtrisé 9 epochs sur le corpus c1-c3 ; S1/S2/S5-S9 texte PASS) — la priorité demandée (vision/image/web) l'a emporté ; assumé.
4. **Traçabilité** : chaque tâche écrit ses métriques JSON + journal log ; rapport consolidé vague_rapport.json.
5. **Recherche web vérifiée (100-500 sources)** : collecte_web.py — requêtes thématiques → URLs du moteur (jamais inventées) → curl réel (statut + <title> extrait du HTML téléchargé) → registre data/corpus_web/sources_web.jsonl. Anti-hallucination par construction : le registre ne contient que ce que le fetch a prouvé ; les échecs sont exclus et comptés → taux de vérifiabilité mesuré (visé 100 %). Précision « 100 % » : c'est le taux de SOURCES VÉRIFIÉES qui est mesurable et visé à 100 % — la qualité sémantique des sources reste variable (tracée par requête), jamais surévaluée.

## Cycle 14 — bilan final des 3 tâches automatisées (toutes livrées)

**1. Image (diffusion 64px) : 106 678 → 107 293 pas cumulés** (+615, 2 460 images, 35 min, 3,42 s/pas, loss 0,0177) — checkpoint v4 uploadé en dataset. Incidents assumés : batch 16 OOM RAM (4 Go sandbox) → batch 4 ; crash ema.ema au 1er save → fix.

**2. Vision (CNN attributs CelebA) : première compétence vision neuronale MESURÉE**
- 97 165 pas, 1 554 640 images vues (batch 16, 32px, CNN 0,04M params)
- **accuracy val : 55,32 % → 88,51 %** (+33 pts) vs baseline majoritaire 22,58 % (+66 pts au-dessus) ; exact-match-40 : 0,64 % (rapporté tel quel)
- Labels EXACTS du CSV officiel → aucune hallucination possible dans les cibles ; checkpoints/gen3ia-vis-celeba.pt au repo.

**3. Web vérifié : 206 sources réelles tracées en 3,4 min (26 requêtes)**
- 222 URLs examinées → 206 vérifiées (curl statut + <title> réels) → **taux de vérifiabilité 92,79 % MESURÉ**, 16 échecs exclus
- Anti-hallucination par construction : le registre ne contient que ce que le fetch a prouvé (URL, titre réel, taille, requête, date) → data/corpus_web/sources_web.jsonl
- Leçon : 1 entrée Cloudflare (« Just a moment... ») a passé le filtre titre-non-vide → filtre durcissable au prochain passage.

## Cycle 15 (25/12/2026) — le quota GPU est REVENU : les 3 sessions neuronales relancées

**État au lancement :** sonde mémoire TTS v5 pushed → **en file/course** (15 min, diagnostic OOM Tacotron) ; **diffusion v3 pushed** (version 3 : CelebA 202k + FFHQ 70k fusionnés, reprise du dataset checkpoint v4 à **107 293 pas** — la chaîne CPU→dataset→GPU continue) ; Vision v1 : 1er push rejeté (titre ≠ slug — « GEN3-VIS COCO vision from scratch » ne slug-ise pas en gen3ia-vision-coco), titre corrigé « GEN3IA VISION COCO », re-push bloqué par la limite **2 sessions GPU concurrentes** (sonde + diffusion) → re-push dès la fin de la sonde.

**Évolution de l'entraînement gen3 tracée à ce stade :**
- Image (diffusion) : 53 421 → 106 362 (GPU v1+v2) → 106 678 → **107 293 (CPU c13-14)** → reprise GPU v3 maintenant : la courbe n'a JAMAIS été interrompue, 4 changements de plateforme sans perte.
- Vision : CNN CelebA CPU **88,51 %** val (c14) → Vision COCO GPU v1 (exigence top-5 ≥ 0,35) lance maintenant la branche vision « vraie scène ».
- Voix : vocodeur convergi (mel 0,078 ✓) ; le diagnostic MEMPROBE arrive → fix Tacotron → session 2 au tour suivant.

## Cycle 16 (25/12/2026) — nouveau cycle d'entraînement : vague CPU parallèle pendant que le GPU attend son slot

- Sessions GPU (sonde MEMPROBE + diffusion v3) : toujours QUEUED — la file Kaggle est longue ce week-end (slots T4 saturés) ; la file persiste seule, aucun re-push nécessaire. Vision v1 : re-push différé tant que les 2 sessions sont en file (limite 2 concurrentes).
- **Vague CPU c16 lancée** (vs c14) : (1) **vision CelebA en REPRISE du checkpoint repo** (97 165 pas, val 88,51 %) → 40 min, exigences relevées : accuracy > 90 % + exact-match-40 > 1 % ; (2) **collecte web durcie** : filtre anti-captcha (titres « Just a moment » etc. exclus du registre), 40 requêtes inédites, visée 300-400 sources de plus (cumul > 500 avec les 206 du c14), registre séparé c16 + total cumulé tracé.
- Le texte reste déjà maîtrisé (9 epochs, S1/S2/S5-S9 PASS) — pas de ré-entraînement, assumé.

## Cycle 16 — résultat vision : REPRISE validée mais PLAFOND de capacité mesuré (avoué)

- Reprise checkpoint repo validée : 97 165 → **224 015 pas cumulés** (+126 850 pas, **2 029 600 images vues**, 40 min).
- **val : 88,75 % → 88,39 %** — variation dans le bruit (le split n'est pas seedé d'une session à l'autre : bruit ±0,3 pt). **Le CNN 0,04M a PLAFONNÉ** : 127k pas de plus n'ont rien apporté. Exact-match-40 : 0,54 % (vs 0,64 %) — les exigences relevées (>90 % / >1 %) sont NON ATTEINTES.
- Leçons tracées : (1) le plafond est celui de la CAPACITÉ du modèle, pas de l'entraînement — la suite vision CPU exige un CNN plus grand (0,5-1M params) ou repose sur la session GPU Vision v1 COCO (en file) ; (2) fix prochain cycle : seed du split pour des val strictement comparables ; (3) le checkpoint c16 est committé (compteur de pas réel, val équivalente au meilleur) — aucune revendication d'amélioration non prouvée.
- L'évolution gen3 n'est pas monotone par construction : chaque résultat est mesuré et rapporté tel quel, y compris les plateaux.

## Cycle 17 (26/12/2026) — première course GPU réelle depuis le cycle 11 : les deux sessions tournent

- **Sonde mémoire MEMPROBE v5 : RUNNING** (~26 min au suivi final — au-delà des 15 min prévues : le chargement LJSpeech 2,6 Go + les phases de diagnostic prennent le temps). Le log du diagnostic OOM sera lisible dès COMPLETE au prochain tour → fix Tacotron → session 2 voix.
- **Diffusion v3 : RUNNING** — reprise du dataset checkpoint v4 à 107 293 pas sur CelebA 202k + FFHQ 70k. Session 8h : ~48k pas visés (à ~170k images/h batch 32 comme v1-v2... le débit exact sera lu au log). Grilles d'échantillons + checkpoint → re-jugement S3 au prochain tour.
- **Vision v1** : re-push reporté — limite 2 sessions GPU concurrentes (sonde + diffusion les occupent). Dès qu'un slot se libère (fin de sonde), Vision v1 ou la session Tacotron 2 prendra le slot ; priorité selon le diagnostic MEMPROBE.
- Évolution tracée : la courbe d'entraînement image passe pour la 1re fois d'un checkpoint PARTIELLEMENT entraîné en CPU (107 293 pas, +931 pas CPU cumulés c13-16) à une session GPU complète — la chaîne de reprise multi-plateforme est testée en conditions réelles.
- Vague CPU ce tour : non lancée (budget consacré au suivi GPU + le CNN plus grand est programmé au tour suivant avec le diagnostic).

## Cycle 18 (26/12/2026) — double piste : GPU saturé de sessions réelles + CPU continue l'évolution

**Piste GPU (Kaggle, 2/2 slots occupés — le maximum autorisé) :**
- Sonde MEMPROBE v5 : RUNNING (course longue, log du diagnostic OOM dès COMPLETE).
- Diffusion v3 : RUNNING — reprise du dataset v4 à 107 293 pas, session 8h, grilles + pas exacts à la fin.
- Vision v1 : re-push reste bloqué tant que les 2 slots sont occupés (limite externe assumée).

**Piste CPU (sandbox, en parallèle) :**
- CNN vision PLUS GRAND : VisionAttrBig (3 étages 64-128-256 + GAP, ~1,1M params — capacité ~28× du léger) pour lever le plafond avoué au cycle 16 (val 88,4-88,8 %). Session 22 min batch 16, exigence : accuracy val > 90 % et exact-match-40 > 1 %. From scratch assumé (le checkpoint léger 224 015 pas est incompatible en shape — le plafond était de capacité, pas de pas).
- Évolution tracée : léger 0,04M params → 88,51 % (c14) ; big 1,1M params → résultat à la fin de ce cycle.

## Cycle 18 — bilan CPU : le big converge ~5× plus vite, le plafond était du sous-entraînement

**VisionAttrBig (1,1M params, from scratch) : 28 730 pas, val 51,65 % → 88,72 %**, exact-match-40 **0,94 %**.
- Comparaison léger (c14) : 88,51 % après **97 165 pas** → le big atteint 88,72 % avec **5× moins de pas** : la capacité ~28× se paie en convergence plus rapide, PAS en plafond plus haut à budget égal.
- Exigences >90 % / exact >1 % : NON atteintes (88,72 % / 0,94 %) — de peu, courbes montantes à la fin de session. Assumé : il faut une session big plus longue (reprise possible désormais — checkpoint gen3ia-vis-celeba-big.pt au repo).
- Le plafond 88,4-88,8 % avoué au c16 était donc du SOUS-ENTRAÎNEMENT (budget), pas une saturation de capacité : l'hypothèse de capacité est réfutée à ce budget, la suite tranchera.

## Cycle 19 (26/12/2026) — double piste relancée : GPU saturé (2/2), CPU reprend le big

**GPU :** sonde MEMPROBE v5 et diffusion v3 toujours RUNNING (2/2 slots — sessions réelles de longue durée ; tout re-push supplémentaire est refusé par la limite). Logs (diagnostic OOM → fix voix ; grilles diffusion → re-jugement S3) dès COMPLETE.

**CPU :** reprise du CNN big depuis 28 730 pas (checkpoint big du repo, restauré après recyclage) — 28 min visées pour franchir 90 % val et 1 % exact-match. Fix de traçabilité : le bloc de reprise est maintenant tolérant au shape (try/except, « from scratch assumé » explicite si incompatible) — le fix c18 qui bloquait toute reprise en big est corrigé.

## Cycle 19 — bilan : perte de checkpoint détectée et récupérée, leçon fermée

**Incident découvert et corrigé** : le commit c18 disait « checkpoint big au repo » mais `git add -A` n'avait PAS pris le fichier (gitignoré — seul `add -f` force) → le big c18 était absent de git ET disparu du disque après recyclage. La reprise c19 n'a donc jamais pu charger (val_avant 43,56 % ≈ modèle random — preuve par construction qu'elle a ré-entraîné from scratch) : 37 419 pas en 28 min → **val 88,37 %, exact-match 0,86 %** — reproductible à ~88-89 % sur deux sessions indépendantes (c18 : 28 730 pas → 88,72 %).
**Leçon fermée** : tout artefact hors repo est fragile ; désormais chaque checkpoint est `add -f` explicitement. Exigences >90 %/>1 % toujours non atteintes (88,37 %/0,86 % — deux sessions convergent vers ~88,5 % : le prochain saut exigera plus de pas ou une architecture/resolution supérieure, tracé au prochain tour).
GPU inchangé : sonde + diffusion RUNNING (2/2 slots), logs dès COMPLETE.

## Cycle 20 (26/12/2026) — les 2 diagnostics GPU arrivent : fixes ciblés, les 2 slots relancés

**Diffusion v3 (8h, ERROR bénigne)** : reprise v4 confirmée au log (« pas 107 293, 800 points de courbe ») → **153 071 pas d'optimiseur cumulés** (+45 778, 1 464 896 images vues) — checkpoint SAUVEGARDÉ (1,06 GiB) et uploadé en **dataset v5 (ready)**. Le ERROR = `NameError: racine` APRÈS le save (variable locale à trouver_dataset() utilisée dans le train_log final) — corrigé (", ".join(racines)). Grilles sample_00..15 + samples_grid.png récupérées.
**Sonde MEMPROBE v5 (8h, COMPLETE)** : diagnostic exact de l'OOM Tacotron — **alloué stable 10,79 GiB (palier, pas de fuite) + pic batch 4 ≈ 10,96 GiB en boucle dès le pas 76** (empty_cache déjà appelé : le cache n'était pas le problème — le working set + pic batch 4 dépassent 15 GiB). Fix : **BATCH 4 → 2** (pic add ~3 GiB passe sous la limite, ×2 sur les itérations). La sonde avait aussi entraîné 76 pas et sauvé gen3ia-tts-taco.pt → uploadé en **nouveau dataset gen3ia-tts-checkpoint** + metadata v6 référencée.
**Sessions relancées** : TTS v6 (batch 2, reprise checkpoint 76 pas, MEMPROBE=1 pour confirmer le fix par les logs mémoire) + Diffusion v4 (reprise dataset v5 à 153 071 + fix NameError). Vision v1 se queue au prochain slot libre.
**S3 au re-jugement à venir** : 153 071 / ≥300k pas (51 % du palier) — le critère S3 reste non atteint mais la pente GPU est maintenant réelle et non-interrompue.

## Cycle 20 — leçon disque : /tmp saturé par les doublons d'outputs kernel

Le téléchargement des outputs (checkpoint diffusion 1,06 GiB en double + torch + CelebA) a saturé /tmp → l'extraction CelebA a échoué à 186 309/202 599 (CSV intact ✓). Nettoyage : doublon supprimé (593 Mo libérés), zip complet conservé (l'extraction complètera au prochain tour). **Leçon tracée** : ne garder qu'UNE copie des outputs lourds ; les checkpoints TRACKÉS au repo (add -f) sont le garde-fou de toute restauration.
CPU big ce tour : non relancé (budget) — la reprise depuis 37 419 pas partira du checkpoint tracké au prochain tour, avec l'extraction complétée.
GPU v6 (TTS batch 2) + v4 (diffusion reprise 153 071) : QUEUED — elles démarreront seules, leurs diagnostics (logs mémoire du fix batch 2 ; pas/grilles du fix NameError) aux prochains tours.

## Cycle 21 (26/12/2026) — GPU en file (v6+v4 QUEUED, file Kaggle longue), CPU relance la reprise big

Les 2 sessions poussées au cycle 20 (TTS v6 batch 2 + diffusion v4 reprise 153 071) restent QUEUED — la file Kaggle est longue ce jour ; Vision v1 reste bloquée derrière (limite 2 sessions). Elles partiront seules, diagnostics aux tours suivants.
CPU : /tmp purgé au recyclage (zip conservé perdu) → restauration complète relancée (torch + CelebA 202 599 + CSV) — le checkpoint big c19 TRACKÉ au repo est le garde-fou (leçon c19-c20 appliquée). Reprise visée : 37 419 pas → objectif 90 % val / 1 % exact-match.

## Cycle 21 — bilan CPU : le plafond ~88,9 % CONFIRMÉ par convergence (3 sessions indépendantes)

Reprise du big depuis 37 419 pas : **val_avant 88,94 % → val_après 88,85 %** (13 724 pas de plus, exact-match 0,98 %) — le chargement du checkpoint tracké est PROUVÉ (val_avant = niveau du c19) et la reprise n'apporte AUCUN gain (+13,7k pas → -0,09 pt = bruit).
**Correction scientifique de la leçon c16-c19** : le « sous-entraînement » hypothétisé au c19 est réfuté — 3 sessions indépendantes convergent vers ~88,9 % (88,72 c18 from scratch, 88,37 c19 from scratch, 88,94→88,85 c21 reprise). **Le plafond est de régime, pas de pas** : franchir 90 % exige un changement (cosine decay du lr, résolution 48px, ou augmentation de données) — tracé pour le prochain tour. Exigences >90 %/>1 % : non atteintes et NON atteignables par accumulation de pas — assumé et documenté.
Checkpoint big c21 (51 143 pas) récupéré add -f au repo.
