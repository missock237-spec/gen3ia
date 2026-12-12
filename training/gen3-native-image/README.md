# Gen3ia Native Image Engine — GPU training / CPU inference

## Décision verrouillée

- **Entraînement : GPU CUDA obligatoire.** Aucun entraînement d'image ne doit être exécuté sur le VPS applicatif CPU.
- **Génération : CPU exclusivement.** Le runtime ONNX est configuré explicitement avec CPUExecutionProvider ; aucun fallback CUDA n'est autorisé.
- **Propriété du modèle :** la cible est un modèle Gen3ia dont l'architecture, les checkpoints et les versions sont contrôlés par le dépôt et le stockage Gen3ia. Un modèle externe peut servir de professeur temporaire uniquement si une décision produit l'autorise ; il ne doit pas être présenté comme un modèle entraîné de zéro par Gen3ia.

## Ce qui est livré dans cette branche

1. Le fournisseur ONNX photoréaliste local force le fournisseur d'exécution CPU.
2. Le mode strict GEN3_IMAGE_REQUIRE_PHOTOREAL=1 utilise le fournisseur photoréaliste local et **échoue explicitement** si le moteur ou les poids sont indisponibles. Il ne peut pas retomber sur le composeur SVG ni sur le petit modèle 32×32.
3. Le résultat du fournisseur local est étiqueté photoréaliste-local, distinct d'un fournisseur réseau.
4. Le nombre de threads CPU est réglable avec GEN3_PHOTOREAL_CPU_THREADS (défaut : 2).

## Configuration du mode strict

~~~env
GEN3_IMAGE_REQUIRE_PHOTOREAL=1
GEN3_PHOTOREAL=1
GEN3_MODELES_PHOTOREAL=/srv/gen3ia/models/sd-turbo
GEN3_PHOTOREAL_CPU_THREADS=2
~~~

Le dossier de poids doit contenir les fichiers attendus par fournisseur-photoreal.ts : UNet ONNX quantifié ou FP16, CLIP ONNX, VAE FP32, tokenizer et scheduler. Les fichiers volumineux doivent être montés depuis le stockage de modèles ; ne pas les committer dans Git.

Si les poids manquent ou sont incomplets, l'API doit renvoyer une erreur explicite GEN3_PHOTOREAL_UNAVAILABLE. C'est voulu : une illustration structurelle ne doit pas être présentée comme une photographie.

## État réel des briques d'entraînement

Le script existant training/gen3-media-pack/train_image_sdxl.py exige déjà CUDA et entraîne un LoRA sur SDXL. Il constitue une preuve que le chemin d'entraînement peut être GPU-only, mais **ce n'est pas encore l'entraînement du modèle natif Gen3ia** :
- il dépend d'un backbone SDXL préentraîné ;
- il produit un adaptateur SDXL ;
- le runtime photoréaliste local actuel consomme un bundle SD-Turbo ONNX distinct ;
- aucun export automatique et validé de cet adaptateur vers ce runtime n'existe.

Il serait incorrect de brancher ces artefacts comme s'ils étaient compatibles. La prochaine étape d'ingénierie est donc un pipeline d'entraînement Gen3ia qui produit exactement le bundle ONNX attendu par l'inférence CPU, accompagné d'un manifeste, d'une empreinte SHA-256, d'une validation d'images et d'un jeu d'évaluation indépendant.

## Architecture cible

~~~text
Dataset photo + captions
        |
        v
GPU training worker (CUDA only)
        |
        +--> checkpoints versionnés
        +--> validation / évaluation
        +--> export ONNX + manifeste + SHA-256
                    |
                    v
             Gen3ia Model Storage
                    |
             déploiement contrôlé
                    |
                    v
Next.js / API Gen3ia ---> CPU ONNX runtime ---> PNG
                               |
                               +-- CPUExecutionProvider only
                               +-- concurrence limitée
                               +-- pas de fallback trompeur
~~~

## Déploiement et contraintes

- Le VPS applicatif 2 Go RAM ne doit héberger que l'API et les traitements légers ; il ne doit pas entraîner.
- Le bundle quantifié doit être dimensionné et benchmarké sur la RAM réellement disponible. La quantification ne garantit pas à elle seule qu'un modèle rentre dans 2 Go.
- L'inférence CPU sera plus lente que l'inférence GPU. Mesurer la latence p50/p95, la RAM maximale, la taille du bundle et le taux de réussite avant d'activer le mode strict pour tous les utilisateurs.
- Ne jamais annoncer « photoréaliste garanti » sans tests visuels représentatifs. Le mode strict garantit le choix du moteur et l'absence de fallback structurel, pas la qualité esthétique de chaque échantillon.

## Critères d'acceptation avant mise en production

- [ ] Le worker d'entraînement refuse explicitement un environnement sans CUDA.
- [ ] L'export produit les entrées/sorties documentées et un manifeste versionné.
- [ ] Le runtime démarre avec CPU uniquement, même si CUDA est disponible sur la machine.
- [ ] Le runtime refuse un bundle incomplet ou dont le SHA-256 ne correspond pas.
- [ ] Une demande en mode strict sans poids retourne GEN3_PHOTOREAL_UNAVAILABLE.
- [ ] Aucune branche de code du mode strict ne retourne une image SVG/structurelle.
- [ ] Tests de charge sur la machine CPU cible et évaluation humaine/automatique d'un corpus tenu à l'écart de l'entraînement.
