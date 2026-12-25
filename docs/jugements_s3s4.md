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
