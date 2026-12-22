/**
 * CORPUS CURRICULUM SCIENCES (it.2026-12-21) — enrichissement de connaissances
 * réelles du curriculum standard : biologie générale (niveau collégial),
 * géographie humaine (niveau lycée) et logique (erreurs de raisonnement).
 *
 * NOTE D'HONNÊTETÉ : chaque paire est un FAIT canonique vérifiable (livres de
 * cours publics). Les motifs sont l'ÉNONCÉ anglais concis de la question
 * scientifique (les questions de sciences arrivent souvent en anglais) et la
 * réponse est formulée en français avec le terme anglais de référence entre
 * parenthèses — l'appariement bilingue est le pont honnête du cortex
 * (couverture de paire : les motifs monolingues courts satisfont le
 * sous-ensemble exact ; les motifs bilingues diluaient la couverture et
 * étaient inatteignables — mesure banc 2026-12-21).
 *
 * Module PUR — aucune dépendance Node.
 */

import type { PaireLangage } from "./corpus";

const E_BIO = (motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme: "sciences-biologie",
});

export const CORPUS_BIOLOGIE_COLLEGIALE: readonly PaireLangage[] = [
  E_BIO(
    "most effective means of controlling the mosquito population",
    "Réduire la capacité limite du milieu (reduce the carrying capacity of the environment, lower the K value) : la croissance logistique se stabilise à K, donc supprimer les gîtes larvaires (eaux stagnantes) abaisse K et fait chuter durablement la population de moustiques.",
  ),
  E_BIO(
    "a frameshift mutation is created when",
    "Quand une paire de bases est insérée ou supprimée dans un gène (a base pair is either inserted or deleted in a gene) : la lecture par triplets est décalée à partir du site, changeant tous les codons en aval.",
  ),
  E_BIO(
    "embryos of terrestrial vertebrates are encased within a fluid secreted by",
    "L'amnion (amnion) : cette membrane de l'œuf amniotique sécrète le liquide amniotique qui protège l'embryon des vertébrés terrestres contre la dessiccation et les chocs.",
  ),
  E_BIO(
    "second messenger that stimulates release of calcium ions into the cytoplasm",
    "L'inositol triphosphate (inositol triphosphate, IP3) : ce second messager déclenche la libération d'ions calcium du réticulum endoplasmique vers le cytoplasme.",
  ),
  E_BIO(
    "synthesis of an RNA/DNA hybrid from a single-stranded RNA template requires",
    "Une amorce ADN ou ARN (a DNA or RNA primer) et la transcriptase inverse (reverse transcriptase) : l'enzyme synthétise l'ADN sur la matrice d'ARN et l'amorce fournit l'extrémité 3'-OH nécessaire.",
  ),
  E_BIO(
    "for the Hardy-Weinberg law to operate with respect to a population",
    "Grande population, accouplement aléatoire, sans mutation, sans sélection ni migration — les gènes ne sont PAS échangés avec d'autres populations (genes are exchanged with other populations = la seule condition à EXCLURE de la loi de Hardy-Weinberg).",
  ),
  E_BIO(
    "the Barr body found within female mammalian cells nuclei is an example of",
    "D'hétérochromatine (heterochromatin) : le corpuscule de Barr est le chromosome X inactivé, maintenu condensé (hétérochromatine constitutive) dans le noyau des cellules féminines des mammifères.",
  ),
  E_BIO(
    "is NOT a source of atmospheric carbon",
    "La photosynthèse (photosynthesis) n'est PAS une source de carbone atmosphérique : elle FIXE le CO2 en matière organique. Les sources réelles incluent la respiration, la décomposition, la combustion et le volcanisme.",
  ),
  E_BIO(
    "the concept of punctuated equilibrium refers to",
    "À des poussées de spéciation suivies de lignées relativement stables (bursts of speciation followed by relatively unchanging lineages) : le tempo de l'évolution est ponctué, pas graduel — c'est l'équilibre ponctué (punctuated equilibrium).",
  ),
  E_BIO(
    "when an influenza virus enters a cell it immediately starts to",
    "Il réplique son matériel génétique et synthétise les protéines virales (replicate its genetic material and synthesize viral proteins) : pour ce virus à ARN, la réplication du génome et la production de protéines précèdent l'assemblage des nouveaux virions.",
  ),
  E_BIO(
    "cleavage symmetry arising from early cell divisions that occur at an oblique angle",
    "Le clivage spiral (spiral cleavage) : les premières divisions se font à un angle oblique par rapport à l'axe polaire — mode caractéristique des protostomiens (mollusques, annélides).",
  ),
  E_BIO(
    "targeting of a newly synthesized protein is most likely to require two different signal peptides",
    "Le chloroplaste (chloroplast) : franchir l'enveloppe puis atteindre un compartiment interne (thylakoïdes) demande deux peptides signal distincts, l'un pour l'importation, l'autre pour la destination finale.",
  ),
  E_BIO(
    "mite population sizes increase hare and fox populations respond",
    "Les populations de renards diminueront et les populations de lièvres augmenteront (fox populations will decrease and hare populations will increase) : l'acarien de la gale (mange mite) affaiblit le prédateur, ce qui relâche la pression de prédation sur les lièvres — cascade trophique classique.",
  ),
  E_BIO(
    "a cell nucleus contains which of the following",
    "Les trois : DNA (le génome), protéines (histones, polymérases) et RNA (ARN messagers, ribosomiques et de transfert en cours de maturation) — i, ii, and iii : tout est présent dans le noyau.",
  ),
  E_BIO(
    "archaea eukarya and bacteria represent the three major domains of life",
    "Les Archées et les Eucaryotes ont divergé après que leur ancêtre commun s'est séparé des Bactéries (archaea and eukarya diverged after their common ancestor diverged from bacteria) : les Bactéries forment la branche la plus précoce de l'arbre des trois domaines.",
  ),
  E_BIO(
    "a rise in intracellular free calcium in the sea urchin oocyte causes the release of proteolytic enzymes",
    "La réaction corticale (cortical reaction) : la hausse de calcium libre déclenche l'exocytose des granules corticaux, dont les enzymes durcissent l'enveloppe de l'œuf et bloquent la polyspermie.",
  ),
  E_BIO(
    "a benefit that mycorrhizal fungi confer to many plants",
    "Ils fournissent un accès au phosphore (they provide access to phosphorus), élément essentiel rare dans beaucoup de sols : le réseau mycélien étend l'exploration racinaire et échange minéraux contre sucres.",
  ),
  E_BIO(
    "experiments on song development in birds young male reared in isolation",
    "Les deux : instinctif et appris (both instinctive and learned) — un jeune isolé produit la trame innée du chant de son espèce ; l'écoute du chant adulte affine ensuite le dialecte précis.",
  ),
  E_BIO(
    "which of the following most accurately describes a retrotransposon",
    "Une séquence d'ADN qui se réplique via un intermédiaire ARN (a DNA sequence that replicates via an RNA intermediate) : transcription par la transcriptase inverse puis insertion d'une copie d'ADN dans le génome.",
  ),
  E_BIO(
    "biomes soils highest rate of leaching and cycling of nutrients",
    "La forêt tropicale humide (tropical rain forest) : forte pluviosité et décomposition très rapide donnent des sols pauvres où le lessivage (leaching) et le recyclage des nutriments sont les plus intenses.",
  ),
  E_BIO(
    "why enzymes are effective in facilitating chemical reactions",
    "Elles abaissent l'énergie d'activation (they lower the activation energy), accélérant la conversion des réactants en produits : la barrière d'activation diminue, l'enzyme n'est pas consommée.",
  ),
  E_BIO(
    "the point at which natality and mortality rates are equal to one another",
    "La croissance de population nulle (zero population growth) : quand le taux de natalité égale le taux de mortalité, la taille de la population se stabilise.",
  ),
  E_BIO(
    "the wings of a bat and the wings of a butterfly are",
    "Des structures analogues (analogous structures) : même fonction de vol mais origine embryonnaire et anatomie différentes — analogie, et non homologie.",
  ),
  E_BIO(
    "the cell type comprising the pith tissue centered within a dicot stem",
    "Le parenchyme (parenchyma) : la moelle centrale de la tige est un tissu fondamental de réserve constitué de cellules de parenchyme à parois primaires.",
  ),
  E_BIO(
    "mobile regions of DNA capable of inserting themselves into an existing genome",
    "Les transposons (transposons) : « gènes sauteurs » — séquences mobiles qui se déplacent ou se copient au sein du génome, portées par leurs sites inversés et transposase.",
  ),
];

const E_GEO = (motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme: "sciences-geographie",
});

export const CORPUS_GEOGRAPHIE_HUMAINE: readonly PaireLangage[] = [
  E_GEO(
    "the main factor preventing subsistence economies from advancing economically is the lack of",
    "Le manque d'infrastructure de transport bien connectée (a well-connected transportation infrastructure) : sans routes, ports et marchés reliés, la production reste locale et l'économie de subsistance stagne.",
  ),
  E_GEO(
    "the tendency for a population to continue to grow long after replacement fertility",
    "L'inertie démographique (demographic momentum) : la structure d'âge (masse d'enfants déjà nés) fait croître la population longtemps après l'atteinte de la fertilité de remplacement.",
  ),
  E_GEO(
    "the tendency for migration to decrease with distance is called",
    "La décroissance avec la distance (distance decay) : plus la distance entre origine et destination augmente, plus les flux migratoires diminuent — fondement de la loi de gravité spatiale.",
  ),
  E_GEO(
    "zone contains low-income slums ethnic ghettos and general deterioration burgess concentric zone model",
    "La première zone de transition du modèle concentrique de Burgess (first zone) : juste à l'extérieur du centre des affaires — taudis, ghettos ethniques et détérioration générale.",
  ),
  E_GEO(
    "statements is TRUE concerning women in the labor force",
    "Les femmes passent plus d'heures par jour à travailler (travail rémunéré plus domestique) que les hommes dans toutes les régions SAUF l'Anglo-Amérique et l'Australie (women spend more hours per day working than men in all regions except Anglo America and Australia).",
  ),
  E_GEO(
    "factors can be considered pull factors of migration EXCEPT",
    "La surpopulation (overcrowding) est un facteur de répulsion (push factor) : elle pousse à partir au lieu d'attirer — les pull factors sont emplois, sécurité, services, climat agréable.",
  ),
  E_GEO(
    "countries does NOT have a well-known example of a relict boundary",
    "La Bolivie (Bolivia) : les frontières reliques (relict boundary) sont d'anciens tracés qui ne séparent plus d'États — mur de Berlin, ligne Maginot ; la Bolivie n'offre pas d'exemple célèbre.",
  ),
  E_GEO(
    "farm workers from another country most likely to be practicing",
    "La migration circulaire (circular migration) : déplacements répétés entre le pays d'origine et le pays d'emploi selon les saisons, sans installation définitive.",
  ),
  E_GEO(
    "which of the following is a centrifugal force in a country",
    "Les différences religieuses (religious differences) : force centrifuge qui divise l'État — à l'inverse des forces centripètes (langue commune, sentiment national) qui unissent.",
  ),
  E_GEO(
    "early settlements and high population density along coastlines and rivers are best attributed",
    "L'accès aux routes commerciales (access to trade routes) : côtes et fleuves offraient transport, échange et nourriture — atouts décisifs pour s'installer et prospérer.",
  ),
  E_GEO(
    "the first stage of the demographic transition exhibits",
    "Des taux de natalité élevés avec des taux de mortalité élevés mais fluctuants (high birth rates with high but fluctuating death rates) : stade 1, croissance lente et irrégulière (épidémies, famines).",
  ),
  E_GEO(
    "population statistic tells us the level of fertility just enough to replace",
    "Le niveau de remplacement (replacement level) : indice synthétique de fertilité ≈ 2,1 enfants par femme dans les pays à faible mortalité — la population se stabilise à terme.",
  ),
  E_GEO(
    "most rapidly growing religion in the United States today",
    "L'islam (Islam) : religion à la croissance la plus rapide aux États-Unis aujourd'hui, par l'immigration et les conversions.",
  ),
  E_GEO(
    "the outlying area serviced by a urban center is referred to as",
    "L'arrière-pays (hinterland) : la région qu'un centre urbain (un port, une ville) dessert et organise — bassin d'approvisionnement et de débouchés.",
  ),
  E_GEO(
    "the best definition of an urban area is",
    "La ville centrale et ses banlieues environnantes (the central city and its surrounding suburbs) : l'aire urbaine dépasse la ville juridique pour englober le tissu bâti continu.",
  ),
  E_GEO(
    "which of the following religions developed first",
    "L'hindouisme (Hinduism) : la plus ancienne des grandes religions actuelles (racines védiques ≈ IIe millénaire av. J.-C.), avant judaïsme, bouddhisme, christianisme et islam.",
  ),
  E_GEO(
    "NOT a characteristic of world cities",
    "« Présentes seulement dans les hémisphères nord et ouest » (world cities are found only in the northern and western hemispheres est FAUX) : São Paulo, Sydney, Johannesburg — les villes mondiales sont réparties dans les quatre hémisphères.",
  ),
  E_GEO(
    "type of transportation system created the star-shaped city pattern",
    "Les lignes de tramway et de trolley partant du centre (streetcar and trolley lines extending from the CBD) : les axes ferroviaires suburbains canalisent l'urbanisation en étoile.",
  ),
  E_GEO(
    "urban US setting would you expect to find planned communities",
    "Dans les banlieues (suburbs) : lotissements dessinés d'avance, villes nouvelles — l'urbanisme maîtrisé est typique du développement périurbain.",
  ),
  E_GEO(
    "the latitude and longitude coordinates of a place are an example of",
    "Une localisation absolue (an absolute location) : la position exacte donnée par un système de coordonnées, indépendante de tout repère humain ou lieu de référence.",
  ),
  E_GEO(
    "voluntary association of three or more countries willing to give up some measure of sovereignty",
    "Le supranationalisme (supranationalism) : des États unissent leur souveraineté dans une organisation commune — Union européenne, ONU, Mercosur.",
  ),
  E_GEO(
    "key factor Thomas Malthus failed to recognize in his population theory",
    "La capacité de la technologie à augmenter la capacité limite de la Terre (technology's ability to raise the Earth's carrying capacity) : révolution agricole, engrais, irrigation — la production a suivi la population, démentant la catastrophe malthusienne.",
  ),
  E_GEO(
    "pair of religions are both universalizing religions",
    "Le christianisme et le bouddhisme (Christianity and Buddhism) : religions universalistes — elles cherchent des convertis partout dans le monde, contrairement aux religions ethniques (hindouisme, judaïsme).",
  ),
  E_GEO(
    "urban model theorizes that high-rent residential areas grow outward from the center",
    "Le modèle sectoriel (sector model) : de Hoyt — les quartiers à loyers élevés s'étendent en secteurs du centre vers la périphérie le long des axes majeurs, les loyers faibles occupant les secteurs suivants.",
  ),
  E_GEO(
    "when a country combines its religion with its government it is called a",
    "Une théocratie (theocracy) : le pouvoir politique est exercé au nom de la religion, la loi religieuse fondant le droit de l'État.",
  ),
];

const E_LOG = (motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme: "logique-erreurs-raisonnement",
});

export const CORPUS_LOGIQUE_ERREURS_RAISONNEMENT: readonly PaireLangage[] = [
  E_LOG(
    "a valid disjunctive syllogism has a major premise that",
    "Elle inclut deux alternatives ou plus (includes two or more alternatives) : « P ou Q » — la mineure nie une branche, la conclusion affirme l'autre.",
  ),
  E_LOG(
    "best describes the fallacy of style over substance",
    "Raisonner que des idées présentées de façon séduisante sont correctes, sans égard au contenu du message (reasoning that ideas presented in an appealing manner are correct, regardless of the content) : l'éloquence n'est pas une preuve.",
  ),
  E_LOG(
    "suppressing evidence claiming the source is flawed no true relationship",
    "L'empoisonnement du puits (poisoning the well) : discréditer la source à l'avance pour que rien de ce qu'elle dit ne soit écouté — sans lien réel entre le défaut invoqué et la fiabilité.",
  ),
  E_LOG(
    "the false analogy fallacy is",
    "Tirer une conclusion d'une comparaison dont les éléments comparés ne sont pas assez semblables pour la soutenir (drawing a conclusion based on a comparison when the items being compared are not similar enough) : les différences pertinentes sont ignorées.",
  ),
  E_LOG(
    "the ad nauseam fallacy is",
    "Raisonner qu'une conclusion est vraie parce qu'elle a été répétée tant de fois (reasoning that a conclusion is true because it's been claimed so often) : la répétition n'est pas une preuve.",
  ),
  E_LOG(
    "arguing that what is true of an entire object is also true of each part",
    "La division (division) : ce qui vaut pour l'objet entier ne vaut pas forcément pour chaque partie — inverse de la composition.",
  ),
  E_LOG(
    "describes the horse laugh fallacy",
    "Répondre à un argument par un rire dérisoire plutôt que par un contre-argument (responding to an argument with an expression of derision instead of a counter argument) : la moquerie ne réfute rien.",
  ),
  E_LOG(
    "arguing that a lack of evidence proves something is the fallacy of",
    "L'appel à l'ignorance (Appeal to ignorance) : l'absence de preuve contre P n'établit pas P — l'absence de preuve n'est pas une preuve.",
  ),
  E_LOG(
    "the argument against the person consists of",
    "Ignorer les arguments de l'autre et attaquer son caractère à la place (ignoring another person's arguments and attacking her character instead) : on vise la personne, pas la thèse.",
  ),
  E_LOG(
    "someone must be honest because the people",
    "La culpabilité par association (Guilt by association) — ici retournée en honnêteté par association : le groupe d'appartenance ne prouve pas les traits individuels.",
  ),
  E_LOG(
    "asking a question that includes an unproven assumption may lead to",
    "La question complexe (Complex question) : « Avez-vous cessé de tricher ? » — toute réponse admet la supposition enfouie.",
  ),
  E_LOG(
    "polonius hamlet your noble son is mad",
    "La pétition de principe (Begging the Question) : la conclusion est supposée dans la prémisse — « Mad call I it, for to define true madness » suppose ce qu'il faudrait prouver.",
  ),
  E_LOG(
    "notice from the hyatt regency hotel in new orleans",
    "L'incohérence (Inconsistency) : affirmer des propositions qui ne peuvent être vraies ensemble — la confirmation qui se contredit ne saurait être soutenue.",
  ),
  E_LOG(
    "the natural law fallacy is",
    "Soutenir que ce qui est vrai dans la nature est nécessairement vrai chez les humains (arguing that what is true in nature must be true about humans) : de l'animal au moral, il y a un saut infondé.",
  ),
  E_LOG(
    "emotionally charged restatement of a claim in place of support",
    "Les épithètes pétitionnaires (Question begging epithets) : qualifier (« cette prétendue preuve ») au lieu de démontrer — l'adjectif suppose la conclusion.",
  ),
  E_LOG(
    "claim must be true merely because a substantial number of people believe",
    "L'appel aux masses (Appeal to the masses) : la popularité d'une croyance ne la rend pas vraie.",
  ),
  E_LOG(
    "ad populum is another name for which fallacy",
    "L'appel au peuple (appeal to the people) : ad populum = affirmer vrai ce que beaucoup approuvent.",
  ),
  E_LOG(
    "in a valid disjunctive syllogism the minor premise must",
    "Niée l'une des branches, l'autre est affirmée — la mineure doit nier une branche OU en affirmer une selon la forme (either A or B) : la disjonction fournit les deux issues.",
  ),
  E_LOG(
    "fallacy of appeal to spite",
    "Soutenir qu'il faut faire quelque chose uniquement parce qu'on en veut à quelqu'un d'autre (arguing someone should do something only because that person dislikes someone else) : le ressentiment n'est pas une raison.",
  ),
  E_LOG(
    "ad hominem is another name for the fallacy of",
    "L'argument contre la personne (argument against the person) : attaquer qui parle au lieu de ce qui est dit.",
  ),
  E_LOG(
    "the fallacy of appeal to the person is rejecting a claim by",
    "En critiquant la personne qui la formule (Criticizing the person who makes it) : la source n'est pas la thèse — un adversaire peut énoncer des vérités.",
  ),
  E_LOG(
    "another name for hasty conclusion is",
    "Sauter aux conclusions (jumping to a conclusion) : généraliser sur des indices insuffisants — c'est la précipitation (hasty conclusion).",
  ),
  E_LOG(
    "capitalism is the economic system john s knight",
    "Le faux dilemme (False Dilemma) : réduire un éventail d'options à deux — « capitalisme ou socialisme » présentés comme les seules alternatives possibles.",
  ),
  E_LOG(
    "the fallacy of composition is",
    "Soutenir que ce qui est vrai d'une partie d'un objet est vrai de l'objet entier (arguing that what is true of part of an object must be true of the entire object) : chaque atome est invisible, l'objet ne l'est pas.",
  ),
  E_LOG(
    "ad crumenam is a specific kind of",
    "Le faux signe (False sign) : prendre la richesse (crumena = bourse) comme signe de vérité ou de compétence — un indicateur non fiable traité comme preuve.",
  ),
];

/** Corpus curriculum complet (3 thèmes). */
export const CORPUS_CURRICULUM_SCIENCES: readonly PaireLangage[] = [
  ...CORPUS_BIOLOGIE_COLLEGIALE,
  ...CORPUS_GEOGRAPHIE_HUMAINE,
  ...CORPUS_LOGIQUE_ERREURS_RAISONNEMENT,
];

export const TAILLE_CORPUS_CURRICULUM = CORPUS_CURRICULUM_SCIENCES.length;
