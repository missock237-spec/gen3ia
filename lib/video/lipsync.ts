/**
 * GEN3IA — LIP-SYNC MORPHOLOGIQUE (visèmes FR/EN).
 *
 * Constat d'audit honnête (voice-sync.ts §rôle) : la synchro voix historique
 * pilote la PRÉSENCE et le RYTHME des coupes, PAS les lèvres. Demande
 * propriétaire : « la voix doit être naturelle et LIP-SYNCHRONISÉE, et la
 * voix dépend du personnage de la vidéo ».
 *
 * Ce module fournit la couche manquante : un PLAN DE VISÈMES calculé
 * localement depuis le texte de narration (aucune IA externe, aucun réseau) :
 *
 *   1. G2V — graphèmes FR/EN → visèmes (digraphes français gérés : ou, oi,
 *      an/en, in/ain, on, eu, au, ai, gn, ph, qu, ch…) ;
 *   2. TIMELINE — visèmes datées (durées phonétiques bornées) normalisées à
 *      la durée réelle de la narration ;
 *   3. SORTIES — points (t, visème, intensité d'ouverture) pour le rendu
 *      vidéo interne, + chaînes `keyTimes`/`values` prêtes pour <animate>
 *      (SMIL) et une expression FFmpeg `t` step-wise pour les overlays.
 *
 * HONNÊTETÉ : la durée par visème est une ESTIMATION graphémique (pas de
 * forçage acoustique). Le plan est un PRIORITAIRE pour l'animateur de
 * bouche ; il reste déterministe et testable sans audio. Un audio réel peut
 * raffiner via voice-sync (amplitude) — les deux couches se composent :
 * lipsync = forme de la bouche, voice-sync = respiration du cadre.
 *
 * Module PUR — aucune dépendance Node, aucun appel réseau.
 */

import "server-only";

/** Visèmes du moteur (subset standard « Preston », suffisant pour le FR/EN). */
export type Viseme =
  | "sil" // silence / repos
  | "MBP" // lèvres closes (m, b, p)
  | "FV" // lèvre-dent (f, v)
  | "TH" // interdentale (th anglais)
  | "L" // langue alvéolaire latérale (l)
  | "SZ" // sifflante large (s, z, c doux)
  | "TDN" // occlusive alvéolaire (t, d, n)
  | "KG" // occlusive vélaire (k, g dur, q)
  | "R" // uvulaire / rétroflexe (r)
  | "A" // voyelle ouverte large (a)
  | "E" // voyelle médiane étirée (é, e, ai)
  | "I" // voyelle étroite étirée (i, y)
  | "O" // voyelle arrondie médiane (o)
  | "U" // voyelle arrondie étroite (ou, u)
  | "CH_SH" // chuintante arrondie (ch, sh, j)
  | "WQ"; // très arrondie (w, oi)

/** Forme de bouche par visème : ouverture 0..1, largeur 0..1, arrondi 0..1. */
export const FORMES_BOUCHE: Record<Viseme, { ouverture: number; largeur: number; arrondi: number }> = {
  sil: { ouverture: 0.04, largeur: 0.6, arrondi: 0.2 },
  MBP: { ouverture: 0.0, largeur: 0.55, arrondi: 0.3 },
  FV: { ouverture: 0.12, largeur: 0.6, arrondi: 0.25 },
  TH: { ouverture: 0.14, largeur: 0.62, arrondi: 0.25 },
  L: { ouverture: 0.3, largeur: 0.62, arrondi: 0.25 },
  SZ: { ouverture: 0.18, largeur: 0.75, arrondi: 0.2 },
  TDN: { ouverture: 0.22, largeur: 0.65, arrondi: 0.25 },
  KG: { ouverture: 0.26, largeur: 0.6, arrondi: 0.3 },
  R: { ouverture: 0.3, largeur: 0.58, arrondi: 0.35 },
  A: { ouverture: 0.95, largeur: 0.85, arrondi: 0.1 },
  E: { ouverture: 0.5, largeur: 0.9, arrondi: 0.1 },
  I: { ouverture: 0.28, largeur: 0.95, arrondi: 0.08 },
  O: { ouverture: 0.62, largeur: 0.45, arrondi: 0.75 },
  U: { ouverture: 0.3, largeur: 0.35, arrondi: 0.9 },
  CH_SH: { ouverture: 0.25, largeur: 0.4, arrondi: 0.85 },
  WQ: { ouverture: 0.2, largeur: 0.3, arrondi: 0.95 },
};

/** Durée phonétique par visème (ms) — bornes naturelles de parole. */
const DUREE_VISEME_MS: Record<Viseme, number> = {
  sil: 90, MBP: 62, FV: 72, TH: 70, L: 58, SZ: 74, TDN: 52, KG: 56,
  R: 60, A: 92, E: 82, I: 70, O: 86, U: 72, CH_SH: 78, WQ: 66,
};

/** Intensité d'ouverture conseillée (0..1) — motivée par la forme de bouche. */
function intensiteViseme(v: Viseme): number {
  return Math.min(1, Math.max(0, FORMES_BOUCHE[v]!.ouverture));
}

/**
 * Règles G2V FR (ordre significatif : digraphes d'abord). Valeur = visème.
 * Le français nasal est approximé (an→A, in→E, on→O, un→E) — documenté :
 * c'est une ESTIMATION visuelle, pas une transcription phonétique.
 */
const REGLES_FR: Array<[RegExp, Viseme | undefined]> = [
  [/^ou/, "U"], [/^oi/, "WQ"], [/^an|^en(?![qt])|^am|^em/, "A"],
  [/^in|^ain|^ein|^im|^aim/, "E"], [/^on|^om/, "O"], [/^un(?![e])/, "E"],
  [/^eu|^œu/, "E"], [/^au/, "O"], [/^ai|^ei/, "E"], [/^gn/, "TDN"],
  [/^ph/, "FV"], [/^qu|^q/, "KG"], [/^ch/, "CH_SH"], [/^sh/, "CH_SH"],
  [/^th/, "TH"], [/^wh/, "WQ"], [/^ll/, "L"], [/^ss/, "SZ"],
  [/^[éèêë]/, "E"], [/^[eé]/, "E"], [/^[iîïy]/, "I"], [/^[oô]/, "O"],
  [/^[uùû]/, "U"], [/^[aàâ]/, "A"], [/^h/, "sil"],
  [/^[mbp]/, "MBP"], [/^[fv]/, "FV"], [/^l/, "L"], [/^[szcç]/, "SZ"],
  [/^[tdnr]/, "TDN"], [/^r/, "R"], [/^[kg]/, "KG"], [/^j/, "CH_SH"],
  [/^w/, "WQ"], [/^x/, "SZ"], [/^z/, "SZ"],
];

/** Règles G2V EN (digraphes anglais d'abord, voyelles explicites ensuite). */
const REGLES_EN: Array<[RegExp, Viseme | undefined]> = [
  [/^th/, "TH"], [/^sh/, "CH_SH"], [/^ch/, "CH_SH"], [/^ph/, "FV"],
  [/^wh|^w/, "WQ"], [/^qu|^q/, "KG"], [/^oo/, "U"], [/^ee|^ea/, "I"],
  [/^ou|^ow/, "O"], [/^ai|^ay/, "E"], [/^oi|^oy/, "WQ"],
  [/^igh/, "I"], [/^ck/, "KG"], [/^kn/, "TDN"], [/^ng/, "KG"],
  [/^a/, "A"], [/^e/, "E"], [/^i/, "I"], [/^o/, "O"], [/^u/, "U"],
  [/^[mbp]/, "MBP"], [/^[fv]/, "FV"], [/^l/, "L"], [/^[szcx]/, "SZ"],
  [/^[tdn]/, "TDN"], [/^r/, "R"], [/^[kg]/, "KG"], [/^j|^y/, "CH_SH"],
];

/** Convertit un mot en séquence de visèmes (FR ou EN). */
function motVersVisemes(mot: string, langue: "fr" | "en"): Viseme[] {
  const bas = mot.toLowerCase();
  const regles = langue === "fr" ? REGLES_FR : REGLES_EN;
  const visemes: Viseme[] = [];
  let i = 0;
  let garde = 0;
  while (i < bas.length && garde < 64) {
    garde += 1;
    const reste = bas.slice(i);
    let trouve: Viseme | null = null;
    let longueur = 0;
    for (const [motif, viseme] of regles) {
      if (viseme === undefined) continue;
      const m = motif.exec(reste);
      if (m && m[0]!.length > longueur) {
        trouve = viseme;
        longueur = m[0].length;
      }
    }
    if (!trouve || longueur === 0) {
      i += 1;
      continue;
    }
    // Déduplication : deux visèmes identiques consécutifs = un seul tenu.
    if (visemes.length === 0 || visemes[visemes.length - 1] !== trouve) visemes.push(trouve);
    i += longueur;
  }
  return visemes;
}

/** Un visème brut avec sa durée non normalisée. */
interface VisemeBrut {
  viseme: Viseme;
  dureeMs: number;
}

/**
 * Texte → timeline brute de visèmes : les pauses de ponctuation
 * (, ; : → courte, . ! ? … → longue) deviennent des `sil`.
 */
export function texteVersVisemes(texte: string, langue: "fr" | "en" = "fr"): VisemeBrut[] {
  const timeline: VisemeBrut[] = [];
  const mots = texte.split(/\s+/u).filter(Boolean);
  for (let m = 0; m < mots.length; m++) {
    const mot = mots[m]!.replace(/[«»"'’"()]/gu, "");
    for (const v of motVersVisemes(mot, langue)) {
      timeline.push({ viseme: v, dureeMs: DUREE_VISEME_MS[v]! });
    }
    // Pause de fin de mot selon la ponctuation qui la termine.
    const ponctuation = mots[m]!.slice(-1);
    if (/[,;:]/u.test(ponctuation)) timeline.push({ viseme: "sil", dureeMs: 140 });
    else if (/[.!?…]/u.test(ponctuation)) timeline.push({ viseme: "sil", dureeMs: 320 });
    else timeline.push({ viseme: "sil", dureeMs: 55 }); // micro-pause inter-mots
  }
  return timeline.length > 0 ? timeline : [{ viseme: "sil", dureeMs: 300 }];
}

export interface PointViseme {
  /** Temps du début du visème (s, dans la durée normalisée). */
  readonly t: number;
  readonly viseme: Viseme;
  /** Ouverture de bouche 0..1 (motivée par la forme). */
  readonly intensite: number;
  readonly dureeS: number;
}

export interface PlanLipsync {
  /** Nombre de visèmes planifiés (pause incluse). */
  readonly nbVisemes: number;
  /** Durée totale planifiée (s) — ≈ dureeSecondes demandée. */
  readonly dureeSecondes: number;
  /** Timeline normalisée (t croissants, couvre [0, duree]). */
  readonly points: PointViseme[];
  /** Chaînes prêtes pour SMIL : keyTimes (0..1) et values (ouverture). */
  readonly smil: { keyTimes: string; values: string; dur: string };
  /** Expression FFmpeg step-wise de l'ouverture (variable t, secondes). */
  readonly exprOuverture: string;
  /** Traçabilité honnête. */
  readonly meta: {
    readonly langue: "fr" | "en";
    readonly estimation: true;
    readonly nbMots: number;
  };
}

/**
 * Plan de lip-sync complet : texte de narration + durée réelle → visèmes
 * datés. DÉTERMINISTE. La normalisation à `dureeSecondes` conserve les
 * PROPORTIONS phonétiques (parole rapide vs lente), pas un étirement naïf.
 */
export function planLipsync(params: {
  texte: string;
  dureeSecondes: number;
  langue?: "fr" | "en";
  /** Habillage (fps cible pour l'expression FFmpeg — défaut 30). */
  fps?: number;
}): PlanLipsync {
  const langue = params.langue ?? "fr";
  const duree = Math.max(0.4, Math.min(600, params.dureeSecondes));
  const bruts = texteVersVisemes(params.texte, langue);
  const totalBrutMs = bruts.reduce((s, v) => s + v.dureeMs, 0) || 1;
  const echelle = (duree * 1000) / totalBrutMs;

  const points: PointViseme[] = [];
  let curseurMs = 0;
  for (const brut of bruts) {
    const dureeMs = brut.dureeMs * echelle;
    points.push({
      t: Math.round((curseurMs / 1000) * 1000) / 1000,
      viseme: brut.viseme,
      intensite: intensiteViseme(brut.viseme),
      dureeS: Math.round((dureeMs / 1000) * 1000) / 1000,
    });
    curseurMs += dureeMs;
  }

  // SMIL : keyTimes normalisés 0..1 + values d'ouverture (au début de chaque visème).
  const nb = points.length;
  const keyTimesList = points.map((p, i) => (i === nb - 1 ? 1 : Math.min(0.9999, p.t / duree)).toFixed(4));
  const valuesList = points.map((p) => p.intensite.toFixed(2));
  const smil = {
    keyTimes: `0;${keyTimesList.slice(1).join(";")}`,
    values: valuesList.join(";"),
    dur: `${duree.toFixed(2)}s`,
  };

  // Expression FFmpeg step-wise (if-chained) — consommable par des overlays
  // pilotés par t ; bornée à 40 segments (au-delà : échantillonnée).
  const fps = Math.max(12, Math.min(60, params.fps ?? 30));
  const pas = 1 / fps;
  const nbSegments = Math.min(40, Math.max(2, Math.round(duree / pas)));
  const morceaux: string[] = [];
  for (let i = 0; i < nbSegments; i++) {
    const t = (i * duree) / nbSegments;
    morceaux.push(`lt(t,${t.toFixed(3)})`);
  }
  // Expression : if(lt(t,0.1),v0,if(lt(t,0.2),v1,...,vN)) — construite à rebours.
  let expr = pointsAt(points, duree - 1e-4).toFixed(2);
  for (let i = nbSegments - 1; i >= 0; i--) {
    const t = (i * duree) / nbSegments;
    const v = pointsAt(points, t).toFixed(2);
    expr = `if(${morceaux[i]},${v},${expr})`;
  }

  return {
    nbVisemes: points.length,
    dureeSecondes: Math.round(duree * 100) / 100,
    points,
    smil,
    exprOuverture: expr,
    meta: {
      langue,
      estimation: true,
      nbMots: params.texte.split(/\s+/u).filter(Boolean).length,
    },
  };
}

/** Ouverture de bouche à l'instant t (0..1) — interpolation step-wise. */
export function ouvertureA(plan: PlanLipsync, tSec: number): number {
  return pointsAt(plan.points, Math.min(Math.max(0, tSec), plan.dureeSecondes - 1e-4));
}

/** Interne : ouverture au temps t selon la timeline (dernier point ≤ t). */
function pointsAt(points: readonly PointViseme[], t: number): number {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i]!.t <= t) return points[i]!.intensite;
  }
  return points[0]?.intensite ?? 0.04;
}

/**
 * Vrai si la scène a un locuteur visible (heuristique alignée voice-sync) :
 * la chaîne complète recommandée est `selectionnerVoixAdaptative({
 * personnage })` → `genererVoix` → `polirVoixRealiste` → `planLipsync`
 * sur le même texte de narration.
 */
export function sceneALocuteur(scene: { subject: string; visualPrompt: string }): boolean {
  if (scene.subject === "person") return true;
  return /(personnage|pr[eé]sentateur|narrateur visible|[eé]locution|face cam[eé]ra|portrait)/iu.test(scene.visualPrompt);
}
