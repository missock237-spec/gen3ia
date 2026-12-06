/**
 * CRÉATEUR DE VOIX — it.154 : Gen3ia CRÉE des voix et reproduit des
 * vocalisations, calé sur les plages F0 RÉELLES mesurées dans le monde
 * (banque de voix : FLEURS fr_fr, ESC-50, sources Kaggle — voir
 * data/banque-voix/). Une voix créée est un PROFIL paramétrique
 * déterministe (graine → transposition + vitesse) posé sur la base
 * neuronale locale ff_siwis puis transposé par ffmpeg (asetrate+atempo,
 * durée préservée) : honnête et reproductible — ce n'est pas un clonage
 * de timbre par réseau. Les vocalisations animales sont synthétisées
 * localement (harmoniques + bruit + enveloppes) dans les plages F0
 * réellement mesurées par catégorie.
 *
 * Module PUR côté paramétrique ; la synthèse passe par tts-local.
 */

import { ecrireWavPcm16, genererParoleLocale, type ParoleLocale } from "../tts-local";
import { PLAGES_VOIX_IT154, type PlageVoix } from "./plages-voix-it154";
import { mulberry32 } from "@/lib/neural/generation/photoreal/bruit";

/** F0 de référence de la voix de base ff_siwis (mesure it.153b : 203 Hz). */
export const F0_BASE_FSIWIS = 203;

/** Alias de catégories → clés de la banque (ordre = priorité). */
const CATEGORIES: Record<string, string[]> = {
  homme: ["homme_francais"],
  femme: ["femme_francaise"],
  enfant: ["enfant_parole", "enfant_ambiance"],
  bebe: ["bebe"],
};

export const CATEGORIES_VOIX_CREATABLE = Object.keys(CATEGORIES);

export interface VoixGeneree {
  id: string;
  categorie: string;
  cleBanque: string;
  caractere: string;
  /** Transposition appliquée à la base ff_siwis (demi-tons, ±14). */
  transpositionDemiTons: number;
  vitesse: number;
  /** F0 visée, DANS la plage réelle mesurée pour la catégorie. */
  f0Cible: number;
  plageSource: PlageVoix;
}

/** Caractères acceptés et leur position dans la plage F0 (0 = grave/p25, 1 = aigu/p75). */
const CARACTERES: Record<string, number> = {
  grave: 0.1, posée: 0.25, neutre: 0.5, vive: 0.7, aigu: 0.9,
};

/**
 * Crée une voix DÉTERMINISTE pour la catégorie demandée : la F0 visée est
 * échantillonnée DANS la plage mesurée (jamais hors du monde réel), le
 * caractère la positionne (grave→aigu), la graine varie finement.
 */
export function creerVoix(spec: {
  categorie: string;
  caractere?: string;
  graine: number;
}): VoixGeneree {
  const cles = CATEGORIES[spec.categorie];
  if (!cles) {
    throw new Error(
      `Catégorie de voix inconnue : ${spec.categorie} (créables : ${CATEGORIES_VOIX_CREATABLE.join(", ")})`,
    );
  }
  const cleBanque = cles.find((c) => PLAGES_VOIX_IT154[c]);
  if (!cleBanque) {
    throw new Error(`Aucune plage mesurée disponible pour ${spec.categorie} — collecte it.154 requise.`);
  }
  const plage = PLAGES_VOIX_IT154[cleBanque];
  const caractere = spec.caractere && CARACTERES[spec.caractere] !== undefined ? spec.caractere : "neutre";
  const position = CARACTERES[caractere];
  const rng = mulberry32(spec.graine);
  // ±12 % de variation intra-caractère, bornée à la plage mesurée.
  const jinter = (rng() - 0.5) * 0.24;
  const t = Math.min(1, Math.max(0, position + jinter));
  const f0Cible = Math.round(plage.f0P25 + (plage.f0P75 - plage.f0P25) * t);
  const st = 12 * Math.log2(f0Cible / F0_BASE_FSIWIS);
  const transpositionDemiTons = Number(Math.max(-14, Math.min(14, st)).toFixed(2));
  const vitesse = Number((caractere === "grave" ? 0.92 : caractere === "aigu" ? 1.1 : 1.0 + (rng() - 0.5) * 0.08).toFixed(3));
  return {
    id: `creer-${spec.categorie}-${caractere}-${spec.graine}`,
    categorie: spec.categorie,
    cleBanque,
    caractere,
    transpositionDemiTons,
    vitesse,
    f0Cible,
    plageSource: plage,
  };
}

/** Synthétise un texte AVEC la voix créée (100 % local). */
export async function synthetiserVoixGeneree(
  v: VoixGeneree,
  texte: string,
): Promise<ParoleLocale> {
  return genererParoleLocale({
    texte,
    voix: "ff_siwis",
    demiTonsSupplementaires: v.transpositionDemiTons,
    vitesse: v.vitesse,
  });
}

/** Génère n voix distinctes et déterministes (création libre de Gen3ia). */
export function listerVoixGenerees(
  graine: number,
  categories: readonly string[] = CATEGORIES_VOIX_CREATABLE,
): VoixGeneree[] {
  return categories.map((c, i) => creerVoix({ categorie: c, graine: graine + i * 101 }));
}

/* ================================================================== */
/* Vocalisations animales procédurales (stylisées, F0 réelles)         */
/* ================================================================== */

export interface VocalisationAnimale {
  wav: Buffer;
  meta: {
    moteur: "gen3-vocalisation-animale-procedurale";
    categorie: string;
    f0Plage: [number, number];
    dureeSecondes: number;
    note: string;
  };
}

const FS_ANIM = 24_000;

/** Balayage de hauteur + harmoniques + bruit soufflé + enveloppe. */
function vocalisation(
  fs: number,
  segments: Array<{ duree: number; f0De: number; f0Vers: number; vib: number; bruit: number; gain: number }>,
): Float32Array {
  const total = segments.reduce((s, seg) => s + seg.duree * fs, 0);
  const out = new Float32Array(Math.floor(total));
  let curseur = 0;
  let phase = 0;
  for (const seg of segments) {
    const n = Math.floor(seg.duree * fs);
    for (let i = 0; i < n; i++) {
      const t = i / Math.max(1, n - 1);
      const f0 = seg.f0De + (seg.f0Vers - seg.f0De) * t
        + seg.vib * Math.sin((i / fs) * 2 * Math.PI * 6);
      phase += (2 * Math.PI * f0) / fs;
      const env = Math.sin(Math.PI * Math.min(1, t)) ** 0.7; // attaque/retombée
      const harmonique = Math.sin(phase) + 0.45 * Math.sin(2 * phase) + 0.22 * Math.sin(3 * phase);
      const souffle = (Math.random() * 2 - 1) * seg.bruit;
      out[curseur + i] = (harmonique * 0.6 + souffle) * env * seg.gain;
    }
    curseur += n;
  }
  return out;
}

const PROFILS_ANIMAUX: Record<
  string,
  { plages: Array<{ de: number; vers: number }>; segments: (f0: number, r: () => number) => Array<{ duree: number; f0De: number; f0Vers: number; vib: number; bruit: number; gain: number }> }
> = {
  chien: {
    plages: [{ de: 120, vers: 260 }],
    segments: (f0) => [0, 0.35, 0.5].map((pause, i) => ({
      duree: pause === 0 ? 0.22 : 0.18,
      f0De: f0 * (i === 1 ? 1.15 : 1),
      f0Vers: f0 * (i === 1 ? 0.75 : 0.8),
      vib: f0 * 0.06, bruit: 0.22, gain: 0.8,
    })).concat([{ duree: 0.12, f0De: f0 * 0.9, f0Vers: f0 * 0.8, vib: f0 * 0.04, bruit: 0.15, gain: 0.5 }]),
  },
  chat: {
    plages: [{ de: 420, vers: 700 }],
    segments: (f0) => [{
      duree: 0.7, f0De: f0 * 0.75, f0Vers: f0 * 1.15, vib: f0 * 0.12, bruit: 0.1, gain: 0.7,
    }, { duree: 0.3, f0De: f0 * 0.95, f0Vers: f0 * 0.7, vib: f0 * 0.08, bruit: 0.08, gain: 0.5 }],
  },
  vache: {
    plages: [{ de: 85, vers: 150 }],
    segments: (f0) => [{
      duree: 1.1, f0De: f0 * 1.2, f0Vers: f0 * 0.85, vib: f0 * 0.08, bruit: 0.14, gain: 0.85,
    }, { duree: 0.4, f0De: f0, f0Vers: f0 * 0.8, vib: f0 * 0.05, bruit: 0.1, gain: 0.55 }],
  },
  mouton: {
    plages: [{ de: 220, vers: 330 }],
    segments: (f0) => [{
      duree: 0.8, f0De: f0 * 1.1, f0Vers: f0 * 0.95, vib: f0 * 0.18, bruit: 0.25, gain: 0.7,
    }],
  },
  coq: {
    plages: [{ de: 550, vers: 820 }],
    segments: (f0) => [{
      duree: 0.35, f0De: f0 * 0.8, f0Vers: f0 * 1.3, vib: f0 * 0.05, bruit: 0.08, gain: 0.8,
    }, { duree: 0.45, f0De: f0 * 1.25, f0Vers: f0 * 0.9, vib: f0 * 0.06, bruit: 0.08, gain: 0.75 }],
  },
  grenouille: {
    plages: [{ de: 150, vers: 210 }],
    segments: (f0) => [{
      duree: 0.22, f0De: f0 * 1.15, f0Vers: f0 * 0.85, vib: f0 * 0.25, bruit: 0.18, gain: 0.7,
    }, { duree: 0.3, f0De: f0, f0Vers: f0 * 0.9, vib: f0 * 0.2, bruit: 0.15, gain: 0.55 }],
  },
};

/**
 * Reproduction STYLISÉE d'une vocalisation animale, 100 % locale :
 * hauteur calée sur la plage F0 réelle de la banque, variation ±10 % par
 * graine. Ce n'est pas un échantillon du monde — c'est une synthèse
 * paramétrique honnête (le moteur n'a pas de modèle neuronal animal).
 */
export function synthetiserVocalisationAnimale(spec: {
  categorie: string;
  graine: number;
}): VocalisationAnimale {
  const profil = PROFILS_ANIMAUX[spec.categorie];
  const plageBanque = PLAGES_VOIX_IT154[spec.categorie];
  if (!profil) {
    throw new Error(`Vocalisation inconnue : ${spec.categorie} (${Object.keys(PROFILS_ANIMAUX).join(", ")})`);
  }
  const rng = mulberry32(spec.graine);
  // F0 médiane : banque réelle si récoltée, sinon plage du profil.
  const f0Base = plageBanque
    ? plageBanque.f0Mediane
    : (profil.plages[0].de + profil.plages[0].vers) / 2;
  const f0 = f0Base * (0.9 + rng() * 0.2); // variation individuelle
  const segments = profil.segments(f0, rng);
  const echant = vocalisation(FS_ANIM, segments);
  const wav = ecrireWavPcm16(echant, FS_ANIM);
  const plage: [number, number] = plageBanque
    ? [plageBanque.f0P25, plageBanque.f0P75]
    : [profil.plages[0].de, profil.plages[0].vers];
  return {
    wav,
    meta: {
      moteur: "gen3-vocalisation-animale-procedurale",
      categorie: spec.categorie,
      f0Plage: plage,
      dureeSecondes: Number((echant.length / FS_ANIM).toFixed(2)),
      note: "Synthèse procédurale locale stylisée, hauteur calée sur les F0 réelles de la banque de voix (ESC-50) — pas un échantillon réel.",
    },
  };
}
