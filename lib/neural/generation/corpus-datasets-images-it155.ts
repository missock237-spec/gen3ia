/**
 * CORPUS DATASETS IMAGES — it155 (entraînement gen3 sur ses datasets réels)
 *
 * Connaissances réelles des 3 datasets téléchargés via Kaggle pour
 * l'entraînement à la génération d'images de gen3 (demande propriétaire) :
 * CIFAR-10, CelebA, COCO minitrain. Chaque paire porte l'étiquette du
 * dataset pour la traçabilité, et les ancres françaises rendent le savoir
 * restituable dans le chat gen3 (« avec quelles données as-tu appris à
 * générer des images ? »). Réappris au boot, même contrat que it154.
 */
import type { PaireLangage } from "./corpus";

const E = (theme: string, motif: string, reponse: string): PaireLangage => ({ motif, reponse, theme });

const T = "generation-image:datasets-entrainement";

export const CORPUS_DATASETS_IMAGES_IT155: readonly PaireLangage[] = [
  // ── Ancres françaises : questions du chat gen3 ──────────────────────────
  E(T, "Avec quelles données as-tu appris à générer des images ?",
    "[dataset:kaggle-gen3] Trois datasets réels téléchargés via Kaggle pour entraîner ma diffusion : CIFAR-10 (50 000 images d'objets 32 par 32 : avions, voitures, chats, chiens…), CelebA (30 000 visages de célébrités alignés et recadrés) et COCO minitrain (5 446 scènes naturelles du quotidien : cuisines, rues, personnes, animaux). Total : 85 446 images réelles."),
  E(T, "Comment fonctionne un modèle de diffusion comme le tien ?",
    "[dataset:kaggle-gen3] Un DDPM apprend à DÉBUISSER : on ajoute du bruit gaussien progressivement à une vraie image sur 500 pas, et un réseau (UNet) apprend à prédire le bruit ajouté à chaque pas. À la génération, on part d'un bruit pur et on débuisse pas à pas (échantillonneur DDIM déterministe) jusqu'à obtenir une image cohérente avec la statistique des données d'entraînement."),
  E(T, "C'est quoi le dataset CIFAR-10 ?",
    "[dataset:cifar10] CIFAR-10 : 60 000 images couleur 32 par 32 en 10 classes (avion, automobile, oiseau, chat, cerf, chien, grenouille, cheval, bateau, camion), 50 000 pour l'entraînement et 10 000 pour le test. C'est LE dataset de référence pour les petits modèles de génération et de classification — j'en utilise les 50 000 images d'entraînement."),
  E(T, "C'est quoi le dataset CelebA ?",
    "[dataset:celeba] CelebA (CelebFaces Attributes) : plus de 200 000 photos de visages de célébrités, alignées à 178 sur 218, avec 40 attributs annotés par visage (sourire, lunettes, barbe, chapeau, genre…). Il est construit à partir d'événements publics (CUHK, 2014-2015). J'en entraîne ma génération de visages sur un sous-ensemble de 30 000 images recadrées au centre en 32 par 32 pour le budget CPU."),
  E(T, "C'est quoi le dataset COCO ?",
    "[dataset:coco] COCO (Common Objects in Context) : plus de 300 000 images de scènes du quotidien avec des annotations riches (80 catégories d'objets : personne, voiture, chien, vélo, cuisine…, boîtes englobantes, masques de segmentation, légendes). Sa force : les objets DANS LEUR CONTEXTE. J'utilise COCO minitrain (10k images, sous-ensemble représentatif sélectionné) pour la diversité de scènes."),
  E(T, "Peux-tu générer des images photoréalistes ?",
    "[dataset:kaggle-gen3] Réponse honnête : ma diffusion entraînée sur CPU (0,93M paramètres, quelques milliers de pas) produit des ébauches 32 par 32 — couleurs et compositions proches des données réelles, mais bien moins nettes que les générateurs réseau (Stable Diffusion, Kandinsky) qui demandent des GPU et des milliards de pas. Mon rendu local reste étiqueté structurel-local ; le niveau photoréaliste-réseau exige un fournisseur GPU. Mes palettes, elles, sont réellement apprises des images naturelles (fusion à parts égales avec les presets)."),
  E(T, "Qu'est-ce qu'un UNet dans la génération d'images ?",
    "[dataset:kaggle-gen3] Un UNet est un réseau en U : encodeur qui réduit la résolution (32→16→8→4) en capturant le contexte, puis décodeur qui la remonte en fusionnant les détails par connexions de saut (skips). Dans un DDPM, il prédit le bruit ajouté. Le mien pèse 0,93M paramètres — minuscule face aux ~860M de Stable Diffusion 1.5."),
  E(T, "Qu'est-ce que l'échantillonnage DDIM ?",
    "[dataset:kaggle-gen3] DDIM (Denoising Diffusion Implicit Models) est un échantillonneur déterministe : au lieu des 500 pas d'entraînement DDPM, il débuisse en ~40 pas sautés avec une même graine → même image à chaque fois. Idéal pour des rendus reproductibles et rapides sur CPU."),
  E(T, "Combien de temps as-tu été entraîné à générer des images ?",
    "[dataset:kaggle-gen3] Mon entraînement réel : 6 000 pas DDPM, lot de 64, sur 85 446 images (CIFAR-10 + CelebA + COCO), 2 cœurs CPU, perte MSE lissée en chute mesurée dans le journal d'entraînement. Chaque checkpoint et chaque grille d'échantillons sont archivés, avec export ONNX pour l'inférence locale."),

  // ── Faits réels des datasets (trace des sources Kaggle) ─────────────────
  E(T, "cifar10 avion automobile oiseau chat classes",
    "[dataset:cifar10] Les 10 classes de CIFAR-10, dans l'ordre canonique des étiquettes : 0 avion, 1 automobile, 2 oiseau, 3 chat, 4 cerf, 5 chien, 6 grenouille, 7 cheval, 8 bateau, 9 camion. Chaque classe compte 6 000 images (600 de test)."),
  E(T, "celeba attributs visage sourire lunettes",
    "[dataset:celeba] Les 40 attributs CelebA annotés incluent : Heavy_Makeup, Smiling, Eyeglasses, Male, Young, Wearing_Hat, Beard, Blond_Hair, Brown_Hair, Black_Hair… Chaque attribut est binaire (présent/absent) et annoté humainement sur les 202 599 images."),
  E(T, "coco catégories objets scènes annotations",
    "[dataset:coco] Les 80 catégories d'objets COCO vont de person (la plus fréquente) à toothbrush. Les annotations incluent bounding boxes, segmentation par masques, et 5 légendes humaines par image. Les scènes sont prises « en contexte » : c'est ce qui en fait le standard pour la détection et la génération conditionnée."),
  E(T, "celeba taille images 178 218 alignement",
    "[dataset:celeba] Les images img_align_celeba sont alignées par points de repère (yeux, nez, bouche via list_landmarks_align_celeba.csv) et redimensionnées à 178 sur 218 avec le visage centré ; list_bbox_celeba.csv fournit les boîtes englobantes d'origine."),
  E(T, "coco minitrain sous-ensemble représentatif 10k",
    "[dataset:coco] COCO minitrain est un sous-ensemble sélectionné pour préserver la distribution des 80 catégories avec une fraction des images — entraîner dessus donne des résultats proches du COCO complet à une fraction du coût, d'où son usage ici pour un budget CPU."),
  E(T, "diffusion entrainement bruit gaussien débruiser",
    "[dataset:kaggle-gen3] Le programme d'entraînement DDPM : tirer un pas t ∈ [0,500), ajouter le bruit sqrt(ᾱ_t)·x + sqrt(1-ᾱ_t)·ε à l'image x, faire prédire ε au réseau, et minimiser MSE(ε, ε̂). Le calendrier β linéaire va de 1e-4 à 0,02 ; ᾱ_t est la moyenne cumulée des (1-β). Moyenne mobile exponentielle (EMA 0,999) des poids pour l'échantillonnage final."),

  // ── Entraînement réel gen3 : mesures et artefacts ───────────────────────
  E(T, "gen3 diffusion palette réelle datasets fusion",
    "[dataset:kaggle-gen3] Au-delà du réseau, gen3 fusionne au composeur structurel la statistique de couleur MESURÉE des datasets : ciel/sol/lumière par bande verticale et par régime de luminance (COCO pour les lumières d'extérieur, CelebA pour studio, CIFAR pour néon), fondue à parts égales avec les presets — déterministe et traçable dans stats-images-reelles.ts."),
  E(T, "gen3 artefacts entrainement images checkpoints journal",
    "[dataset:kaggle-gen3] Artefacts réels de l'entraînement : journal-entrainement.jsonl (perte par pas), checkpoints .pt tous les 500 pas, grilles d'échantillons PNG aux mêmes jalons, export ONNX du UNet pour l'inférence Node locale, et rapport d'évaluation honnête des échantillons."),
  E(T, "diffusion limitation cpu photoréalisme gpu",
    "[dataset:kaggle-gen3] Limite honnête : le photoréalisme exige des millions de pas GPU sur des modèles centaines de millions de paramètres (Stable Diffusion ~860M, Kandinsky MoE). Sur 2 cœurs CPU, un DDPM 0,93M apprend la STATISTIQUE GLOBALE (couleurs, textures grossières, compositions) mais reste flou — c'est documenté comme ébauche, jamais présenté comme photoréaliste."),
] as const;
