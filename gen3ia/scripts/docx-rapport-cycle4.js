/* Rapport du cycle 4 : autonomie totale des créations (zéro API).
 * Contenus = sorties brutes du journal gen3-cycle4 (métriques mesurées). */
const H = require("./docx-helpers");
const { Document, Paragraph, TextRun, Header, Footer, PageNumber, NumberFormat, AlignmentType, SectionType } = H;
const fs = require("fs");

const J = JSON.parse(fs.readFileSync("/home/z/my-project/download/cycle4-natif/journal-gen3-cycle4.json", "utf8"));
const corps = [];

corps.push(H.h1("Ce rapport"));
corps.push(H.body("Le cycle 4 applique la règle du propriétaire : aucune API, aucune source externe dans les créations de gen3 — les images, la voix et le film sortent des organes natifs possédés par gen3. Ce rapport reproduit les sorties brutes du journal : chaque capacité y est appuyée par un fichier livré et par une mesure. La différence avec le cycle 3 est structurelle : les organes du cycle 3 (générateur d'images, voix ElevenLabs, modèle vidéo) étaient des services distants ; ici tout est calculé dans le sandbox par le code possédé par gen3."));

corps.push(H.h1("1. La preuve mécanique du zéro-API"));
corps.push(H.body("Le garde-réseau est installé à l'import de l'organe natif : les fonctions socket sont remplacées par des gardes qui lèvent ReseauInterdit. Sondé par le banc : « " + J.gardeReseau + " ». Le banc vérifie aussi, par analyse statique, qu'aucun module réseau n'est importé par l'organe (requests, urllib, http.client, websocket, aiohttp) et que l'orchestrateur ne contient ni fetch, ni appel z-ai, ni ElevenLabs, ni URL. Toute création future qui tenterait d'appeler une API échouerait : c'est un verrou, pas une promesse."));

corps.push(H.h1("2. L'organe de pixels (rendu possédé par gen3)"));
corps.push(H.body("Trois scènes ont été peintes localement : diffusion atmosphérique et soleil voilé pour le phare doré, océan à stries avec scintillement sous le soleil et ligne d'horizon profonde, îlot rocheux fin et phare à contre-jour avec faisceau volumétrique balayé ; neige par profondeur de champ avec flocons flous pour l'ours ; ciel profond avec PSF d'étoiles, croix de diffraction, voie lactée et dôme à fente lumineuse pour l'observatoire. Étalonnage filmique, vignette et grain argentique sur chaque rendu."));
corps.push(H.titreTableau("Tableau 1 — Métriques de réalisme mesurées sur les images natives"));
corps.push(H.tableau(
  ["Scène", "Poids", "Entropie", "Plage dynamique", "Score de réalisme"],
  J.images.map((i) => [i.scene, `${Math.round(i.octets / 1024)} Ko`, String(i.metriques.entropie), `${i.metriques.plage_dynamique} %`, `${i.metriques.score_realisme}/100`]),
  [26, 16, 18, 20, 20]
));

corps.push(H.h1("3. L'organe vocal (formants français possédés)"));
corps.push(H.body(`Le script est entièrement composé par le noyau : « ${J.voix ? J.voix.script : ""} »`));
corps.push(H.body(`La synthèse est une modélisation source-filtre locale : train d'impulsions glottales avec jitter et vibrato, résonateurs de formants interpolés, phonèmes français par lexique possédé et règles, prosodie par déclinaison, montée interrogative et allongement final. Mesures : ${J.voix ? `${J.voix.metriques.duree_s} s pour ${J.voix.metriques.phonemes} phonèmes, F0 ${J.voix.metriques.f0_moyenne_hz} Hz (voix féminine), variation prosodique d'intensité ${Math.round(J.voix.metriques.prosodie_std * 100)} %` : ""}. Fichiers : gen3-native-voix-francaise.wav et .mp3.`));

corps.push(H.h1("4. L'organe du film natif"));
corps.push(H.body(`Le film est rendu image par image par le même organe de pixels : 150 frames en 1920×1080 (5 s à 30 fps), dolly avant avec recadrage continu, faisceau qui balaye, vagues qui défilent, grain qui vit par frame ; encodage H.264 par le binaire local ffmpeg. Mesures : mouvement moyen ${(J.film.metriques.mouvement_moyen * 100).toFixed(1)} % entre frames consécutives, lissité ${(J.film.metriques.lissite * 100).toFixed(1)} % (pas de tremblement). Fichier : gen3-native-film-phare.mp4 (${Math.round(J.film.octets / 1024)} Ko).`));

corps.push(H.h1("5. Le kit commercial"));
corps.push(H.body(`Chaque artefact est livré avec ses métadonnées et sa provenance : ${J.kit.join(", ")}. La licence d'exploitation autorise l'usage commercial pour le titulaire du dépôt, et les plans avec graines (plans/*.json) rendent chaque œuvre reproductible — c'est la condition d'une vente : savoir exactement ce qui a été vendu et le reproduire.`));

corps.push(H.h1("6. Maîtrise mesurée et bilan honnête"));
corps.push(H.body("La maîtrise du réalisme et du naturel est mesurée, pas déclarée : entropie de luminance (richesse tonale), plage dynamique, énergie des bords pour les images ; F0 dans la plage vocale et variation prosodique d'intensité pour la voix ; mouvement continu et lissité pour le film. Le banc refuse toute valeur sous les seuils."));
corps.push(H.body("Honnêteté sur le niveau commercial, qui n'est pas uniforme : les trois images sont des œuvres atmosphériques finies utilisables comme fonds, illustrations d'ambiance et visuels de marque (portfolio artificiel, pas de la photographie animalière) ; le film est un loop d'ambiance commercialisable de 5 s ; la voix native reste une voix de synthèse formantique intelligible mais reconnaissable — pour une voix commerciale indiscernable d'une humaine, il faudrait un modèle TTS neuronal entraîné sur des heures d'enregistrements, ce qui exige du matériel absent du sandbox (GPU, corpus audio). Le chemin vers ce niveau est le même que celui documenté au cycle 3 : organes possédés, données de plus en plus riches, mesure à chaque lot."));

corps.push(H.h1("7. La garantie contre la régression"));
const leconsOk = J.lecons.filter((a) => a.apres).length;
corps.push(H.body(`Après chaque production, gen3 a appris la leçon correspondante et l'a recomposée : ${leconsOk}/${J.lecons.length}. Le banc banc-cycle4.test.ts verrouille au dépôt : garde-réseau verrouillé, aucun module réseau dans l'organe natif, aucun appel distant dans l'orchestrateur, trois images au-dessus des seuils par scène, voix avec F0 et prosodie mesurées, film de 150 frames continu et lisse, kit complet, quatre leçons composées. Toute régression fait échouer le banc à chaque exécution du dépôt.`));

if (J.date) corps.push(H.h2("Métadonnées du run"));
corps.push(H.body(`Run du ${J.date.replace("T", " à ").slice(0, 19)} UTC · fondation apprise : ${J.fondation} leçons du cycle 4 · organes : organes-natifs-gen3.py (numpy, PIL, scipy locaux) + ffmpeg local.`));

const doc = new Document({
  styles: H.styles(),
  sections: [
    { properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: H.buildCoverR1({
        title: "Rapport du cycle 4 — gen3 natif, zéro API",
        subtitle: "Images, voix et film produits par les organes possédés de gen3, avec preuve mécanique d'autonomie",
        englishLabel: "NATIVE ORGANS REPORT",
        metaLines: ["Auteur : gen3 — noyau cognitif Gen3ia (sorties brutes du journal)", "Organes : organe de pixels · organe vocal à formants · ffmpeg local", "Date : 4 décembre 2026"],
        footerLeft: "gen3ia", footerRight: "cycle 4 — 2026",
      }) },
    { properties: { type: SectionType.NEXT_PAGE, page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1701, right: 1417 }, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Rapport du cycle 4 — gen3 natif, zéro API", size: 16, color: "90989F" })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
      children: corps },
  ],
});

H.ecrireDocument(doc, "/home/z/my-project/download/cycle4-natif/rapport-cycle4-natif.docx");
