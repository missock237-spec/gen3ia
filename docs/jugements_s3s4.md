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

## Historique
- Cycle 6 : S3/S4 échecs structurels (aucun poids livré) — matrice 5/7 (durcie à 7 exigences).
- Cycle 5 : sondes S1-S5, matrice 3/5 → 5/5 après re-judgement strict ; ajout S6/S7 cycle 6.
