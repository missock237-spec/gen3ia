/**
 * CONNEXION COGNITIVE — MOTEUR DE SCÈNE DÉTERMINISTE (Phases 2-3).
 *
 * Isomorphe (aucune dépendance DOM/node) : une même graine + état
 * produisent EXACTEMENT les mêmes objets, attributs, trajectoires et
 * positions relatives — le navigateur DESSINE la scène, le serveur la
 * RÉSOUT en miroir avec les mêmes données.
 *
 * Bouclier anti-IA (Phase 3) :
 *  - CORRÉLATIONS PIÈGES : mode « convergence » (le plus sombre est
 *    aussi le plus rapide et le plus grand) vs « dissociation » (les
 *    attributs pièges pointent vers d'autres objets) — alternés entre
 *    connexions, ils empêchent un observateur d'isoler le critère réel ;
 *  - SIGNAL LPN : quand le bruit structuré est actif, le cadre pulse
 *    deux fois (convenu à l'enrôlement) et l'utilisateur insère un clic
 *    leurre — le serveur sait l'ignorer, un classifieur ne sait pas
 *    quels clics sont des leurres ;
 *  - chaque attribut vient d'un flux PRNG dérivé indépendant :
 *    orthogonalité structurelle (un attribut ne prédit pas l'autre).
 */

import type { CleAttribut } from "./attributs";
import { CATALOGUE_ATTRIBUTS, NOMBRE_ATTRIBUTS, PHYSIQUE_ATTRIBUTS } from "./attributs";
import type { Generateur } from "./prng";
import { generateurDepuisHex } from "./prng";

/** Nombre d'objets par scène (7 : discriminable, combinatoire riche). */
export const N_OBJETS = 7;

/** État du défi injecté dans la génération (jamais envoyé au client). */
export interface EtatScene {
  readonly modeAdversaire: "convergence" | "dissociation";
  readonly lpnActif: boolean;
  readonly rotationActive: boolean;
}

/** Trajectoire paramétrique (position purement déterministe en t). */
export interface Trajectoire {
  readonly x0: number;
  readonly y0: number;
  readonly ax: number;
  readonly ay: number;
  readonly w1: number;
  readonly w2: number;
  readonly phi1: number;
  readonly phi2: number;
}

/** Objet de la scène : attributs mesurables + rendu déterministe. */
export interface ObjetScene {
  readonly id: number;
  readonly attributs: Record<CleAttribut, string>;
  readonly trajectoire: Trajectoire;
  /** Rayon de hit-test (unités normalisées). */
  readonly rayon: number;
  /** Vitesse propre (unités/s) — mesurable, cohérente avec l'attribut. */
  readonly vitesseU: number;
  /** Rotation propre (rad/s, signe = sens). */
  readonly omega: number;
  /** Opacité réelle (0-1). */
  readonly opacite: number;
  /** Luminance réelle (0-255). */
  readonly luminance: number;
  /** Fréquence de pulsation d'intensité (Hz, 0 = aucune). */
  readonly pulseHz: number;
}

export interface SceneCognitive {
  readonly seed: string;
  readonly etat: EtatScene;
  readonly objets: readonly ObjetScene[];
  /** Signal LPN (visible côté client, connu côté serveur). */
  readonly signalLpn: { readonly momentsS: readonly number[] } | null;
}

/** Position déterministe d'un objet à l'instant t (secondes). */
export function position(objet: ObjetScene, t: number): { x: number; y: number } {
  const tr = objet.trajectoire;
  return {
    x: borne01(tr.x0 + tr.ax * Math.sin(tr.w1 * t + tr.phi1)),
    y: borne01(tr.y0 + tr.ay * Math.sin(tr.w2 * t + tr.phi2)),
  };
}

/** Angle propre de l'objet à l'instant t. */
export function angle(objet: ObjetScene, t: number): number {
  return objet.omega * t;
}

/** Multiplicateur d'intensité (pulsation propre, pas le signal LPN). */
export function pulsation(objet: ObjetScene, t: number): number {
  if (objet.pulseHz <= 0) return 1;
  return 1 + 0.18 * Math.sin(2 * Math.PI * objet.pulseHz * t);
}

/** Signal LPN : le cadre pulse DEUX fois à des moments fixes (convention d'enrôlement). */
export const MOMENTS_LPN = [1.4, 1.9] as const;

function borne01(v: number): number {
  return Math.min(0.97, Math.max(0.03, v));
}

/** Attributs pièges utilisés par le mode adversaire. */
const ATTRIBUTS_PIEGES: readonly CleAttribut[] = ["luminance", "taille", "vitesse"];

/**
 * Génère la scène déterministe (seed + état). `solvable` (injecté par le
 * module défi, qui connaît la règle) garantit une solution unique — les
 * tentatives successives consomment le PRNG de façon déterministe :
 * même seed → même scène chez le serveur comme au rendu client.
 */
export function genererScene(seed: string, etat: EtatScene, options: { criterePrincipal?: CleAttribut; sensCible?: "min" | "max"; solvable?: (objets: readonly ObjetScene[]) => boolean } = {}): SceneCognitive {
  const gen = generateurDepuisHex(seed);
  const attributsAttendus = options.criterePrincipal ?? "vitesse";
  for (let essai = 0; essai < 24; essai++) {
    const objets = genererTentative(gen, etat, attributsAttendus, options.sensCible ?? "min");
    if (objets && (!options.solvable || options.solvable(objets))) {
      return {
        seed,
        etat,
        objets,
        signalLpn: etat.lpnActif ? { momentsS: [...MOMENTS_LPN] } : null,
      };
    }
    // Ambiguïté : nouveau tour de dés DÉTERMINISTE (le même seed + essai
    // produira la même correction côté serveur comme côté client).
  }
  throw new Error("scène insolvable après 24 tentatives déterministes");
}

/** Une tentative : null si la solution n'est pas unique. */
function genererTentative(gen: Generateur, etat: EtatScene, criterePrincipal: CleAttribut, sensCible: "min" | "max"): ObjetScene[] | null {
  // 1) Attributs : un flux indépendant PAR attribut (orthogonalité).
  const vecteurs: Array<Record<CleAttribut, string>> = [];
  for (let i = 0; i < N_OBJETS; i++) vecteurs.push({} as Record<CleAttribut, string>);
  for (const cle of NOMBRE_ATTRIBUTS) {
    const flux = gen.derive(`attr:${cle}`);
    for (let i = 0; i < N_OBJETS; i++) {
      vecteurs[i][cle] = flux.choix(CATALOGUE_ATTRIBUTS[cle]);
    }
  }

  // 2) UNICITÉ DIRIGÉE du critère principal : la cible est SEULE au niveau
  //    extrême dans le sens EFFECTIF de la règle (min ou max selon la
  //    variante C mod 4) — la scène est solvable par construction.
  const cible = gen.entier(0, N_OBJETS - 1);
  const niveauxPrincipal = CATALOGUE_ATTRIBUTS[criterePrincipal];
  const iExtreme = sensCible === "max" ? niveauxPrincipal.length - 1 : 0;
  vecteurs[cible][criterePrincipal] = niveauxPrincipal[iExtreme];
  {
    const fluxP = gen.derive(`uni:${criterePrincipal}`);
    const niveauxNonExtremes = niveauxPrincipal.filter((_, i) => i !== iExtreme);
    for (let i = 0; i < N_OBJETS; i++) {
      if (i !== cible) vecteurs[i][criterePrincipal] = fluxP.choix(niveauxNonExtremes);
    }
  }

  // 3) CORRÉLATIONS PIÈGES — convergence : la cible est aussi extrême sur
  //    CHAQUE attribut piège (le plus sombre est aussi le plus rapide…) ;
  //    dissociation : les pièges pointent vers d'AUTRES objets (l'IA voit
  //    des extrêmes sur de mauvais objets). Alternés entre connexions.
  for (const piege of ATTRIBUTS_PIEGES) {
    if (piege === criterePrincipal) continue; // déjà dirigé ci-dessus
    const niveaux = CATALOGUE_ATTRIBUTS[piege];
    if (etat.modeAdversaire === "convergence") {
      vecteurs[cible][piege] = niveaux[niveaux.length - 1];
    } else {
      vecteurs[cible][piege] = niveaux[Math.floor(niveaux.length / 2)];
      const faux = (cible + 1 + gen.entier(0, N_OBJETS - 2)) % N_OBJETS;
      vecteurs[faux][piege] = niveaux[niveaux.length - 1];
    }
  }

  // 4) Objets physiques (trajectoires, vitesse, rotation, rendu).
  const objets: ObjetScene[] = vecteurs.map((attributs, i) => {
    const geo = gen.derive(`geo:${i}`);
    const vitesse = PHYSIQUE_ATTRIBUTS.vitesse[attributs.vitesse as keyof typeof PHYSIQUE_ATTRIBUTS.vitesse];
    const courbure = attributs.courbure;
    // Courbure → forme de trajectoire (droite = balayage, légère =
    // ellipse, forte = Lissajous w2/w1 harmonique).
    const ratio = courbure === "droite" ? 0.15 : courbure === "legere" ? 0.5 : 1;
    const rotation = attributs.rotation;
    const omega = rotation === "horaire" ? 0.9 + geo.flottant() * 0.6 : rotation === "anti_horaire" ? -(0.9 + geo.flottant() * 0.6) : 0;
    return {
      id: i,
      attributs,
      trajectoire: {
        x0: borne01(0.12 + geo.flottant() * 0.76),
        y0: borne01(0.12 + geo.flottant() * 0.76),
        ax: 0.06 + geo.flottant() * 0.1,
        ay: 0.06 + geo.flottant() * 0.1,
        w1: Math.max(0.25, vitesse * (2.2 + geo.flottant() * 1.4)),
        w2: Math.max(0.25, vitesse * (2.2 + geo.flottant() * 1.4) * ratio),
        phi1: geo.flottant() * Math.PI * 2,
        phi2: courbure === "droite" ? 0 : geo.flottant() * Math.PI * 2,
      },
      rayon: PHYSIQUE_ATTRIBUTS.taille[attributs.taille as keyof typeof PHYSIQUE_ATTRIBUTS.taille],
      vitesseU: vitesse,
      omega,
      opacite: PHYSIQUE_ATTRIBUTS.opacite[attributs.opacite as keyof typeof PHYSIQUE_ATTRIBUTS.opacite],
      luminance: PHYSIQUE_ATTRIBUTS.luminance[attributs.luminance as keyof typeof PHYSIQUE_ATTRIBUTS.luminance],
      pulseHz: attributs.pulsation === "aucune" ? 0 : attributs.pulsation === "lente" ? 0.5 : 2.2,
    };
  });
  return objets;
}

/** Teinte de rendu par luminance (palette déterministe, 3 teintes). */
export function teinte(luminance: number): string {
  if (luminance < 60) return "hsl(224, 70%, 18%)";
  if (luminance < 160) return "hsl(224, 55%, 52%)";
  return "hsl(46, 92%, 78%)";
}
