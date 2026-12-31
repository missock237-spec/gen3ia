# Charte qualité & style média — gen3ia

> **Statut : obligatoire.** Toute sortie média générée par gen3ia (moteurs de
> production, notebooks, collecte de corpus) doit respecter cette charte et
> passer le valideur `scripts/charte/valideur-media.py` avant publication.
>
> **Origine :** 4 fichiers de référence fournis par le propriétaire du projet
> le 2027-01-01 (2 images, 1 vidéo, 1 voix off). La charte dérive
> directement de leurs mesures et de leur style observé.
>
> **Confidentialité :** les fichiers de référence eux-mêmes (visages réels)
> restent hors dépôt ; seules leurs mesures objectives sont codifiées.

## 1. Références mesurées

| Référence | Type | Mesures techniques | Style observé |
|---|---|---|---|
| Image « couple » | PNG RGB 1301×1209 (≈1,08:1) | 2,2 Mo | Portrait photoréaliste de deux jeunes personnes, lumière extérieure naturelle, tons chauds, netteté pro, textures peau/tissu/végétation réelles, arrière-plan légèrement flou |
| Image « immeuble » | PNG RGB 1199×1312 (≈0,91:1) | 2,1 Mo | Architecture résidentielle moderne 5 étages à l'heure dorée, ciel dégradé bleu→orange, intérieurs éclairés, végétation tropicale, rendu net et détaillé |
| Vidéo | MP4 H.264 704×1280 (9:16 vertical), 24 fps, 8,0 s, AAC 48 kHz stéréo | 2,0 Mo à ~2 Mbps | Réalisme « filmé au téléphone haut de gamme » : talking-head pédagogique (personnes naturelles au bureau/au tableau), éclairage intérieur doux |
| Voix off | WAV PCM 16 bits 24 kHz mono, 57,1 s | mean −19,1 dB, max −0,4 dB, ≈167 mots/min | Voix off française claire, ton pédagogique direct (tutoiement), contenu éducatif actionnable (règle budgétaire 50/30/20) avec appel à l'action final |

Lecture : le propriétaire montre un corpus cible de **contenus éducatifs
sociaux photoréalistes** — images de vie et d'architecture en lumière
naturelle, vidéos verticales 9:16 réalistes, voix off pédagogique propre.
C'est le niveau de qualité minimal que les moteurs de génération gen3ia
doivent viser.

## 2. Exigences par médium

### 2.1 Images
- Formats : PNG, JPG/JPEG, WebP.
- **Résolution : chaque côté ≥ 1199 px** (plus petite mesure des références).
- Ratio : 0,5 à 2,0 (les deux ratios de référence ≈ carré sont acceptés ; le
  vertical social est également valide).
- Style (grille visuelle §4) : photoréalisme, lumière naturelle ou golden
  hour, tons chauds saturés naturellement, textures réelles, profondeur de
  champ crédible, sujets = scènes de vie / architecture résidentielle
  moderne / environnements tropicaux-urbains.

### 2.2 Vidéo
- Codecs : H.264 (référence), HEVC, VP9, AV1.
- **Orientation prioritaire : vertical 9:16**, ≥ 704×1280 px ; horizontal
  accepté à ≥ 1280×720 px.
- **≥ 24 fps** (référence exacte), durée 5–90 s.
- **Piste audio obligatoire** (AAC/MP3/Opus, ≥ 44,1 kHz) — la référence
  embarque une bande-son parlée.
- Style : réalisme smartphone haut de gamme (type Sora/Veo), personnes
  naturelles en action, éclairage doux, pas d'artefacts morphologiques.

### 2.3 Audio (voix off)
- Formats : WAV ou MP3 ; **échantillonnage ≥ 24 kHz**, ≥ 16 bits, mono ou
  stéréo ; durée 5–120 s.
- Loudness : mean volume entre −25 et −12 dB, **pas de clipping**
  (max ≤ −0,1 dB). Référence : mean −19,1 dB.
- Débit : ≈ **167 mots/min mesuré sur la référence**, tolérance 150–190.
- Style : voix off française claire (studio ou TTS propre), ton pédagogique
  direct au tutoiement, contenu éducatif actionnable, appel à l'action final.

## 3. Validation automatisée

```bash
# Toute sortie média (image, vidéo, audio) avant publication :
python3 scripts/charte/valideur-media.py var/productions/mon-image.png
python3 scripts/charte/valideur-media.py var/productions/ma-video.mp4
python3 scripts/charte/valideur-media.py var/productions/ma-voix-off.wav
# Code 0 = conforme, 1 = non conforme (bloquant dans un pipeline).
```

- **Source de vérité des seuils :** `scripts/charte/charte-media.json`
  (partagée par le valideur Python et le module TypeScript).
- **Preuve d'exécution (2027-01-01) :** les 4 fichiers de référence passent
  le valideur 4/4 CONFORME — la charte accepte exactement la qualité
  demandée par le propriétaire.
- Les critères de style (photoréalisme, ton…) ne sont pas automatisables :
  ils sont encodés dans le module `lib/media/charte-style.ts`
  (`grilleAcceptationVisuelle()`) et vérifiés par revue humaine.

## 4. Grille d'acceptation visuelle (revue humaine)

- [image] photoréaliste — aucun rendu cartoon, 3D stylisé ou composition abstraite
- [image] lumière naturelle ou golden hour ; tons chauds ; saturation naturelle
- [image] textures réelles (peau, tissu, matière, végétation) ; netteté pro
- [image] profondeur de champ crédible ; sujets scènes de vie / architecture moderne
- [vidéo] réalisme « filmé au téléphone haut de gamme » ; personnes naturelles
- [vidéo] éclairage naturel doux ; caméra stable ; zéro artefact morphologique
- [audio] voix off claire sans bruit de fond ; ton pédagogique direct
- [audio] contenu éducatif actionnable + appel à l'action final

## 5. Injection dans les moteurs de génération

| Moteur | Point d'intégration | Usage |
|---|---|---|
| Image (scene-spec → professeurImage, moteur vision VPS) | `directivesImagePourPrompt()` de `lib/media/charte-style.ts` | fragments de style à concaténer au prompt compilé (`compilerPromptPhoto`) |
| Vidéo (video-worker, moteurs de génération vidéo) | `directivesVideoPourPrompt()` | fragments de réalisme vertical 9:16 |
| Audio / voix off (moteur audio, synthèse gen3) | `ciblesVoixOff()` | prosodie cible : ~167 mots/min, mean −19 dB, ton pédagogique |
| Valideur de livraison | `scripts/charte/valideur-media.py` | blocage automatique des sorties hors charte |

Le module lit la même source de vérité JSON que le valideur Python
(`chargerCharteMedia()`), avec repli sur des défauts synchronisés si le
fichier est absent — jamais d'invention de valeur.

## 6. Alignement de la collecte de corpus

- **Vision** (`collecteur-vision.mjs`) : prioriser les sujets photographiques
  conformes à la charte — portraits et scènes de vie, architecture
  résidentielle moderne, végétation et environnements tropicaux (couples,
  familles, façades d'immeubles, jardins…).
- **Audio** (`collecteur-audio.mjs`) : la collecte LibriVox FR (voix parlées
  propres) reste alignée ; cible prosodique ≈ 167 mots/min, voix claire.
- **Texte** : privilégier les contenus éducatifs actionnables (finance,
  méthodes, apprentissage) qui nourrissent les scripts de voix off.

## 7. État et limites (honnêteté)

- La charte fixe le **contrat de qualité** : rien ne sera publié si le
  valideur ou la grille visuelle échoue.
- Le moteur image de production passe déjà par un routage photoréaliste
  vérifié par `scripts/verifie-image-photorealiste.py` (E2E navigateur) ;
  cette charte ajoute les seuils quantitatifs et le style de référence.
- Les moteurs vidéo/audio de gen3ia n'atteignent pas encore, en sortie
  locale, la qualité des références (durées, réalisme complet) ; l'écart est
  mesuré et la charte sert de cible de convergence, pas de prétention.
