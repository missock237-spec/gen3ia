# État des exigences gen3ia — respectées / en cours d'acquisition

*Règle : une exigence est « respectée » uniquement si les sondes strictes la prouvent sur production réelle (matrice exécutée, pas déclarée). Sinon elle est « en cours d'acquisition » avec sa preuve de progression et sa voie de livraison tracées. Mesure de référence : cycle 10 (mode complet, moteur 135M chargé).*

## Exigences respectées — 7/10 (sondes PASS)

| # | Exigence | Preuve |
|---|---|---|
| S1 | Calcul et conversion exacts par outils déterministes | calcul 3,6 kWh + 1500 m fournis par les outils, rendus dans la réponse |
| S2 | Page web réelle (HTML/CSS/JS) | doctype + ≥6 éléments structurants, fichier écrit et cité |
| S5 | GIF animé avec auto-vérification | animation.gif, ≥2 cadres, boucle production → vérification PASS |
| S6 | Graphe PNG déterministe exact | 5 valeurs tracées, ratio non blanc > 0,01, aveu présent |
| S7 | Tableau CSV relu indépendamment | 5 valeurs retrouvées, aveu présent |
| S8 | Image avec texte (affiche typographique) | PNG dégradé + titre multi-ligne, comptage exact de glyphes 14/14 (contrôle anti-OCR) |
| S9 | 3D animée (ombrage par normales) | GIF 24 cadres, 216 facettes == attendu, aveu « PAS photoréaliste » |

## Exigences en cours d'acquisition — 3/10 (échecs stricts assumés, voies verrouillées)

| # | Exigence | État de l'acquisition (preuves) | Voie restante | Bloqueur |
|---|---|---|---|---|
| S3 | Images photoréalistes | diffusion v1-v2 : 106 362 pas, **3,40M images vues** (×2 depuis v1), MSE 0,0371 ; chaîne checkpoint→dataset→reprise VALIDÉE de bout en bout ; grille v2 jugée : bruit sans visages (avoué) | diffusion v3 : CelebA 202k + FFHQ 70k fusionnés, reprise depuis 106k pas, +52k visés ; palier 10M en ~4 sessions ; 64→256px ensuite | **quota GPU Kaggle épuisé** (30h/7j, fenêtre glissante) — kernel v3 prêt à push |
| S4 | Voix naturelle | **vocodeur HiFi-GAN v1 CONVERGI** : 26 457 pas, mel L1 **0,078 < 0,08** (critère atteint), checkpoint 624 Mo ; Tacotron v4 mort à ~75 pas (OOM 10,79 GiB figés — cause documentée) | sonde mémoire MEMPROBE (15 min) → diagnostic exact → fix → session 2 Tacotron → chaîne texte→voix complète | **quota GPU** — sonde prête à push |
| S10 | Vision réelle (COCO 80 classes) | kernel gen3ia-vision-coco v1 écrit, compilé, exigence fixée (top-5 ≥ 0,35 sur val2017, CNN ~10M params from scratch) | session 8h → checkpoint + métriques → re-jugement | **quota GPU** — kernel prêt à push |

## État d'acquisition — cycle 15 (mise à jour)

- **Quota GPU Kaggle REVENU** : sonde mémoire MEMPROBE v5 + diffusion v3 (CelebA+FFHQ, reprise dataset v4 à 107 293 pas) poussés et en file Kaggle au 25/12 soir (file longue : démarrage différé, la file persiste seule). Vision v1 : titre corrigé (slug), re-push dès un slot libre (limite 2 sessions concurrentes).
- Évolution : image 53 421 → 107 293 pas (4 plateformes sans perte), vision CPU 88,51 % val, vocodeur convergi (mel 0,078).

## Contraintes externes assumées

- **Quota GPU Kaggle (30h/7j glissants)** : consommées par diffusion v1-v2, Tacotron v4, vocodeur v1, GPU-validation. Tentative de push au cycle 12 : refusée (« Maximum weekly GPU quota of 30.00 hours reached »). Les heures libèrent la fenêtre au fil des 7 jours ; les trois kernels de la file partent dès le premier quota disponible, dans l'ordre : diffusion v3 (slot 1) + sonde mémoire (slot 2) → Vision v1 (se queue automatiquement).
- **Persistance garantie** : checkpoint diffusion v2 = dataset Kaggle v2 (`ready`) ; poids vocodeur = output kernel COMPLETE ; tout le code = GitHub (branch main).

## Clôture

La clôture reste refusée tant que les 10 exigences ne sont pas PASS (règle durcie). Les 3 exigences neuronales sont en cours d'acquisition avec des preuves mesurables à chaque cycle ; aucune n'est déclarée atteinte sans preuve de sonde.
