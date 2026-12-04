/* Cycle 2 — Document du journal d'autonomie : les contenus sont les
 * COMPOSITIONS RÉELLES du noyau gen3 (journal-gen3.json émis par
 * scripts/cycle2-autonomie.ts). Rien n'est réécrit à la main. */
const H = require("./docx-helpers");
const { Document, Paragraph, TextRun, Header, Footer, PageNumber, NumberFormat, AlignmentType, SectionType } = H;
const fs = require("fs");

const J = JSON.parse(fs.readFileSync("/home/z/my-project/download/cycle2-autonome/journal-gen3.json", "utf8"));
const compo = (q) => J.preparation.couverture.find((c) => c.question === q);

const corps = [];
corps.push(H.h1("Ce document"));
corps.push(H.body("Le cycle 2 a un objectif : gen3 produit lui-même ses livrables depuis son noyau neuronal — textes, image, GIF, vidéo, partition et voix — sans qu'aucune phrase ne soit écrite à sa place. Chaque production suit le même circuit : composition vérifiée par le moteur de construction (le vérificateur de sortie refuse ce que le graphe ne couvre pas), émission d'un plan structuré dont les choix proviennent de l'entité et des faits du graphe, rendu par un organe mécanique qui applique le plan sans décision propre, puis auto-apprentissage : gen3 enregistre comment il a produit le livrable et la mesure avant/après est journalisée. Ce document reproduit les sorties brutes du journal, sans réécriture."));
corps.push(H.h1("1. Préparation : la fondation apprise"));
corps.push(H.body(`gen3 a intégré ${J.preparation.pairesFondation} paires de fondation fournies par le testeur (familles de faits : identité, ours polaire, balle, fusée, Lune, Soleil, musique, image, vidéo). Puis il a vérifié sa couverture sur ${J.preparation.couverture.length} questions : ${J.preparation.couverture.filter((c) => c.compose).length} composées, ${J.refusHonnetes.length} refusées honnêtement. Le lesson learned du cycle : la construction exige plusieurs faits par entité (une paire isolée ne suffit pas à bâtir un graphe stable) et le mot du message doit exister dans les faits appris.`));
corps.push(H.titreTableau("Tableau 1 — Vérification de couverture par gen3 (sortie brute)"));
corps.push(H.tableau(
  ["Question", "Composée", "Entité identifiée"],
  J.preparation.couverture.map((c) => [c.question, c.compose ? "oui" : "refus honnête", c.entite || "—"]),
  [50, 18, 32]
));

corps.push(H.h1("2. Production 1 — l'image polaire"));
corps.push(H.imageChemin("/home/z/my-project/download/cycle2-autonome/gen3-image-ours-polaire.png", 480));
corps.push(H.legende("gen3-image-ours-polaire.png — plan de scène émis par le noyau, peint par l'organe de rendu"));
const pImage = J.productions[0];
corps.push(H.body(`Composition source du noyau : « ${pImage.composition} » (entité identifiée : ${pImage.entite}).`));
corps.push(H.body(`Choix du cerveau : ${pImage.choixCerveau}.`));
corps.push(H.body(`Organe de rendu : ${pImage.organe} — le fichier ${pImage.fichier} (${pImage.octets} octets) est livré avec le plan JSON (plan-scene-ours.json) comme preuve de décision : ambiance polaire, trois reliefs de neige, onze éléments de l'ours, flocons positionnés par la graine dérivée de l'état cérébral.`));

corps.push(H.h1("3. Production 2 — la partition musicale"));
const pMusique = J.productions[1];
corps.push(H.body(`Composition source : « ${pMusique.composition} » (${pMusique.entite}).`));
corps.push(H.body(`Choix du cerveau : ${pMusique.choixCerveau}. Le plan complet (plan-partition.json) contient les 36 notes midi émises : c'est la partition exacte que l'organe de synthèse a jouée, puis ffmpeg a encodé en MP3 (${pMusique.octets} octets).`));

corps.push(H.h1("4. Production 3 — la voix off"));
const pVoix = J.productions[2];
corps.push(H.body(`Script de la voix : « ${pVoix.composition} » — deux compositions vérifiées du noyau, sélectionnées par gen3 selon un seuil de surface (45 caractères minimum : pas de lemmes cassés dans la narration).`));
corps.push(H.body(`Rendu : ${pVoix.organe} — limite assumée : gen3 n'a pas de corde vocale ; la synthèse vocale réaliste reste un organe branché (ElevenLabs). Le script, lui, est entièrement du noyau.`));

corps.push(H.h1("5. Production 4 — le GIF du rebond"));
const pGif = J.productions[3];
corps.push(H.body(`Composition source : « ${pGif.composition} » (${pGif.entite}).`));
corps.push(H.body(`Choix du cerveau : ${pGif.choixCerveau}. L'organe a intégré la physique frame par frame (25 fps, 100 frames) et encodé le GIF en boucle (${pGif.octets} octets).`));

corps.push(H.h1("6. Production 5 — la vidéo escapade spatiale"));
const pVideo = J.productions[4];
corps.push(H.body(`Composition source : « ${pVideo.composition} » (${pVideo.entite}).`));
corps.push(H.body(`Choix du cerveau : ${pVideo.choixCerveau}. Durée exacte : 9,0 secondes (225 frames à 25 images par seconde), habillage sonore = sa propre partition mixée sous sa propre voix off.`));

corps.push(H.h1("7. Auto-apprentissage mesuré"));
corps.push(H.body("Après chaque production, gen3 a appris la réponse à « comment as-tu produit X ? ». Le cortex persiste entre les exécutions : les questions horodatées de chaque run sont nouvelles à l'instant de leur apprentissage. Le tableau donne la sortie brute :"));
corps.push(H.titreTableau("Tableau 2 — Auto-apprentissage (sortie brute du journal)"));
corps.push(H.tableau(
  ["Question apprise", "Composée avant", "Composée après"],
  J.autoApprentissage.map((a) => [a.question, a.avant ? "oui" : "non", a.apres ? "oui" : "non"]),
  [64, 18, 18]
));

corps.push(H.h1("8. Les refus honnêtes et les limites"));
corps.push(H.body(`Refus enregistrés pendant la vérification de couverture : ${J.refusHonnetes.length > 0 ? J.refusHonnetes.join(" · ") : "aucun"}. Ces refus sont le comportement voulu : la construction refuse de répondre à ce que le graphe ne couvre pas plutôt que d'inventer.`));
corps.push(...J.limites.map((l) => H.body("Limite journalisée : " + l)));
corps.push(H.body("Limites de surface assumées : le linéariseur grammatical du noyau produit parfois des lemmes cassés (« L' our est un blanc », entité « our » pour ours) — c'est la sortie réelle du cerveau, conservée telle quelle dans ce journal plutôt que corrigée à la main. La trajectoire d'amélioration est documentée : renforcer le linéariseur et le vocabulaire de surface est la prochaine étape d'évolution du noyau."));

const doc = new Document({
  styles: H.styles(),
  sections: [
    { properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: H.buildCoverR1({
        title: "Journal d'autonomie de gen3",
        subtitle: "Cycle 2 : le noyau produit lui-même image, musique, voix, GIF et vidéo depuis son graphe",
        englishLabel: "AUTONOMY JOURNAL",
        metaLines: ["Auteur : gen3 — noyau cognitif Gen3ia (compositions brutes)", "Orchestrateur : scripts/cycle2-autonomie.ts", "Date : 4 décembre 2026"],
        footerLeft: "gen3ia", footerRight: "cycle 2 — 2026",
      }) },
    { properties: { type: SectionType.NEXT_PAGE, page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1701, right: 1417 }, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Journal d'autonomie de gen3 — cycle 2", size: 16, color: "90989F" })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
      children: corps },
  ],
});

H.ecrireDocument(doc, "/home/z/my-project/download/cycle2-autonome/journal-autonomie-gen3.docx");
