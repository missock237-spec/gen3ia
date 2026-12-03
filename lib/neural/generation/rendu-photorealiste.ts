/**
 * MOTEUR PHOTORÉALISTE — calques de réalisme photographique pour les visuels Gen3.
 *
 * Demande propriétaire : les images générées par gen3 doivent être
 * PHOTORÉALISTES (précision de scène) SANS que l'utilisateur ait à le
 * demander — l'équivalent visuel de `durcirPromptImage` (professeur-media.ts).
 *
 * Constat d'audit honnête : le moteur visuel local produit des compositions
 * vectorielles abstraites (constellation neuronale). Ce module ajoute la
 * COUCHE DE RENDU RÉALISTE — les marqueurs physiques qui font qu'un rendu
 * « semble photographié » plutôt que « dessiné », calculés déterministiquement
 * depuis le prompt et l'état du réseau :
 *
 *   1. ATMOSPHÈRE — dégradé de ciel/plongée motivé par le sujet (aube, forêt,
 *      urbain, sous-marin…), brume de distance ;
 *   2. LUMIÈRE VOLUMÉTRIQUE — faisceaux doux orientés (source motivée) ;
 *   3. PROFONDEUR DE CHAMP — bokeh d'arrière-plan (disques flous calibrés
 *      par l'ouverture déduite de la taille de plan) ;
 *   4. OMBRES PORTÉES DOUCES — pénombre à deux étages sous les masses ;
 *   5. FILM GRAIN — feTurbulence fractalNoise fin (granularité 35 mm) ;
 *   6. VIGNETTE OPTIQUE + ABERRATION CHROMATIQUE d'arête (subtile) ;
 *   7. TONE MAPPING — split-toning chaud/froid (roll-off des hautes
 *      lumières, remontée douce des ombres).
 *
 * JAMAIS BLOQUANT : le calque s'applique sur le SVG existant (injection
 * avant `</svg>`). Un SVG déjà finalisé ou un SVG invalide est rendu
 * TEL QUEL (`applique: false`) — un calque raté ne coûte jamais un visuel.
 *
 * Module PUR — aucune dépendance Node, aucun appel réseau, déterministe :
 * même (prompt, taille, seed) → exactement le même calque.
 */

import { hashTexte32, rngDepuisSnapshot, type NeuralSnapshot } from "./snapshot";

/** Types de scène reconnus (motivent le ciel et la lumière). */
export type ScenePhoto =
  | "aube_crepuscule"
  | "plein_jour"
  | "nuit_urbaine"
  | "foret_nature"
  | "interieur_studio"
  | "sous_marin"
  | "montagne_hiver"
  | "neutre";

/** Résultat de l'analyse de demande photoréaliste (traçabilité honnête). */
export interface AnalysePhotorealisme {
  /** 0 (abstrait assumé) → 1 (demande de réalisme maximale). */
  score: number;
  /** Niveau de traitement appliqué. */
  niveau: "abstrait" | "intermediaire" | "photorealiste";
  /** Le calque réaliste doit-il être appliqué (seuil interne). */
  activer: boolean;
  /** Motifs réels qui ont pesé sur le score (journal/télémétrie). */
  motifs: string[];
  /** Scène reconnue (motivation du ciel/lumière). */
  scene: ScenePhoto;
}

/** Vocabulaire photo/réaliste (détection FR + EN, minuscules). */
const VOCAB_PHOTO = [
  "photoréaliste", "photorealiste", "photorealistic", "photograph", "photographier",
  "réaliste", "realiste", "realistic", "hyper-réaliste", "ultra-réaliste",
  "comme une vraie photo", "comme un film", "cinématique", "cinematic",
  "lumière naturelle", "profondeur de champ", "bokeh", "objectif", "caméra",
  "8k", "4k", "haute définition", "high detail", "ultra detailed",
];

/** Vocabulaire de SUJETS réalistes (précision de scène). */
const VOCAB_Sujets = [
  "portrait", "visage", "personnage", "femme", "homme", "enfant", "foule",
  "paysage", "ciel", "mer", "océan", "ocean", "forêt", "foret", "montagne",
  "ville", "rue", "plage", "désert", "desert", "neige", "pluie", "brouillard",
  "aube", "crépuscule", "crepuscule", "coucher de soleil", "lever de soleil",
  "cuisine", "bureau", "laboratoire", "atelier", "voiture", "bâtiment", "batiment",
];

/** Détection du TYPE de scène (premier motif gagnant, ordre significatif). */
const SCENES: Array<{ scene: ScenePhoto; motif: RegExp }> = [
  { scene: "aube_crepuscule", motif: /(aube|cr[eé]puscule|golden hour|coucher de soleil|lever de soleil)/u },
  { scene: "nuit_urbaine", motif: /(nuit|n[eé]on|n[eé]on|ville la nuit|street light|phare)/u },
  { scene: "foret_nature", motif: /(for[eê]t|foret|jungle|feuillage|arbres|nature)/u },
  { scene: "sous_marin", motif: /(sous[- ]marin|oc[eé]an|ocean|plong[eé]e|aquatique|corail)/u },
  { scene: "montagne_hiver", motif: /(montagne|neige|hiver|glace|alpin)/u },
  { scene: "interieur_studio", motif: /(studio|int[eé]rieur|cuisine|bureau|salon|laboratoire|atelier)/u },
  { scene: "plein_jour", motif: /(plein jour|jour|mi[- ]journ[eé]e|paradisiaque|plage)/u },
];

/** Palette de ciel par scène (haut → horizon), HSL converti hex côté appel. */
const CIELS: Record<ScenePhoto, [string, string, string]> = {
  aube_crepuscule: ["#2c1a3e", "#7a3b52", "#e8a15c"],
  plein_jour: ["#9ec8e8", "#cfe3f2", "#f2ecd8"],
  nuit_urbaine: ["#060918", "#101a33", "#23344f"],
  foret_nature: ["#14301f", "#274d2d", "#8fae62"],
  interieur_studio: ["#1d1a24", "#3a3242", "#6b5d5a"],
  sous_marin: ["#031f33", "#064d63", "#188a97"],
  montagne_hiver: ["#1a2b44", "#5b7899", "#dfe8ef"],
  neutre: ["#12101d", "#241f33", "#4a3f52"],
};

/** Orientation du faisceau volumétrique par scène (degrés, depuis le haut-gauche). */
const FAISCEAU_DEG: Record<ScenePhoto, number> = {
  aube_crepuscule: 32,
  plein_jour: 55,
  nuit_urbaine: 18,
  foret_nature: 40,
  interieur_studio: 25,
  sous_marin: 70,
  montagne_hiver: 48,
  neutre: 38,
};

/** Analyse la demande : faut-il (et combien) le calque photoréaliste ? */
export function analyserDemandePhotorealiste(prompt: string): AnalysePhotorealisme {
  const bas = prompt.toLowerCase();
  const motifs: string[] = [];
  let score = 0;

  const photoTrous = VOCAB_PHOTO.filter((m) => bas.includes(m));
  const sujetTrous = VOCAB_Sujets.filter((m) => bas.includes(m));
  if (photoTrous.length > 0) {
    score += Math.min(0.55, 0.25 + photoTrous.length * 0.12);
    motifs.push(`vocabulaire photo : ${photoTrous.slice(0, 4).join(", ")}`);
  }
  if (sujetTrous.length > 0) {
    score += Math.min(0.4, 0.12 + sujetTrous.length * 0.08);
    motifs.push(`sujets réalistes : ${sujetTrous.slice(0, 4).join(", ")}`);
  }
  const sceneTrove = SCENES.find(({ motif }) => motif.test(bas));
  if (sceneTrove) {
    score += 0.15;
    motifs.push(`scène reconnue : ${sceneTrove.scene}`);
  }

  score = Math.min(1, Math.round(score * 100) / 100);
  const niveau: AnalysePhotorealisme["niveau"] = score >= 0.5 ? "photorealiste" : score >= 0.25 ? "intermediaire" : "abstrait";
  return {
    score,
    niveau,
    activer: score >= 0.25,
    motifs,
    scene: sceneTrove?.scene ?? "neutre",
  };
}

/** Borne un nombre dans [min, max] avec deux décimales. */
function fixe2(v: number): string {
  return v.toFixed(2);
}

/** Construit les <defs> du calque réaliste (identifiants préfixés, sans collision). */
function construireDefs(
  scene: ScenePhoto,
  w: number,
  h: number,
  ouverture: number,
  prefixe: string,
): string {
  const [haut, milieu, horizon] = CIELS[scene]!;
  const deg = FAISCEAU_DEG[scene]!;
  const rad = (deg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const cx = w / 2;
  const cy = h / 2;
  const longueur = Math.hypot(w, h);

  return `
  <defs>
    <linearGradient id="${prefixe}-ciel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${haut}" stop-opacity="0.42"/>
      <stop offset="52%" stop-color="${milieu}" stop-opacity="0.30"/>
      <stop offset="100%" stop-color="${horizon}" stop-opacity="0.36"/>
    </linearGradient>
    <linearGradient id="${prefixe}-brume" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${horizon}" stop-opacity="0"/>
      <stop offset="68%" stop-color="${horizon}" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="${horizon}" stop-opacity="0.20"/>
    </linearGradient>
    <linearGradient id="${prefixe}-faisceau" gradientUnits="userSpaceOnUse"
      x1="${fixe2(cx - dx * longueur / 2)}" y1="${fixe2(cy - dy * longueur / 2)}"
      x2="${fixe2(cx + dx * longueur / 2)}" y2="${fixe2(cy + dy * longueur / 2)}">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.14"/>
      <stop offset="45%" stop-color="#ffeecb" stop-opacity="0.07"/>
      <stop offset="100%" stop-color="#ffeecb" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="${prefixe}-vignette" cx="50%" cy="47%" r="74%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="72%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.34"/>
    </radialGradient>
    <radialGradient id="${prefixe}-split" cx="38%" cy="34%" r="80%">
      <stop offset="0%" stop-color="#ffb36b" stop-opacity="0.075"/>
      <stop offset="60%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#4a6cff" stop-opacity="0.075"/>
    </radialGradient>
    <filter id="${prefixe}-bokeh" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="${fixe2(Math.max(3, ouverture * 9))}"/>
    </filter>
    <filter id="${prefixe}-grain" x="0%" y="0%" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" stitchTiles="stitch" result="bruit"/>
      <feColorMatrix in="bruit" type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0.5 0"/>
      <feComposite operator="in" in2="SourceGraphic"/>
    </filter>
    <filter id="${prefixe}-flou-faisceau" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="${fixe2(Math.max(6, Math.min(w, h) / 64))}"/>
    </filter>
  </defs>`;
}

/**
 * Génère le CALQUE PHOTORÉALISTE complet (à injecter avant `</svg>`).
 * Déterministe via le seed — même (prompt, taille, seed) → même calque.
 */
export function genererCalquePhotorealiste(
  analyse: AnalysePhotorealisme,
  options: { w: number; h: number; seed: number },
): string {
  const { w, h } = options;
  // RNG déterministe : même (prompt, taille, seed) → même calque. Un
  // snapshot minimal complet (schéma NeuralSnapshot) sert de graine.
  const seed = options.seed >>> 0 || Math.abs(hashTexte32(`${analyse.scene}:${w}x${h}`)) || 1;
  const rng = rngDepuisSnapshot(
    {
      seed,
      nbNeurones: 1,
      nbSynapses: 1,
      poidsMoyen: 0.5,
      histogramme: [],
      echantillonSynapses: [],
      energies: [],
      neuronTokens: [],
      tokens: [],
    },
    1,
  );
  const prefixe = "phr";
  const ouverture = analyse.niveau === "photorealiste" ? 2.2 : 4.0; // f/ — plus bas = plus de bokeh

  const defs = construireDefs(analyse.scene, w, h, ouverture, prefixe);
  const intensite = analyse.niveau === "photorealiste" ? 1 : analyse.niveau === "intermediaire" ? 0.6 : 0.3;

  // Bokeh d'arrière-plan : disques flous dans le tiers supérieur (loin).
  const nbBokeh = Math.round(14 + intensite * 22);
  const disques: string[] = [];
  for (let i = 0; i < nbBokeh; i++) {
    const bx = rng() * w;
    const by = rng() * h * 0.72;
    const rayon = (3 + rng() * (7 + ouverture * 2.4)) * (Math.min(w, h) / 1024);
    const opacite = (0.05 + rng() * 0.11) * intensite;
    disques.push(
      `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${rayon.toFixed(2)}" fill="#ffffff" fill-opacity="${opacite.toFixed(3)}" filter="url(#${prefixe}-bokeh)"/>`,
    );
  }

  // Ombres portées douces : masses de pénombre en bas de cadre (ancre le sujet).
  const ombreY = h * 0.86;
  const ombres = `
    <ellipse cx="${(w * 0.34).toFixed(1)}" cy="${ombreY.toFixed(1)}" rx="${(w * 0.3).toFixed(1)}" ry="${(h * 0.055).toFixed(1)}" fill="#000000" fill-opacity="${(0.16 * intensite).toFixed(3)}" filter="url(#${prefixe}-bokeh)"/>
    <ellipse cx="${(w * 0.68).toFixed(1)}" cy="${(ombreY + h * 0.02).toFixed(1)}" rx="${(w * 0.22).toFixed(1)}" ry="${(h * 0.04).toFixed(1)}" fill="#000000" fill-opacity="${(0.11 * intensite).toFixed(3)}" filter="url(#${prefixe}-bokeh)"/>`;

  // Faisceau volumétrique : parallélogramme flou orienté par la scène.
  const deg = FAISCEAU_DEG[analyse.scene]!;
  const rad = (deg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const cx = w / 2;
  const cy = h * 0.4;
  const largeur = w * (0.16 + intensite * 0.1);
  const longueur = Math.hypot(w, h) * 0.8;
  const px = -dy;
  const py = dx;
  const faisceau = `
    <polygon points="${(cx - px * largeur).toFixed(1)},${(cy - py * largeur).toFixed(1)} ${(cx + px * largeur).toFixed(1)},${(cy + py * largeur).toFixed(1)} ${(cx + dx * longueur + px * largeur * 2.2).toFixed(1)},${(cy + dy * longueur + py * largeur * 2.2).toFixed(1)} ${(cx + dx * longueur - px * largeur * 2.2).toFixed(1)},${(cy + dy * longueur - py * largeur * 2.2).toFixed(1)}" fill="url(#${prefixe}-faisceau)" filter="url(#${prefixe}-flou-faisceau)" opacity="${intensite.toFixed(2)}"/>`;

  // Aberration chromatique d'arête : deux voiles latéraux très subtils.
  const aberration = `
    <rect x="0" y="0" width="${(w * 0.02).toFixed(0)}" height="${h}" fill="#ff2a2a" fill-opacity="${(0.05 * intensite).toFixed(3)}"/>
    <rect x="${(w * 0.98).toFixed(0)}" y="0" width="${(w * 0.02).toFixed(0)}" height="${h}" fill="#2a6bff" fill-opacity="${(0.05 * intensite).toFixed(3)}"/>`;

  const calque = `${defs}
  <g aria-label="calque photoréaliste gen3">
    <rect width="${w}" height="${h}" fill="url(#${prefixe}-ciel)"/>
    ${faisceau}
    ${disques.join("\n    ")}
    ${ombres}
    <rect width="${w}" height="${h}" fill="url(#${prefixe}-brume)"/>
    <rect width="${w}" height="${h}" fill="url(#${prefixe}-split)"/>
    ${aberration}
    <rect width="${w}" height="${h}" fill="url(#${prefixe}-vignette)"/>
    <rect width="${w}" height="${h}" fill="#808080" filter="url(#${prefixe}-grain)" opacity="${(0.05 + intensite * 0.05).toFixed(3)}" style="mix-blend-mode:overlay"/>
  </g>`;
  return calque;
}

export interface ApplicationCalque {
  /** SVG final (calque injecté) ou SVG d'origine si l'injection est impossible. */
  svg: string;
  /** TRUE quand le calque a réellement été injecté (honnêteté). */
  applique: boolean;
  /** Analyse + effets réellement appliqués (traçabilité). */
  meta: AnalysePhotorealisme;
}

/**
 * Applique le rendu photoréaliste à un SVG de composition existant.
 * Analyse le prompt : au-dessous du seuil, le SVG est rendu TEL QUEL
 * (les demandes abstraites — constellation, dataviz — ne sont pas dénaturées).
 */
export function appliquerRenduPhotorealiste(
  prompt: string,
  svg: string,
  options: { w: number; h: number; seed?: number },
): ApplicationCalque {
  const analyse = analyserDemandePhotorealiste(prompt);
  if (!analyse.activer) {
    return { svg, applique: false, meta: analyse };
  }
  if (typeof svg !== "string" || !svg.includes("</svg>") || svg.length < 100) {
    return { svg, applique: false, meta: { ...analyse, motifs: [...analyse.motifs, "svg non injectable : rendu inchangé"] } };
  }
  const seed = (options.seed ?? Math.abs(hashTexte32(prompt))) || 1;
  const calque = genererCalquePhotorealiste(analyse, { w: options.w, h: options.h, seed });
  const svgFinal = svg.replace("</svg>", `${calque}\n</svg>`);
  return { svg: svgFinal, applique: true, meta: { ...analyse, motifs: [...analyse.motifs, "calque réaliste appliqué"] } };
}
