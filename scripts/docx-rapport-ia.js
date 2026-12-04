/* Tâche 5 — Rapport détaillé : l'évolution de l'intelligence artificielle.
 * Structure : couverture R1 (section 1) + TOC romain (section 2) + corps arabe (section 3). */
const H = require("./docx-helpers");
const {
  Document, Paragraph, TextRun, Header, Footer, PageNumber, NumberFormat,
  AlignmentType, TableOfContents, SectionType, PageBreak,
} = H;

const titre = "L'évolution de l'intelligence artificielle";
const sousTitre = "Des origines symboliques aux systèmes génératifs et multimodaux";
const meta = [
  "Rapport préparé par : gen3 — le noyau cognitif de la plateforme Gen3ia",
  "Date : 4 décembre 2026",
  "Objet : panorama historique, technique et prospectif",
];
const pied = ["gen3ia", "Rapport détaillé — 2026"];

const corps = [];
corps.push(H.h1("Résumé exécutif"));
corps.push(H.body("L'intelligence artificielle (IA) a parcouru, en une quinzaine de décennies de recherches et une dizaine d'années d'industrialisation, un chemin qui la conduit des règles logiques écrites à la main vers des systèmes entraînés sur des millions d'exemples capables de rédiger, dessiner, coder, parler et écouter. Ce rapport retrace cette évolution en cinq grandes phases : la naissance symbolique (1943-1956), les hivers de l'IA et l'ère des systèmes experts (1956-1990), l'essor de l'apprentissage statistique (1990-2012), la révolution du deep learning (2012-2020) et l'ère des grands modèles de langage et de la multimodalité (2020-2026)."));
corps.push(H.body("Le message central du rapport est double. D'une part, chaque saut de performance de l'IA a été rendu possible par la conjonction de trois ingrédients : un cadre mathématique, une masse de données et une puissance de calcul disponible ; lorsqu'un de ces ingrédients manquait, la discipline a traversé des périodes dites d'« hiver », où les financements et les espoirs se repliaient en même temps. D'autre part, la période 2020-2026, dominée par les modèles de type Transformer et les architectures multimodales, a déplacé la frontière du débat : la question n'est plus seulement la capacité technique des systèmes, mais leur fiabilité, leur gouvernance et leur coût énergétique. La conclusion ouvre sur la période qui vient : agents autonomes, modèles spécialisés embarqués, et traces d'apprentissage continu, dont le présent projet gen3ia est un exemple concret à petite échelle."));

corps.push(H.h1("1. Naissance du concept (1943-1956)"));
corps.push(H.body("Les fondations théoriques précèdent de peu la naissance officielle de la discipline. En 1943, le neurophysiologiste Warren McCulloch et le logicien Walter Pitts proposent le premier modèle mathématique d'un neurone artificiel : une fonction logique pondérée imitant la façon dont un neurone biologique agrège ses signaux d'entrée. Ce modèle, purement papier, montre qu'un réseau de neurones formels peut en principe calculer n'importe quelle fonction logique. En 1950, Alan Turing publie « Computing Machinery and Intelligence », où il substitue à la question philosophique « les machines peuvent-elles penser ? » un test opérationnel : si un interrogateur ne distingue plus la machine de l'humain dans une conversation à l'aveugle, la conversation suffit à créditer la machine d'intelligence."));
corps.push(H.body("Le terme « intelligence artificielle » lui-même est forgé lors de la conférence de Dartmouth, en été 1956, organisée par John McCarthy, Marvin Minsky, Nathaniel Rochester et Claude Shannon. Les participants y présentent un programme de jeu d'échecs, un prouveur de théorèmes logique et des projets de réseaux neuronaux. La période qui suit est marquée par un optimisme considérable : les pionniers annoncent, dans les années soixante, que des machines « penseront comme un humain » dans une génération. En 1958, Frank Rosenblatt réalise le perceptron, premier réseau neuronal entraînable matériellement, capable d'apprendre à classifier des formes simples à partir d'exemples — le germe de tout ce qui suivra, bien qu'il faille attendre des décennies pour que la méthode montre son potentiel."));

corps.push(H.h1("2. Les hivers de l'IA et l'ère des systèmes experts (1956-1990)"));
corps.push(H.body("Les promesses des années cinquante et soixante ne sont pas tenues au rythme annoncé. Le rapport Lighthill de 1973, commandé au Royaume-Uni, conclut que les réalisations de l'IA ne répondent pas aux ambitions déclarées ; les financements gouvernementaux se réduisent fortement. Aux États-Unis, le livre « Perceptrons » de Minsky et Papert (1969) avait déjà montré les limites mathématiques des réseaux à une seule couche, incapables de résoudre des problèmes simples comme le XOR : les crédits versés aux réseaux neuronaux s'effondrent pendant quatorze ans. Cette période de désillusion, la première « hiver de l'IA », s'étend grosso modo de 1974 à 1980."));
corps.push(H.body("Le réchauffement des années quatre-vingt vient d'une approche différente : les systèmes experts. L'idée est d'extraire des experts humains leurs règles de décision — des milliers de règles de la forme « si symptôme A et symptôme B alors hypothèse C » — et de les faire exécuter par un moteur d'inférence. Le système MYCIN, développé à Stanford, démontre la démarche en diagnostic des infections sanguines. Des entreprises naissent pour commercialiser ces systèmes, et les entreprises industrielles s'équipent. Mais deux limites structurelles réapparaissent : la maintenance d'une base de règles devient colossale dès qu'elle dépasse quelques milliers d'entrées, et les systèmes ne savent pas raisonner sur ce qui n'a pas été explicitement codé. La deuxième hiver (1987-1993) suit l'effondrement du marché des machines LISP. La leçon de ces deux hivers reste centrale aujourd'hui : une architecture qui ne tire pas ses connaissances de données réelles plafonne vite à la taille de ce qu'un humain peut écrire."));

corps.push(H.h1("3. L'apprentissage statistique et le big data (1990-2012)"));
corps.push(H.body("Les années quatre-vingt-dix inversent la philosophie : plutôt que d'écrire les règles, on laisse la machine les déduire de grandes quantités d'exemples. Les méthodes statistiques — arbres de décision, machines à vecteurs de support, apprentissage bayésien — remplacent les moteurs d'inférence. Deux événements publics marquent ce changement de paradigme aux yeux du grand monde. En 1997, le superordinateur Deep Blue de IBM bat Garry Kasparov, champion du monde d'échecs, non par un raisonnement général mais par une force de calcul brut couplée à des fonctions d'évaluation soigneusement réglées. La même décennie voit le web se déployer : chaque page, chaque clic, chaque transaction devient un exemple d'apprentissage potentiel."));
corps.push(H.body("Cette décennie établit aussi la culture d'évaluation par mesure — le principe qui guide encore l'ingénierie actuelle, y compris ce projet : un système n'est valable que si ses taux de réussite sont mesurés sur des bancs reproductibles. C'est durant cette période que se formalisent les protocoles de référence (jeux de données partagés, métriques standard, comparaisons publiées), sans lesquels la vague suivante n'aurait pas été crédible. Enfin, en 2006, Geoffrey Hinton et ses collègues publient la méthode d'entraînement par pré-entraînement couche à couche des réseaux profonds, qui rend à nouveau les réseaux neuronaux multi-couches entraînables — le signal d'un retour du paradigme neuronal attendu depuis 1986 et l'algorithme de rétropropagation popularisé par Rumelhart, Hinton et Williams."));

corps.push(H.h1("4. La révolution du deep learning (2012-2020)"));
corps.push(H.body("Le basculement observable arrive en 2012. Au concours ImageNet de classification d'images, le réseau AlexNet de Krizhevsky, Sutskever et Hinton réduit l'erreur de classification de plus de dix points par rapport aux méthodes concurrentes, grâce à trois ingrédients réunis pour la première fois à cette échelle : un réseau convolutif profond, un jeu de données d'un million d'images étiquetées, et des processeurs graphiques (GPU) pour l'entraînement. Dans les années qui suivent, les mêmes recettes dépassent les performances humaines sur la reconnaissance d'images (2015) et la lecture de la parole (2016)."));
corps.push(H.body("En 2016, AlphaGo de DeepMind bat le champion du monde de go Lee Sedol — jeu longtemps considéré hors de portée des machines en raison de son espace de combinaisons astronomique. AlphaGo combine réseaux neuronaux et recherche arborescente, puis sa version suivante, AlphaZero, apprend le go, les échecs et le shogi sans aucune partie humaine, uniquement par auto-apprentissage. Sur le plan du langage, les modèles séquentiels (RNN, LSTM) permettent la traduction automatique neuronale à partir de 2016, mais plafonnent sur les longs contextes. Le jalon décisif arrive en 2017 : l'article « Attention Is All You Need » de Vaswani et collègues introduit l'architecture Transformer, fondée exclusivement sur le mécanisme d'attention, parallélisable et stable à grande échelle. Toute la période suivante découle de cette publication."));

corps.push(H.h1("5. L'ère des grands modèles de langage (2020-2026)"));
corps.push(H.body("En 2020, GPT-3 (OpenAI) monte à 175 milliards de paramètres et démontre l'émergence de capacités inattendues : un modèle entraîné uniquement à prédire le mot suivant peut résumer, traduire, répondre et même écrire du code, sans entraînement spécifique pour ces tâches — le phénomène d'apprentissage en contexte (few-shot prompting). En novembre 2022, ChatGPT met cette technologie entre les mains du grand public : cent millions d'utilisateurs en deux mois, soit l'adoption la plus rapide jamais mesurée pour un produit numérique. En 2023, les modèles de la génération suivante (GPT-4, Claude, Llama en source ouverte) prolongent le mouvement : raisonnement multi-étapes, fenêtres de contexte longues, appels d'outils."));
corps.push(H.body("Cette période voit aussi se constituer une chaîne industrielle complète : fabriques de puces spécialisées, cloud d'entraînement, jeux de données, évaluation de sécurité, plateformes d'application. Les coût d'entraînement d'un modèle de pointe se comptent en dizaines de millions de dollars, ce qui concentre la capacité aux grands acteurs, tandis que la publication de modèles ouverts performants (Llama, Mistral, Qwen) maintient un écosystème accessible. Enfin, les techniques d'alignement — apprentissage par renforcement à partir de retours humains (RLHF), vérification de sortie, portes de cohérence — deviennent un champ d'ingénierie à part entière : répondre n'est plus suffisant, il faut répondre juste, vérifiable et utile."));

corps.push(H.h1("6. Multimodalité et agents (2023-2026)"));
corps.push(H.body("Depuis 2023, la frontière se déplace vers la multimodalité : un seul modèle lit et produit du texte, des images, de l'audio et de la vidéo. La génération d'images (diffusion latente), de voix synthétiques naturelles, et de courtes vidéos cinématographiques devient accessible par API — c'est précisément la chaîne utilisée dans ce projet pour produire et vérifier les livrables multimédias. En parallèle, le paradigme d'agent émerge : le modèle ne se contente pas de répondre, il planifie, appelle des outils, vérifie son propre résultat et recommence en cas d'échec. Les boucles observer-corrigé-recommencer deviennent des architectures logicielles standard."));
corps.push(H.body("Le tableau ci-dessous récapitule les jalons retenus dans ce rapport."));
corps.push(H.titreTableau("Tableau 1 — Jalons principaux de l'évolution de l'IA"));
corps.push(H.tableau(
  ["Année", "Jalon", "Portée"],
  [
    ["1943", "Modèle de neurone formel (McCulloch-Pitts)", "Fondation mathématique des réseaux"],
    ["1950", "Test de Turing", "Critère opérationnel d'intelligence"],
    ["1956", "Conférence de Dartmouth", "Naissance du terme et du champ"],
    ["1958", "Perceptron de Rosenblatt", "Premier apprentissage par exemples"],
    ["1969-1980", "« Perceptrons », rapport Lighthill", "Premier hiver de l'IA"],
    ["1980-1987", "Systèmes experts (MYCIN...)", "Industrialisation des règles écrites"],
    ["1987-1993", "Effondrement du marché LISP", "Second hiver de l'IA"],
    ["1997", "Deep Blue bat Kasparov", "Recherche brute sur les jeux"],
    ["2006", "Pré-entraînement profond (Hinton)", "Retour des réseaux multicouches"],
    ["2012", "AlexNet gagne ImageNet", "Bascule deep learning + GPU"],
    ["2016", "AlphaGo bat Lee Sedol", "Apprentissage par renforcement"],
    ["2017", "Architecture Transformer", "Base des LLM actuels"],
    ["2020", "GPT-3", "Capacités émergentes à grande échelle"],
    ["2022", "ChatGPT", "Adoption grand public massive"],
    ["2023-2026", "Multimodalité, agents, vérification", "Production et contrôle multimodaux"],
  ],
  [14, 46, 40]
));

corps.push(H.h1("7. Enjeux et limites actuelles"));
corps.push(H.h2("7.1 Fiabilité et vérité"));
corps.push(H.body("Les grands modèles restent sujet aux erreurs plausibles : ils produisent des réponses fluides parfois fausses (« hallucinations »). La réponse d'ingénierie est la vérification systématique : comparaison avec un corpus de référence, portes de cohérence avant publication, contrôle grammatical et logique de surface. Ce projet applique concrètement ce principe : chaque texte produit par le moteur de construction est vérifié (majuscule, ponctuation, contradiction avec le corpus appris) avant d'être accepté, et une réponse non conforme est dégradée ou refusée plutôt que livrée."));
corps.push(H.h2("7.2 Coût énergétique et environnement"));
corps.push(H.body("L'entraînement et l'inférence des grands modèles consomment une énergie non négligeable ; l'industrialisation des centres de données dédiés pose des questions de réseau électrique et de refroidissement. Les réponses en cours incluent des modèles plus petits et spécialisés, la quantification, l'inférence locale sur terminaux, et des stratégies d'apprentissage continu qui réutilisent un socle entraîné plutôt que de reprendre de zéro — l'approche incrémentale adoptée par gen3 (petits lots, mesure avant/après) illustre cette économie à échelle de démonstration."));
corps.push(H.h2("7.3 Gouvernance et droit"));
corps.push(H.body("Le cadre juridique se construit : réglementation européenne sur les systèmes à risque, obligations de transparence des contenus générés, débats sur les droits d'auteur des données d'entraînement. Pour les systèmes autonomes, la question clé est la traçabilité : savoir quelle donnée a produit quelle réponse. L'architecture de gen3 répond par la justification complète de chaque réponse construite (nœuds du graphe, faits, statuts) — un exemple de conception « traçable par construction »."));

corps.push(H.h1("8. Perspectives"));
corps.push(H.body("Trois trajectoires dominent l'horizon immédiat. La première est l'intégration : l'IA ne sera plus un produit isolé mais une couche dans les outils quotidiens — bureautique, éducation, santé, industrie. La deuxième est la spécialisation : aux côtés des modèles généralistes géants, une floraison de modèles compacts embarqués, entraînés sur des domaines précis, moins coûteux et plus vérifiables. La troisième est l'apprentissage continu : des systèmes qui apprennent de chaque interaction sous contrôle — journalisation des échecs, génération de données correctives, bancs de non-régression avant promotion. C'est le chemin suivi par ce projet : données de qualité générées avec des services de référence, entraînement par lots mesuré, vérification à chaque réponse, et propositions d'un système d'auto-évolution encadré présentées dans un document séparé."));
corps.push(H.body("En conclusion, l'histoire de l'IA n'est ni une ligne ascendante continue ni une suite de ruines : c'est une alternance d'hivers et de printemps déterminée par la disponibilité simultanée de théorie, de données et de calcul. La période actuelle, riche sur les trois plans, laisse prévoir des gains continus mais met la charge du progrès sur la fiabilité et la gouvernance — exactement les chantiers où un système modeste mais rigoureux, mesuré et vérifiable à chaque étape, a un rôle à jouer."));

// ── Assemblage : couverture / TOC (romain) / corps (arabe) ──
const doc = new Document({
  styles: H.styles(),
  sections: [
    {
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: H.buildCoverR1({ title: titre, subtitle: sousTitre, englishLabel: "ARTIFICIAL INTELLIGENCE REPORT", metaLines: meta, footerLeft: pied[0], footerRight: pied[1] }),
    },
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1701, right: 1417 }, pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN } },
      },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
      children: [
        new Paragraph({ spacing: { before: 200, after: 200 }, children: [new TextRun({ text: "Table des matières", bold: true, size: 32 })] }),
        new TableOfContents("Sommaire", { hyperlink: true, headingStyleRange: "1-2" }),
        new Paragraph({ spacing: { before: 160 }, children: [new TextRun({ text: "Note : après ouverture dans Word, faites un clic droit sur la table puis « Mettre à jour les champs » pour actualiser les numéros de page.", italics: true, size: 18, color: "808080" })] }),
      ],
    },
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1701, right: 1417 }, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } },
      },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "L'évolution de l'intelligence artificielle — gen3ia", size: 16, color: "90989F" })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
      children: corps,
    },
  ],
});

H.ecrireDocument(doc, "/home/z/my-project/download/gen3-taches/tache5-rapport-evolution-ia.docx");
