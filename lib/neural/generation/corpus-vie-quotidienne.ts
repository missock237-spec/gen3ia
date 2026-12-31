import type { PaireLangage } from "./corpus";

/**
 * CORPUS VIE QUOTIDIENNE — it.156 (demande utilisateur 2026-12-22 : « test
 * si le corpus manque d'information puis entraîne-le »).
 *
 * MESURE AVANT ENTRAÎNEMENT (banc-couverture-corpus.test.ts, cascade
 * complète, état propre) : 1/24 — 11 domaines du quotidien à 0/2 :
 * cuisine, météo, sport, santé pratique, droit pratique FR, finances
 * personnelles, bricolage, animaux, voyages, musique, sécurité internet,
 * démarches administratives FR. Le corpus historique (12 370 paires) est
 * focalisé sciences / dev-web / ML : la vie de tous les jours était un
 * trou mesuré, les questions tombaient sur des paires hors-sujet
 * (CIFAR-10, « ampoule grillée », hydrogen bonding).
 *
 * CONTENU : 24 paires canoniques — une par question sondée, chacune avec
 * le MOT ATTENDU du banc (vérification objectif) + une phrase honnête.
 * Motifs FR avec tokens DISTINCTIFS (les interrogatifs sont des stopwords
 * — P2-r) : « beurre », « ferment », « ligament »… portent le rappel.
 */

const ECRIRE = (theme: string, motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme,
});

export const CORPUS_VIE_QUOTIDIENNE: readonly PaireLangage[] = [
  // CUISINE
  ECRIRE(
    "vie-quotidienne:cuisine",
    "Qu'est-ce que la pâte feuilletée ?",
    "La pâte feuilletée est une pâte qui alterne des couches fines de beurre et de pâte : pliée et étalée plusieurs fois, elle gonfle au four en feuilles croustillantes.",
  ),
  ECRIRE(
    "vie-quotidienne:cuisine",
    "Qu'est-ce que la levure ?",
    "La levure est un ferment vivant (champignon microscopique) qui mange le sucre de la pâte et libère du gaz carbonique : le pain lève grâce à elle.",
  ),
  // MÉTÉO
  ECRIRE(
    "vie-quotidienne:meteo",
    "Qu'est-ce que l'effet de fœhn ?",
    "L'effet de fœhn est un vent de montagne sec et chaud : l'air perd sa pluie en montant la montagne, puis se réchauffe en descendant de l'autre côté.",
  ),
  ECRIRE(
    "vie-quotidienne:meteo",
    "Qu'est-ce que la rosée ?",
    "La rosée est la condensation de la vapeur d'eau de l'air en petites gouttes, la nuit, sur les surfaces refroidies comme l'herbe.",
  ),
  // SPORT
  ECRIRE(
    "vie-quotidienne:sport",
    "Qu'est-ce qu'un offside au football ?",
    "L'offside au football est le hors-jeu : un attaquant est pénalisé s'il est plus proche de la ligne de but que l'avant-dernier défenseur au moment où on lui passe le ballon.",
  ),
  ECRIRE(
    "vie-quotidienne:sport",
    "Qu'est-ce qu'un marathon ?",
    "Le marathon est une course à pied de 42,195 kilomètres, distance fixée par la fédération internationale au XXe siècle.",
  ),
  // SANTÉ PRATIQUE
  ECRIRE(
    "vie-quotidienne:sante",
    "Qu'est-ce que la tension artérielle ?",
    "La tension artérielle est la pression que le sang exerce sur la paroi des artères : deux chiffres la mesurent (systolique quand le cœur pousse, diastolique quand il se remplit).",
  ),
  ECRIRE(
    "vie-quotidienne:sante",
    "Qu'est-ce qu'une entorse ?",
    "Une entorse est une lésion d'un ligament : le ligament qui relie deux os s'étire ou se déchire quand l'articulation tourne trop loin.",
  ),
  // DROIT PRATIQUE FR
  ECRIRE(
    "vie-quotidienne:droit-fr",
    "Qu'est-ce qu'un bail de location ?",
    "Un bail de location est le contrat qui lie un propriétaire et son locataire : il fixe le loyer, la durée et les droits de chacun sur le logement.",
  ),
  ECRIRE(
    "vie-quotidienne:droit-fr",
    "Qu'est-ce que la prescription acquisitive ?",
    "La prescription acquisitive est le fait de devenir propriétaire après une possession longue et paisible d'un bien, sans titre : le droit français l'encadre strictement.",
  ),
  // FINANCES PERSONNELLES
  ECRIRE(
    "vie-quotidienne:finances",
    "Qu'est-ce qu'un livret A ?",
    "Le livret A est une épargne réglementée française : l'argent reste disponible, le taux est fixé par l'État et les intérêts sont exonérés d'impôt.",
  ),
  ECRIRE(
    "vie-quotidienne:finances",
    "Qu'est-ce que le taux d'usure ?",
    "Le taux d'usure est le taux de crédit maximum qu'un prêteur français peut proposer au-delà duquel le crédit est refusé, fixé chaque trimestre par la Banque de France.",
  ),
  // BRICOLAGE
  ECRIRE(
    "vie-quotidienne:bricolage",
    "Qu'est-ce qu'une cheville Molly ?",
    "La cheville Molly est une cheville à griffes pour plaque de plâtre : une fois en place, elle se déploie derrière la plaque et permet d'y visser une charge.",
  ),
  ECRIRE(
    "vie-quotidienne:bricolage",
    "Qu'est-ce que du mortier ?",
    "Le mortier est un mélange de sable, de ciment et d'eau : il colle les briques et les parpaings en durcissant.",
  ),
  // ANIMAUX
  ECRIRE(
    "vie-quotidienne:animaux",
    "Qu'est-ce que la mue du chat ?",
    "La mue du chat est le remplacement du poil : au printemps et à l'automne le pelage se renouvelle, d'où des mues abondantes à brosser.",
  ),
  ECRIRE(
    "vie-quotidienne:animaux",
    "Qu'est-ce qu'un rongeur ?",
    "Un rongeur est un mammifère aux incisives qui poussent sans fin : souris, rat, écureuil ou castor doivent les user en rongeant sans arrêt.",
  ),
  // VOYAGES
  ECRIRE(
    "vie-quotidienne:voyages",
    "Qu'est-ce que le décalage horaire ?",
    "Le décalage horaire est la fatigue due au fuseau franchi en avion : l'horloge interne du corps reste sur l'heure de départ quelques jours.",
  ),
  ECRIRE(
    "vie-quotidienne:voyages",
    "Qu'est-ce qu'une carte d'embarquement ?",
    "La carte d'embarquement est le document qui donne accès au vol : elle porte le siège, la porte d'embarquement et l'heure limite d'arrivée.",
  ),
  // MUSIQUE
  ECRIRE(
    "vie-quotidienne:musique",
    "Qu'est-ce qu'une gamme majeure ?",
    "Une gamme majeure suit des écarts de ton et demi-ton fixes (ton, ton, demi-ton, ton, ton, ton, demi-ton) : elle donne la sonorité « joyeuse » d'un morceau.",
  ),
  ECRIRE(
    "vie-quotidienne:musique",
    "Qu'est-ce qu'un tempo ?",
    "Le tempo est la vitesse d'exécution d'un morceau, mesurée en battements par minute : lent en adagio, rapide en presto.",
  ),
  // SÉCURITÉ INTERNET
  ECRIRE(
    "vie-quotidienne:securite-internet",
    "Qu'est-ce que le hameçonnage ?",
    "Le hameçonnage (phishing) est une arnaque par message qui imite un service de confiance pour voler le mot de passe ou la carte bancaire.",
  ),
  ECRIRE(
    "vie-quotidienne:securite-internet",
    "Qu'est-ce qu'un gestionnaire de mots de passe ?",
    "Un gestionnaire de mots de passe est un coffre-fort chiffré qui retient tous les mots de passe derrière un seul mot de passe maître fort.",
  ),
  // DÉMARCHES ADMINISTRATIVES FR
  ECRIRE(
    "vie-quotidienne:administratif-fr",
    "Qu'est-ce qu'un certificat d'immatriculation ?",
    "Le certificat d'immatriculation est la carte grise d'un véhicule : il identifie le propriétaire et le véhicule et s'obtient en ligne en France.",
  ),
  ECRIRE(
    "vie-quotidienne:administratif-fr",
    "Qu'est-ce qu'un avis d'imposition ?",
    "Un avis d'imposition est le document officiel envoyé chaque année par l'administration fiscale française : il récapitule l'impôt dû et sert de justificatif de revenus.",
  ),
];
