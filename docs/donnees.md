# Registre des données gen3ia — image, audio, vision (continuité inter-tours)

*Règle : chaque source est tracée (slug Kaggle réel, taille, licence, rôle, statut). Le compteur utile = éléments vus cumulés à l'entraînement, pas éléments stockés. Aucune annonce commerciale tant que toutes les exigences ne sont pas PASS et les licences propres.*

## 1. Sources réelles disponibles (slugs Kaggle vérifiés ce cycle)

| Source | Slug | Taille | Licence | Rôle | Statut |
|---|---|---|---|---|---|
| CelebA (202 599 visages 178px) | `jessicali9530/celeba-dataset` | 1,4 Go | **recherche non commerciale** | diffusion visages | monté (v1, v2) ✓ |
| FFHQ (70k visages HQ 1024px) | `arnaud58/flickrfaceshq-dataset-ffhq` | 20,9 Go | CC BY-NC 2.0 | diffusion visages qualité | monté sur v3-ready (code fusion multi-racines ≥10k) |
| COCO 2017 (330k images, 80 classes, captions) | `awsaf49/coco-2017-dataset` | 26,9 Go | CC BY 4.0 (annotations) | **vision** (classification multi-label) | kernel gen3ia-vision-coco v1 prêt (file d'attente slot) |
| LJSpeech (13 100 énoncés, 24 h) | `mathurinache/the-lj-speech-dataset` | 2,6 Go | CC BY 4.0 | TTS + vocodeur | monté ✓ (Tacotron + HiFi-GAN) |
| LibriSpeech clean (100 h, 285k énoncés) | `victorling/librispeech-clean` | 30,1 Go | CC BY 4.0 | TTS multi-voix (planifié) | identifié, non monté |
| Common Voice (~1 500 h multilocuteurs) | `mozillaorg/common-voice` | 12,9 Go | **CC0** | TTS multi-voix commercialisable (planifié) | identifié, non monté |

## 2. Chiffrage honnête de la demande « 1 milliard de données de synthèse »

- **Stockage** : 1 Md d'images 64px JPEG ≈ 1-2 To ; 1 Md d'énoncés audio ≈ des dizaines de To. Le sandbox gen3ia (30 Go) ne peut ni les stocker ni les traiter — physiquement exclu, avoué.
- **Temps GPU** : T4 ≈ 170k images vues/heure (mesuré v1-v2) → **1 Md d'images vues ≈ 5 900 h de T4 ≈ 197 semaines** du quota Kaggle complet, rien que pour la vision. La trajectoire réaliste est une progression cumulée par paliers, pas un lot unique.
- **Paliers gen3ia (compteur éléments vus)** : ~3,4 M visages visées fin de session v2 → +2,2 M/session avec CelebA+FFHQ → palier 10 M (visages) en ~4 sessions ; COCO 330k images/époque, ~200k vues/session → palier 5 M (vision) en ~25 sessions. Les lots « 1 Md » nécessitent une infrastructure cloud dédiée (dizaines de GPU, To de stockage) — hors du périmètre du prototype.
- **La synthèse multiplie l'exposition** : augmentations (crops aléatoires, flips, audio perturbé) et corpus synthétiques gen3 (textes c1-c3, affiches produites) font que chaque item réel est vu N fois — c'est le levier honnête pour rapprocher l'ordre de grandeur des expositions des grands modèles, sans prétendre détenir 1 Md d'items uniques.

## 3. Conditions de commercialisation (écart assumé)

- **Licences bloquantes** : CelebA et FFHQ sont non commerciales ; les images COCO proviennent de Flickr (attribution requise). Une vente à grande échelle exige de remplacer ces sources par des données sous licence commerciale (Common Voice CC0 ✓, LJSpeech CC BY ✓ avec attribution, LibriSpeech CC BY ✓, ou données propriétaires licenciées).
- **Qualité produite** : photoréalisme et voix naturelle stricts pas encore atteints (S3/S4 ÉCHEC assumés au cycle 8 ; matrice 7/9) — la règle durcie du projet interdit toute clôture tant que les 9 exigences ne sont pas PASS.
- **Verdict honnête** : gen3ia est un **prototype de démonstration** avec chaîne d'honnêteté complète (sondes strictes, re-jugements sur poids réels). Le « niveau requis pour une commercialisation à grande échelle » n'est PAS atteint et ne peut pas l'être dans les 30 h GPU hebdomadaires T4 — c'est annoncé ici plutôt que dissimulé. La trajectoire : sessions cumulées → re-jugements → paliers d'exposition → remplacement des licences NC → audit final.

## 4. Historique
- Cycle 9 : registre créé ; FFHQ monté sur diffusion v3-ready (fusion multi-racines ≥10k images) ; kernel Vision v1 (COCO 80 classes, ~10M params, top-5 ≥ 35% exigé) prêt en file d'attente ; chiffrage honnête du palier « 1 Md ».
- Cycles 7-8 : CelebA + LJSpeech montés ; datasets gen3-diff-64-checkpoint (poids de reprise) créé.
