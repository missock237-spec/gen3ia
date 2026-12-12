# Gen3ia Image Engine — entraînement GPU, inférence CPU

## Décision d'architecture

- Entraînement et export : worker avec GPU NVIDIA CUDA obligatoire.
- Génération : service Gen3ia sur CPU uniquement, via ONNX Runtime et CPUExecutionProvider.
- Le VPS applicatif 2 Go RAM ne doit pas entraîner de modèle.
- Les checkpoints et bundles sont versionnés dans Gen3ia Model Storage, pas dans Git.

## État honnête du moteur livré

Le runtime de génération actuel consomme un UNet ONNX FP32 avec les entrées suivantes : sample FP32 [1,4,64,64], timestep INT64 [1], encoder_hidden_states FP32 [1,77,1024]. ONNX Runtime CPU ne prend pas en charge les opérations FP16 ; l'export GPU convertit donc le UNet fusionné en FP32 pour l'inférence CPU. Le reste du bundle (CLIP, VAE, tokenizer et scheduler) doit correspondre au même backbone.

Le runtime actuel produit uniquement du 512×512 (ratio 1:1) ; le mode strict refuse les autres ratios au lieu de les déclarer incorrectement. La génération est étiquetée comme sortie du modèle, mais la validation sémantique du photoréalisme reste à construire : aucune IA de scoring ne garantit actuellement que chaque image est parfaite ou réellement photographique.

Cette branche ajoute une première chaîne d'adaptation **compatible avec le backbone SD-Turbo déjà visé par le runtime** :
1. fine-tuning LoRA du UNet SD-Turbo sur GPU ;
2. fusion de l'adaptateur dans le UNet de base ;
3. export ONNX FP32 avec exactement les noms et dimensions d'entrée utilisés par le runtime ;
4. manifeste SHA-256 ;
5. validation du manifeste avant le chargement strict du modèle choisi.

**Limite fondamentale :** SD-Turbo reste un backbone préentraîné tiers. Le pipeline ajoute un adaptateur entraîné par Gen3ia ; il ne constitue pas encore une architecture de fondation propriétaire entraînée de zéro. Le script SDXL existant n'est pas utilisé, car ses poids LoRA ne sont pas compatibles avec le UNet SD-Turbo.

## Licence du backbone SD-Turbo — impératif avant tout usage commercial

SD-Turbo est un modèle tiers de Stability AI, et non un modèle propriétaire Gen3ia. Sa fiche renvoie à la Stability AI Community License pour les usages commerciaux. Pour un service hébergé ou une API commerciale, vérifier la version applicable et effectuer l'enregistrement exigé par Stability AI. La licence prévoit aussi une attribution « Powered by Stability AI » dans l'interface ou la documentation lorsque ses matériaux ou dérivés sont distribués/utilisés, ainsi qu'un fichier Notice et une copie de la licence dans les cas de distribution concernés.

**Restriction essentielle pour la feuille de route Gen3ia :** la licence interdit d'utiliser les matériaux SD-Turbo, ses dérivés ou leurs sorties afin de créer ou d'améliorer un autre modèle génératif fondamental (avec l'exception prévue pour les modèles et dérivés Stability AI). En conséquence :
- ce pipeline sert uniquement à adapter et exécuter le backbone SD-Turbo lui-même ;
- ne pas réutiliser les images générées par SD-Turbo comme données d'entraînement, ni comme signal professeur/distillation pour entraîner un futur modèle fondamental Gen3ia ;
- le futur modèle Gen3ia réellement propriétaire devra suivre un pipeline indépendant, avec un corpus photographique dont les droits autorisent explicitement cet entraînement et sans dépendance aux sorties SD-Turbo.

Références officielles : [fiche du modèle SD-Turbo](https://huggingface.co/stabilityai/sd-turbo) et [licence du modèle](https://huggingface.co/stabilityai/sd-turbo/blob/main/LICENSE.md). Les conditions peuvent évoluer : vérifier le texte au moment du déploiement et obtenir un avis juridique adapté au modèle commercial envisagé.

## Préparer le dataset

Structure attendue :

~~~text
dataset/
  train.jsonl
  validation.jsonl       # optionnel
  images/
    photo-0001.jpg
    photo-0002.jpg
~~~

Chaque ligne JSONL doit contenir au minimum :

~~~json
{"image_path":"images/photo-0001.jpg","caption":"Photographie réaliste d'un marché africain au lever du soleil, lumière naturelle."}
~~~

Les chemins d'images doivent rester à l'intérieur du dossier dataset. Utiliser des images dont les droits autorisent l'entraînement et conserver un split validation/test séparé du train. Éliminer les doublons et les images de faible résolution ou corrompues.

## Entraînement GPU

Sur une machine avec CUDA et au moins 8 Go de VRAM (plus recommandé pour un entraînement stable) :

~~~bash
python -m venv .venv
source .venv/bin/activate
# Installer d'abord PyTorch avec la roue CUDA adaptée au pilote de la machine.
pip install -r training/gen3-native-image/requirements-gpu.txt

python training/gen3-native-image/train_sd_turbo_lora.py \
  --dataset /data/gen3ia-image-dataset \
  --output /data/outputs/gen3ia-sd-turbo \
  --steps 1500 \
  --rank 8 \
  --resolution 512
~~~

Le script :
- refuse explicitement le CPU ;
- vérifie la VRAM minimale et la dimension de cross-attention attendue par Gen3ia ;
- entraîne uniquement les adaptateurs LoRA du UNet, avec calcul FP16 sur le GPU ;
- écrit des checkpoints et un manifeste avec le GPU, les paramètres et le hash de l'adaptateur.

## Export ONNX compatible CPU

Sur la même machine GPU, avec le même modèle de base et le même adaptateur :

~~~bash
python training/gen3-native-image/export_sd_turbo_onnx.py \
  --adapter /data/outputs/gen3ia-sd-turbo/adapter \
  --output /data/exports/gen3ia-sd-turbo-v1 \
  --cpu-smoke
~~~

L'export produit :
- `unet_fp32.onnx` ;
- `model_manifest.json` avec dimensions attendues, taille et SHA-256.

Le script vérifie le graphe ONNX. Avec --cpu-smoke, il charge le modèle avec CPUExecutionProvider, contrôle les types/formes des entrées et exécute une inférence réelle sur tenseurs de test. Il n'exporte pas CLIP/VAE/tokenizer : ceux-ci doivent provenir du bundle SD-Turbo compatible déjà utilisé par le runtime. Ne mélange jamais les composants de versions ou de backbones différents.

## Intégration dans le chat principal

Le chemin de génération du chat passe par `produceConversationImage` → `genererVisuelNeuralEtPersister` → `professeurImage`. Le mode strict est appliqué aussi à ce chemin principal :
- il court-circuite la configuration et les passerelles externes ;
- il appelle uniquement le fournisseur ONNX local en `CPUExecutionProvider` ;
- le service média ne capture pas l'échec en mode strict et ne peut donc pas retomber sur le composeur SVG ;
- le média généré est ensuite archivé dans Gen3ia Storage selon le chemin habituel.

Les chemins non stricts conservent leur compatibilité historique. Pour activer le comportement strict, les variables d'environnement doivent être définies dans le processus serveur Gen3ia (et non uniquement dans un worker de formation).

## Installer le nouvel UNet sur le VPS CPU

Copier `unet_fp32.onnx` et `model_manifest.json` dans le dossier de bundle SD-Turbo existant, après sauvegarde de l'ancien UNet. Ne remplacer aucun autre composant du bundle.

Configuration :

~~~env
GEN3_IMAGE_REQUIRE_PHOTOREAL=1
GEN3_PHOTOREAL=1
GEN3_MODELES_PHOTOREAL=/srv/gen3ia/models/sd-turbo
GEN3_PHOTOREAL_UNET=unet_fp32.onnx
GEN3_PHOTOREAL_CPU_THREADS=2
~~~

Lorsque `GEN3_PHOTOREAL_UNET` est défini, Gen3ia exige le manifeste et vérifie le SHA-256 du fichier en flux (sans charger le modèle entier dans la RAM). Le fournisseur ONNX utilise explicitement CPUExecutionProvider.

**Attention RAM :** le fichier FP32 peut être trop volumineux pour un VPS de 2 Go. L'export n'est pas une promesse de compatibilité mémoire. Ne l'activer sur ce VPS qu'après un test réel de chargement, de pic RAM et de latence. En cas d'OOM, utiliser un worker CPU avec davantage de RAM ou développer/valider une quantification compatible avec les types d'entrée du runtime. Ne pas supprimer l'ancien bundle avant validation.

## Tests et critères de validation

- [ ] CUDA absent : l'entraînement s'arrête avec un message explicite.
- [ ] Dataset invalide ou chemin hors dossier : entraînement refusé.
- [ ] Le UNet exporté passe onnx.checker.
- [ ] Les noms, types et dimensions ONNX correspondent au contrat runtime.
- [ ] Le manifeste correspond exactement au hash du fichier exporté.
- [ ] L'inférence s'exécute avec CPUExecutionProvider uniquement.
- [ ] Mesure de pic RAM, latence p50/p95 et stabilité sur le VPS cible.
- [ ] Évaluation humaine et automatique sur des prompts et images non vus pendant l'entraînement.
- [ ] Aucun fallback structurel ne peut être retourné en mode strict.

## Prochaine étape pour un modèle Gen3ia réellement propriétaire

Remplacer progressivement le backbone SD-Turbo par une architecture de fondation Gen3ia entraînée sur GPU, puis conserver le contrat de déploiement CPU seulement si le modèle exporté respecte les mêmes contraintes de mémoire et de latence. Cette étape nécessite un corpus photographique massif, une architecture, un entraînement multi-phase, une évaluation indépendante et des ressources GPU significativement supérieures à celles du VPS.
