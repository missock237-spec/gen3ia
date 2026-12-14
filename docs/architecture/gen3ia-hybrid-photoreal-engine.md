# Gen3ia — stratégie hybride photoréaliste et reprise contrôlée

## Décisions produit

- Priorité qualité/vitesse : équilibre. La sortie initiale reste 512×512 ; toute hausse de résolution nécessite un pipeline d'upscaling distinct, mesuré et testé.
- Entraînement : hybride, avec deux pistes séparées.
- Inférence : CPU uniquement dans le service Gen3ia.
- En cas d'incident : réessais automatiques bornés, puis erreur explicite. Aucun rendu structurel/SVG ne doit être présenté comme une photographie.

## Piste A — adaptation d'un modèle existant

Le worker GPU entraîne un adaptateur LoRA sur le backbone SD-Turbo, puis fusionne l'adaptateur et exporte le UNet en ONNX FP32 pour le runtime CPU. CLIP, VAE, tokenizer et scheduler doivent provenir du même snapshot de backbone. Le runtime vérifie le manifeste SHA-256.

Cette piste améliore l'adaptation à des domaines visuels autorisés, mais reste un dérivé SD-Turbo et non un modèle fondamental Gen3ia.

**Licence :** ne jamais utiliser les sorties SD-Turbo, ses poids ou ses dérivés pour entraîner, distiller ou améliorer le modèle fondamental Gen3ia. Le pipeline propriétaire ci-dessous doit rester isolé et utiliser des données avec droits d'entraînement explicites. Vérifier la licence Stability AI en vigueur avant tout usage commercial.

## Piste B — modèle génératif propriétaire Gen3ia

Créer un pipeline distinct, sans poids ni sorties SD-Turbo :
1. corpus photographique sous licences compatibles, consentements et provenance conservés ;
2. déduplication, contrôle qualité, captions, splits train/validation/test ;
3. entraînement d'un modèle génératif propriétaire sur GPU ;
4. évaluations séparées (FID/KID si adaptés, CLIPScore avec prudence, tests humains en aveugle, anatomie, texte, fidélité au prompt) ;
5. export ONNX et validation CPU uniquement après preuve de qualité et de compatibilité.

Le cerveau SNN Gen3 prépare le prompt, le plan de scène et les contraintes ; il ne remplace pas le décodeur génératif.

## Politique de réessai

Le runtime applique au maximum deux tentatives par défaut (configurable, plafond dur de trois) :
- réessayer uniquement les incidents transitoires explicitement reconnus ;
- ne pas réessayer les poids absents, les manifestes invalides, les erreurs de tokenizer/configuration ou les erreurs mémoire/OOM ;
- valider la signature PNG et le format 512×512 avant livraison ;
- si toutes les tentatives échouent, retourner une erreur claire ; ne jamais basculer silencieusement vers le compositeur structurel.

La validation PNG confirme uniquement l'intégrité et les dimensions du fichier. Elle ne mesure pas le photoréalisme. Le score de qualité visuelle reste une étape séparée, non implémentée par ce changement.

## Budget du VPS 2 Go

Ne pas supposer qu'un UNet FP32 complet peut être chargé sur le VPS 2 Go. Avant activation :
- mesurer RSS/pic mémoire et latence p50/p95 ;
- vérifier la mémoire libre avec le service complet en fonctionnement ;
- effectuer un test de charge séquentiel ;
- évaluer la quantification INT8 sur un jeu de validation, car elle peut réduire la précision ; conserver FP32 comme référence.

La documentation ONNX Runtime confirme que la quantification peut réduire les coûts mémoire/calcul mais peut aussi dégrader la précision et doit être évaluée sur le modèle et le matériel ciblés : https://onnxruntime.ai/docs/how-to/quantization.html

## Critères d'acceptation

- [ ] Le job d'entraînement échoue si CUDA est absent.
- [ ] La piste propriétaire ne dépend d'aucun artefact SD-Turbo.
- [ ] Le bundle exporté correspond au contrat runtime et passe le smoke test CPU.
- [ ] SHA-256 et provenance sont vérifiés avant chargement.
- [ ] Les réessais sont bornés et les erreurs permanentes ne sont pas relancées.
- [ ] Aucun fallback structurel n'est présenté comme photoréaliste.
- [ ] Évaluation visuelle humaine/automatique effectuée sur un benchmark tenu à l'écart du train.
- [ ] Pic RAM et latence mesurés sur le VPS cible avant activation.
