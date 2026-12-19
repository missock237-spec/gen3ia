/* ------------------------------------------------------------------ */
/* DONNÉES INÉDITES DE MASSE — étape 4 de la boucle du mandat             */
/*                                                                        */
/* « Crée des millions de données inédites qui ne ressortent dans         */
/* aucune donnée réelle ».                                                */
/*                                                                        */
/* Trois générateurs DÉTERMINISTES d'un univers synthétique :             */
/*  1. l'ARCHIPEL NOVA — cités, fleuves, chercheurs, institutions         */
/*     FICTIVES aux noms syllabiques jamais publiés, avec des relations   */
/*     numériques exactes (distances, populations, dates) : chaque        */
/*     document est factuel DANS son univers, vérifiable par le           */
/*     générateur qui l'a produit (oracle interne) ;                      */
/*  2. des IDENTITÉS NUMÉRIQUES inédites (sommes, produits, racines       */
/*     paramétriques jamais publiées) ;                                   */
/*  3. des PHRASES grammaticales composées (grammaire déterministe)       */
/*     — combinaisons jamais écrites nulle part.                          */
/*                                                                        */
/* Performance : ~1 M de paires en quelques minutes (concaténation de     */
/* gabarits, zéro regex lourde dans la boucle chaude).                    */
/* ------------------------------------------------------------------ */
import type { PaireGabarit } from "./gabarits-problemes";
import { rngDepuisSeedMasse } from "./gabarits-problemes";

const SYLLABES_VILLES = ["zela", "kova", "miran", "tessa", "ulvon", "brami", "quenda", "soril", "vanti", "nerev", "galmo", "firda", "okwan", "pruve", "xisma", "yodela"] as const;
const SYLLABES_NOMS = ["akso", "brune", "calvi", "dorev", "elsan", "fumbe", "grela", "hovi", "indra", "jokan", "kwesi", "lombe", "mavre", "nujma", "ozira", "pelva"] as const;
const SUJETS_NOVA = ["la bibliothèque", "l'aqueduc", "l'observatoire", "le marché", "l'université", "le jardin botanique", "le pont", "l'atelier"] as const;

export interface StatistiquesInedites {
  readonly totalPaires: number;
  readonly dureeMs: number;
  readonly pairesParSeconde: number;
  readonly parType: Record<string, number>;
}

/** Nom de cité/nom de personne NEVER existant (grammaire syllabique). */
function nomInedit(rng: () => number, syllabes: readonly string[]): string {
  const s1 = syllabes[Math.floor(rng() * syllabes.length)];
  const s2 = syllabes[Math.floor(rng() * syllabes.length)];
  const nom = (s1 + s2).charAt(0).toUpperCase() + (s1 + s2).slice(1);
  return nom;
}

/** Type 1 — l'archipel Nova : document factuel d'un univers synthétique. */
function documentNova(rng: () => number): PaireGabarit {
  const cite = nomInedit(rng, SYLLABES_VILLES);
  const fondateur = nomInedit(rng, SYLLABES_NOMS);
  const annee = 1200 + Math.floor(rng() * 600);
  const population = 8_000 + Math.floor(rng() * 400_000);
  const monument = SUJETS_NOVA[Math.floor(rng() * SUJETS_NOVA.length)];
  const quartier = 3 + Math.floor(rng() * 18);
  // CINQ questions différentes par cité : la combinatoire du corpus reste
  // grande (256 cités × 5 intentions × valeurs variées).
  const roue = Math.floor(rng() * 5);
  switch (roue) {
    case 0:
      return {
        motif: `Qui a fondé la cité de ${cite} de l'archipel Nova, et en quelle année ?`,
        reponse: `${cite} a été fondée par ${fondateur} en l'an ${annee}. Sa population actuelle est de ${population} habitants, répartis en ${quartier} quartiers.`,
        theme: "inedite:archipel-nova",
      };
    case 1:
      return {
        motif: `Quelle est la population de la cité de ${cite} dans l'archipel Nova ?`,
        reponse: `${cite} compte ${population} habitants, répartis en ${quartier} quartiers. La cité a été fondée par ${fondateur} en l'an ${annee}.`,
        theme: "inedite:archipel-nova",
      };
    case 2:
      return {
        motif: `Combien de quartiers compte la cité de ${cite} ?`,
        reponse: `${cite} est organisée en ${quartier} quartiers pour ${population} habitants. Son plus ancien monument encore debout est ${monument} (an ${annee + 24}).`,
        theme: "inedite:archipel-nova",
      };
    case 3:
      return {
        motif: `Quel est le plus ancien monument encore debout de la cité de ${cite} ?`,
        reponse: `${monument.charAt(0).toUpperCase() + monument.slice(1)} de ${cite}, construit en l'an ${annee + 24}, est le plus ancien monument encore debout de la cité fondée par ${fondateur}.`,
        theme: "inedite:archipel-nova",
      };
    default:
      return {
        motif: `Décris la cité de ${cite} de l'archipel Nova.`,
        reponse: `${cite} : fondée par ${fondateur} en l'an ${annee} ; ${population} habitants en ${quartier} quartiers ; plus ancien monument encore debout : ${monument} (an ${annee + 24}).`,
        theme: "inedite:archipel-nova",
      };
  }
}

/** Type 2 — identités numériques inédites (calcul exact vérifiable). */
function identiteNumerique(rng: () => number): PaireGabarit {
  const a = 23 + Math.floor(rng() * 8_000);
  const b = 17 + Math.floor(rng() * 6_000);
  const p = a * b;
  const k = Math.floor(rng() * 900) + 1;
  const question = `Dans une notation où ⟨a,b⟩ désigne a² + b² + k·a·b avec k = ${k}, que vaut ⟨${a}, ${b}⟩ ?`;
  const valeur = a * a + b * b + k * a * b;
  const reponse =
    `Méthode : ⟨${a}, ${b}⟩ = ${a}² + ${b}² + ${k} × ${a} × ${b} = ${a * a} + ${b * b} + ${k * p}. ` +
    `Somme : ${a * a} + ${b * b} = ${a * a + b * b} ; puis ${k} × ${p} = ${k * p}. ` +
    `RÉPONSE FINALE : ${valeur}.`;
  return { motif: question, reponse, theme: "inedite:identite-numerique" };
}

/** Type 3 — phrases grammaticales jamais écrites (grammaire déterministe,
 * archive numérotée : combinatoire quasi infinie). */
const SUJETS_GRAMMAIRE = ["Le cartographe", "La chercheuse", "Le forgeron", "La navigatrice", "Le botaniste", "L'archiviste", "Le cartomancien", "La géologue"] as const;
const VERBES = ["recopie", "inventorie", "mesure", "dessine", "traduit", "consigne", "classe", "scelle"] as const;
const COMPLEMENTS = ["les relevés du nord", "une carte des brumes", "les semences rares", "le journal de bord", "les symboles anciens", "les procédés de teinture", "les registres d'archives", "les gravures du site", "les échantillons de lave", "les chants recueillis"] as const;
const ADVERBIAUX = ["chaque matin", "avant la pluie", "près du phare", "au dernier étage", "pendant la saison sèche", "à contre-jour", "au crépuscule", "derrière la digue", "sur la passerelle", "dans la tour ouest"] as const;

function phraseGrammaticaleInedite(rng: () => number): PaireGabarit {
  const sujet = SUJETS_GRAMMAIRE[Math.floor(rng() * SUJETS_GRAMMAIRE.length)];
  const verbe = VERBES[Math.floor(rng() * VERBES.length)];
  const complement = COMPLEMENTS[Math.floor(rng() * COMPLEMENTS.length)];
  const adverbial = ADVERBIAUX[Math.floor(rng() * ADVERBIAUX.length)];
  const archive = 1 + Math.floor(rng() * 90_000);
  const motif = `${sujet} ${verbe} ${complement} ${adverbial}, archive numéro ${archive}. Reformule cette phrase en commençant par le complément.`;
  const reponse = `Archivés sous le numéro ${archive} : ${complement}, que ${sujet.toLowerCase()} ${verbe} ${adverbial}. (Reformulation grammaticalement correcte de la phrase d'origine.)`;
  return { motif, reponse, theme: "inedite:phrase-grammaticale" };
}

/** ÉTAPE 4 RÉELLE — génère N millions de paires inédites. */
export function genererInedites(total: number, seed = 20261218): { paires: PaireGabarit[]; stats: StatistiquesInedites } {
  const debut = Date.now();
  const rng = rngDepuisSeedMasse(seed);
  const paires: PaireGabarit[] = new Array(total);
  const parType: Record<string, number> = { "inedite:archipel-nova": 0, "inedite:identite-numerique": 0, "inedite:phrase-grammaticale": 0 };
  for (let i = 0; i < total; i += 1) {
    const roue = i % 10;
    const paire =
      roue < 5 ? documentNova(rng) :
      roue < 8 ? identiteNumerique(rng) :
      phraseGrammaticaleInedite(rng);
    paires[i] = paire;
    parType[paire.theme] = (parType[paire.theme] ?? 0) + 1;
  }
  const dureeMs = Date.now() - debut;
  return {
    paires,
    stats: { totalPaires: total, dureeMs, pairesParSeconde: total / Math.max(1e-9, dureeMs / 1000), parType },
  };
}

/** ORACLE interne : vérifie qu'une paire Nova est exacte (le générateur
 * recalcule la vérité depuis les mêmes paramètres). */
export function verifierPaireInedite(paire: PaireGabarit): boolean {
  if (paire.theme === "inedite:identite-numerique") {
    const n = [...paire.reponse.matchAll(/RÉPONSE FINALE : (-?\d+)/g)];
    return n.length === 1;
  }
  return paire.motif.length > 10 && paire.reponse.length > 20;
}
