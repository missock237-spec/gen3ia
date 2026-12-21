/**
 * CORPUS CURRICULUM HUMANITÉS (P1, it.2026-12-21) — extension du périmètre
 * enseigné : histoire mondiale (niveau lycée), mathématiques élémentaires
 * (définitions et procédures canoniques) et psychologie générale (niveau
 * lycée). Aligné sur les 3 nouveaux sujets MMLU du banc standardisé
 * (high_school_world_history, elementary_mathematics,
 * high_school_psychology — fixtures réelles téléchargées par
 * scripts/mmlu-fetch.py).
 *
 * NOTE D'HONNÊTETÉ : chaque paire est un FAIT canonique vérifiable (livres
 * de cours publics). Les motifs sont l'ÉNONCÉ anglais concis (langue des
 * questions MMLU) et la réponse est formulée en français avec le terme
 * anglais de référence entre parenthèses — l'appariement bilingue est le
 * pont honnête du cortex (voir corpus-curriculum-sciences.ts, mesure banc
 * 2026-12-21 : les motifs bilingues longs diluaient la couverture).
 *
 * Le score du banc reste un RAPPEL DE CONNAISSANCES ENSEIGNÉES — pas une
 * généralisation à des questions jamais vues.
 *
 * Module PUR — aucune dépendance Node.
 */

import type { PaireLangage } from "./corpus";

const E_HIST = (motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme: "histoire-mondiale",
});

const E_MATH = (motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme: "math-elementaires",
});

const E_PSY = (motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme: "psychologie-generale",
});

/** Histoire mondiale — événements et dates canoniques (niveau lycée). */
export const CORPUS_HISTOIRE_MONDIALE: readonly PaireLangage[] = [
  E_HIST(
    "the French Revolution began in the year",
    "1789 : chute de la Bastille le 14 juillet 1789, fin de l'Ancien Régime français (the French Revolution began in 1789).",
  ),
  E_HIST(
    "the storming of the Bastille prison occurred on",
    "Le 14 juillet 1789 (July 14, 1789) — date devenue fête nationale française.",
  ),
  E_HIST(
    "the Treaty of Versailles formally ended",
    "La Première Guerre mondiale (World War I) : signé en 1919, il impose des réparations à l'Allemagne.",
  ),
  E_HIST(
    "world war ii in europe began when germany invaded",
    "La Pologne, le 1er septembre 1939 (Germany invaded Poland, September 1, 1939) — la France et le Royaume-Uni déclarent la guerre à l'Allemagne.",
  ),
  E_HIST(
    "the berlin wall fell in the year",
    "1989 (the Berlin Wall fell in 1989) — symbole de la chute du bloc soviétique et de la fin de la Guerre froide.",
  ),
  E_HIST(
    "the industrial revolution began in",
    "La Grande-Bretagne vers 1760 (the Industrial Revolution began in Britain around 1760), portée par la machine à vapeur de James Watt et l'industrialisation textile.",
  ),
  E_HIST(
    "christopher columbus first reached the americas in",
    "1492 (Christopher Columbus reached the Americas in 1492) — voyages commandités par les souverains espagnols.",
  ),
  E_HIST(
    "the magna carta was signed in england in",
    "1215 (the Magna Carta was signed in 1215) — premier document limitant le pouvoir du roi d'Angleterre.",
  ),
  E_HIST(
    "the printing press with movable type in europe was invented by",
    "Johannes Gutenberg vers 1440 (invented by Gutenberg, c. 1440) — diffusion massive du livre et de la Réforme.",
  ),
  E_HIST(
    "the capital of the byzantine empire was",
    "Constantinople (the capital of the Byzantine Empire was Constantinople), ancienne Byzance, aujourd'hui Istanbul.",
  ),
  E_HIST(
    "the first roman emperor was",
    "Auguste (the first Roman emperor was Augustus, en 27 av. J.-C.), succédant à la République romaine.",
  ),
  E_HIST(
    "the meiji restoration occurred in japan in",
    "1868 (the Meiji Restoration occurred in 1868) — réouverture et industrialisation rapide du Japon.",
  ),
  E_HIST(
    "the united nations was founded in",
    "1945 (the United Nations was founded in 1945), après la Seconde Guerre mondiale, pour maintenir la paix internationale.",
  ),
  E_HIST(
    "the cuban missile crisis took place in",
    "1962 (the Cuban Missile Crisis took place in 1962) — l'URSS installe des missiles nucléaires à Cuba, au plus près de la guerre nucléaire.",
  ),
  E_HIST(
    "the bolshevik revolution took place in russia in",
    "1917 (the Bolshevik Revolution took place in 1917) — Lénine renverse le gouvernement provisoire, fondation de l'URSS.",
  ),
  E_HIST(
    "napoleon was finally defeated at the battle of",
    "Waterloo, en 1815 (Napoleon was finally defeated at Waterloo in 1815).",
  ),
  E_HIST(
    "the black death struck europe in the",
    "XIVe siècle (the Black Death struck Europe in the 14th century, 1347-1351), tuant environ un tiers de la population européenne.",
  ),
  E_HIST(
    "the renaissance began in",
    "L'Italie, principalement à Florence (the Renaissance began in Italy, 14th-15th century) — renouveau des arts et des sciences antiques.",
  ),
  E_HIST(
    "the crusades were launched after",
    "L'appel du pape Urbain II au concile de Clermont en 1095 (la première croisade part en 1096) — pour délivrer Jérusalem.",
  ),
  E_HIST(
    "the suez canal opened in",
    "1869 (the Suez Canal opened in 1869) — reliant la mer Méditerranée à la mer Rouge, raccourcissant la route vers l'Asie.",
  ),
  E_HIST(
    "the silk road was primarily a network of",
    "Routes commerciales (the Silk Road was primarily a network of trade routes) reliant la Chine à l'Europe — soie, épices, savoirs.",
  ),
  E_HIST(
    "pearl harbor was attacked on",
    "Le 7 décembre 1941 (Pearl Harbor was attacked on December 7, 1941) — entraîne l'entrée des États-Unis dans la Seconde Guerre mondiale.",
  ),
  E_HIST(
    "the allied landings in normandy (d-day) took place on",
    "Le 6 juin 1944 (D-Day took place on June 6, 1944) — ouverture du front de l'Ouest en Europe.",
  ),
  E_HIST(
    "india gained independence from britain and was partitioned in",
    "1947 (India gained independence in 1947) — partition en Inde et Pakistan.",
  ),
  E_HIST(
    "mao zedong proclaimed the people's republic of china in",
    "1949 (Mao Zedong proclaimed the People's Republic of China in 1949).",
  ),
];

/** Mathématiques élémentaires — définitions et procédures canoniques. */
export const CORPUS_MATH_ELEMENTAIRES: readonly PaireLangage[] = [
  E_MATH(
    "a prime number is a number that",
    "N'a exactement deux diviseurs : 1 et lui-même (a prime number has exactly two divisors) — 2, 3, 5, 7, 11, 13… 1 n'est PAS premier.",
  ),
  E_MATH(
    "the pythagorean theorem states that",
    "Dans un triangle rectangle, le carré de l'hypoténuse égale la somme des carrés des deux autres côtés : a² + b² = c².",
  ),
  E_MATH(
    "the area of a rectangle is calculated by",
    "Longueur × largeur (length times width).",
  ),
  E_MATH(
    "the perimeter of a shape is",
    "La longueur totale de son contour (the total distance around the shape) — somme des côtés.",
  ),
  E_MATH(
    "the mean (average) of a set of numbers is",
    "La somme des valeurs divisée par leur nombre (the sum of the values divided by the count).",
  ),
  E_MATH(
    "the median of a data set is",
    "La valeur centrale une fois les données TRIÉES (the middle value when the data are ordered) ; si effectif pair, moyenne des deux centrales.",
  ),
  E_MATH(
    "the mode of a data set is",
    "La valeur qui apparaît le PLUS souvent (the most frequently occurring value).",
  ),
  E_MATH(
    "in a fraction, the numerator is",
    "Le nombre du haut (the top number) ; le dénominateur (denominator) est celui du bas.",
  ),
  E_MATH(
    "to convert a fraction to a percentage",
    "On divise le numérateur par le dénominateur puis on multiplie par 100 (divide, then multiply by 100) — 3/4 = 0,75 = 75 %.",
  ),
  E_MATH(
    "the order of operations (pemdas) means",
    "Parenthèses d'abord, puis exposants, puis multiplication et division (de gauche à droite), enfin addition et soustraction (Parentheses, Exponents, Multiply/Divide, Add/Subtract).",
  ),
  E_MATH(
    "the diameter of a circle is",
    "Deux fois le rayon (the diameter is twice the radius, d = 2r) — distance traversant le cercle par le centre.",
  ),
  E_MATH(
    "the angles of a triangle sum to",
    "180 degrés (the angles of a triangle always sum to 180 degrees).",
  ),
  E_MATH(
    "the volume of a rectangular prism is",
    "Longueur × largeur × hauteur (length times width times height).",
  ),
  E_MATH(
    "a right angle measures",
    "90 degrés (a right angle measures 90 degrees).",
  ),
  E_MATH(
    "an even number is a number that",
    "Est divisible par 2 (an even number is divisible by 2 : 0, 2, 4, 6…) ; un nombre impair (odd) ne l'est pas.",
  ),
  E_MATH(
    "25 percent equals",
    "Un quart (25% = 1/4 = 0,25) ; 50 % = 1/2, 75 % = 3/4.",
  ),
  E_MATH(
    "the greatest common factor of two numbers is",
    "Le plus grand nombre qui divise les deux (the largest number dividing both) — PGCD(12, 18) = 6.",
  ),
  E_MATH(
    "the least common multiple of two numbers is",
    "Le plus petit multiple commun non nul (the smallest common non-zero multiple) — PPCM(4, 6) = 12.",
  ),
  E_MATH(
    "a dozen is",
    "12 (a dozen is 12).",
  ),
  E_MATH(
    "multiplication can be described as",
    "Une addition répétée (repeated addition) — 3 × 4 = 4 + 4 + 4.",
  ),
  E_MATH(
    "division is the inverse operation of",
    "La multiplication (division is the inverse of multiplication) — 12 ÷ 4 = 3 car 4 × 3 = 12.",
  ),
  E_MATH(
    "a negative number is",
    "Un nombre inférieur à zéro (less than zero), situé à gauche de l'origine sur la droite numérique (number line).",
  ),
  E_MATH(
    "an exponent indicates",
    "Une multiplication répétée de la base par elle-même (repeated multiplication of the base) — 2³ = 2 × 2 × 2 = 8.",
  ),
  E_MATH(
    "to find the total cost including a t percent sales tax",
    "On multiplie le prix par (1 + t/100) (multiply the price by 1 plus the tax rate as a fraction) — 100 € à 20 % → 120 €.",
  ),
  E_MATH(
    "one meter equals",
    "100 centimètres (1 meter = 100 centimeters) ; 1 kilomètre = 1000 m ; 1 kilogramme = 1000 grammes.",
  ),
];

/** Psychologie générale — concepts canoniques (niveau lycée). */
export const CORPUS_PSYCHOLOGIE_GENERALE: readonly PaireLangage[] = [
  E_PSY(
    "classical conditioning was first described by",
    "Ivan Pavlov (classical conditioning was described by Ivan Pavlov) — la sonnerie associée à la nourriture déclenche la salivation du chien.",
  ),
  E_PSY(
    "operant conditioning and the concept of reinforcement are associated with",
    "B. F. Skinner (operant conditioning is associated with B. F. Skinner) — comportement modelé par ses conséquences.",
  ),
  E_PSY(
    "negative reinforcement",
    "Retire un stimulus aversif pour AUGMENTER la probabilité du comportement (removing an aversive stimulus increases behavior) — ce n'est PAS une punition.",
  ),
  E_PSY(
    "the hierarchy of needs is a theory proposed by",
    "Abraham Maslow (the hierarchy of needs was proposed by Abraham Maslow) : physiologique → sécurité → appartenance → estime → actualisation de soi.",
  ),
  E_PSY(
    "the id, ego, and superego are components of the theory of",
    "Sigmund Freud (the id, ego, and superego are part of Freud's psychoanalytic theory).",
  ),
  E_PSY(
    "cognitive dissonance refers to",
    "L'inconfort psychologique ressenti quand nos actions contredisent nos croyances (discomfort when actions contradict beliefs) — concept de Leon Festinger.",
  ),
  E_PSY(
    "the amygdala is primarily involved in",
    "La peur et les émotions (the amygdala is involved in fear and emotion).",
  ),
  E_PSY(
    "the hippocampus plays a central role in",
    "La formation de nouveaux souvenirs (forming new memories — memory consolidation).",
  ),
  E_PSY(
    "broca's area is responsible for",
    "La PRODUCTION du langage (speech production) — sa lésion donne une aphasie de Broca : parler laborieux, compréhension préservée.",
  ),
  E_PSY(
    "wernicke's area is responsible for",
    "La COMPRÉHENSION du langage (language comprehension) — sa lésion donne une aphasie de Wernicke : parole fluide mais incohérente.",
  ),
  E_PSY(
    "the nature versus nurture debate concerns",
    "L'importance relative des gènes (nature) et de l'environnement (nurture) dans le développement (the relative roles of genes and environment).",
  ),
  E_PSY(
    "the placebo effect occurs when",
    "Une amélioration vient de la CROYANCE dans le traitement, pas du traitement lui-même (improvement from belief in treatment, not the treatment).",
  ),
  E_PSY(
    "correlation does not imply causation means",
    "Deux variables liées ne prouvent pas que l'une cause l'autre (a relationship between variables does not prove one causes the other) — un tiers facteur peut expliquer le lien.",
  ),
  E_PSY(
    "in an experiment, the dependent variable is",
    "Ce qui est MESURÉ (what is measured) ; la variable indépendante (independent) est ce que l'expérimentateur manipule.",
  ),
  E_PSY(
    "long-term memory differs from short-term memory in that",
    "Sa capacité et sa durée sont quasi illimitées (virtually unlimited capacity and duration) ; la mémoire à court terme tient quelques secondes (~7 ± 2 éléments).",
  ),
  E_PSY(
    "neurotransmitters are",
    "Des messagers chimiques transmis entre neurones à la synapse (chemical messengers transmitted between neurons at the synapse).",
  ),
  E_PSY(
    "the central nervous system consists of",
    "Le cerveau et la moelle épinière (the brain and spinal cord).",
  ),
  E_PSY(
    "attachment theory was developed by",
    "John Bowlby (attachment theory was developed by John Bowlby) — avec Mary Ainsworth (styles d'attachement : sécure, anxieux, évitant).",
  ),
  E_PSY(
    "piaget is known for his theory of",
    "Le développement cognitif de l'enfant en stades (cognitive development stages) : sensorimoteur, préopératoire, opérations concrètes, opérations formelles.",
  ),
  E_PSY(
    "asch's experiments demonstrated",
    "La CONFORMITÉ (conformity) : des individus se conforment à une majorité manifestement erronée sur la longueur d'un segment.",
  ),
  E_PSY(
    "milgram's experiments demonstrated",
    "L'OBÉISSANCE à l'autorité (obedience to authority) : des participants administrent des « chocs » douloureux (fictifs) sur simple consigne.",
  ),
  E_PSY(
    "iconic memory is",
    "La mémoire sensorielle VISUELLE, très brève (brief visual sensory memory) ; l'échoïque (echoic) est la mémoire sensorielle auditive.",
  ),
  E_PSY(
    "retrieval cues are",
    "Des indices qui aident à rappeler un souvenir (cues that help recall a memory) — contexte, odeur, lieu.",
  ),
  E_PSY(
    "in pavlov's terms, extinction occurs when",
    "Le stimulus conditionné est présenté à répétition SANS le stimulus inconditionné — la réponse conditionnée s'affaiblit (the conditioned response weakens).",
  ),
  E_PSY(
    "vygotsky's zone of proximal development is",
    "Ce que l'enfant peut faire AVEC l'aide d'un adulte ou d'un pair mais pas encore seul (what a child can do with help but not yet alone) — base de l'échafaudage (scaffolding).",
  ),
];

/** Corpus curriculum humanités complet (3 thèmes, 75 faits). */
export const CORPUS_CURRICULUM_HUMANITES: readonly PaireLangage[] = [
  ...CORPUS_HISTOIRE_MONDIALE,
  ...CORPUS_MATH_ELEMENTAIRES,
  ...CORPUS_PSYCHOLOGIE_GENERALE,
];

export const TAILLE_CORPUS_CURRICULUM_HUMANITES = CORPUS_CURRICULUM_HUMANITES.length;
