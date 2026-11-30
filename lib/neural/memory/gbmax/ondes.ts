/**
 * GBMA-X — MODULE D : OSCILLATORY MEMORY ENGINE (priorité stratégique).
 * S'appuie sur le système d'ondes GEN3 RÉEL (lib/neural/training/
 * entrainement-ondes.ts : bandes porteuses par domaine, analyserOndeTexte)
 * — chaque représentation mémorielle reçoit une signature oscillatoire
 * W(t) = A·sin(2πft+φ) avec f sur la BANDE PORTEUSE gen3 de son domaine,
 * φ déterministe par contenu, A par importance.
 *
 * HONNÊTETÉ : f, φ, A sont des paramètres SIMULÉS normalisés et mesurables
 * (pas des mesures biologiques). Les ondes ne sont PAS le seul mécanisme
 * d'identification : le moteur de classement hybride combine oscillation,
 * vecteurs, graphe, contexte et fiabilité (pondérations configurables).
 */
import { bandeDuDomaine, porteurBande, BANDES_VOCABULAIRE_ONDES } from "@/lib/neural/training/entrainement-ondes";

export interface SignatureOnde {
  readonly cle: string;      // identifiant unique (anti-collision)
  readonly souvenirId: string;
  readonly bande: number;    // bande porteuse gen3 (0..7)
  readonly frequence: number; // Hz simulé (sur la bande)
  readonly phase: number;    // rad [0..2π)
  readonly amplitude: number; // 0.5..1
  readonly domaine: string;
  readonly stabilité: number;
  readonly version: number;
}

export interface RegistreOndes {
  signatures: Map<string, SignatureOnde>;
  /** Index par bande pour la recherche résonante O(1). */
  parBande: Map<number, Set<string>>;
  /** Nombre de collisions corrigées (mesure). */
  collisionsCorrigees: number;
  version: number;
}

export function creerRegistreOndes(): RegistreOndes {
  return { signatures: new Map(), parBande: new Map(), collisionsCorrigees: 0, version: 1 };
}

function hash32(texte: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < texte.length; i++) { h ^= texte.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** Affecte une signature UNIQUE (anti-collision mesurée : décalage de phase). */
export function signer(registre: RegistreOndes, souvenirId: string, contenu: string, domaine: string, importance = 0.5): SignatureOnde {
  const bande = bandeDuDomaine(domaine) % BANDES_VOCABULAIRE_ONDES;
  const h = hash32(contenu);
  const base = porteurBande(bande);
  let phase = (h % 1000) / 1000 * 2 * Math.PI;
  let cle = `${base.toFixed(1)}|${phase.toFixed(4)}|${hash32(souvenirId).toString(16)}`;
  // Anti-collision : la clé inclut le hash du souvenir (quasi-impossible) ;
  // au cas réel d'identique de contenu+id, on décale la phase mesurée.
  while (registre.signatures.has(cle)) {
    registre.collisionsCorrigees++;
    phase = (phase + Math.PI / 8) % (2 * Math.PI);
    cle = `${base.toFixed(1)}|${phase.toFixed(4)}|${hash32(souvenirId + registre.collisionsCorrigees).toString(16)}`;
  }
  const sig: SignatureOnde = {
    cle, souvenirId, bande,
    frequence: base + (h % 17) * 0.1,   // micro-variation déterministe dans la bande
    phase, amplitude: 0.5 + Math.min(0.5, importance),
    domaine, stabilité: 0, version: registre.version,
  };
  registre.signatures.set(cle, sig);
  if (!registre.parBande.has(bande)) registre.parBande.set(bande, new Set());
  registre.parBande.get(bande)!.add(cle);
  return sig;
}

/** Évaluation réelle de W(t) = A·sin(2πft+φ). */
export function evaluerOnde(sig: SignatureOnde, t: number): number {
  return sig.amplitude * Math.sin(2 * Math.PI * sig.frequence * t + sig.phase);
}

/** Affinité oscillatoire entre deux signatures (bandes gen3 + phase). */
export function affiniteOscillatoire(a: SignatureOnde, b: SignatureOnde): number {
  if (Math.abs(a.bande - b.bande) > 1) return 0; // bandes gen3 voisines seulement
  const affiniteF = Math.exp(-Math.abs(a.frequence - b.frequence) / 25);
  const coherencePhase = (Math.cos(a.phase - b.phase) + 1) / 2; // 0..1
  return 0.6 * affiniteF + 0.4 * coherencePhase;
}

/** Recherche RÉSONANTE : question → signatures compatibles (Top-K). */
export function resonances(registre: RegistreOndes, contenuQuestion: string, domaineQuestion: string, k = 10): Array<{ cle: string; souvenirId: string; score: number }> {
  const bandeQ = bandeDuDomaine(domaineQuestion) % BANDES_VOCABULAIRE_ONDES;
  const h = hash32(contenuQuestion);
  const fQ = porteurBande(bandeQ) + (h % 17) * 0.1;
  const phaseQ = (h % 1000) / 1000 * 2 * Math.PI;
  const sortie: Array<{ cle: string; souvenirId: string; score: number }> = [];
  const bandesCibles = [bandeQ, (bandeQ + 1) % BANDES_VOCABULAIRE_ONDES, (bandeQ + BANDES_VOCABULAIRE_ONDES - 1) % BANDES_VOCABULAIRE_ONDES];
  for (const bande of bandesCibles) {
    const cles = registre.parBande.get(bande);
    if (!cles) continue;
    for (const cle of cles) {
      const sig = registre.signatures.get(cle)!;
      const score = Math.exp(-Math.abs(sig.frequence - fQ) / 25) * ((Math.cos(sig.phase - phaseQ) + 1) / 2) * sig.amplitude;
      if (score > 0.15) sortie.push({ cle, souvenirId: sig.souvenirId, score });
    }
  }
  sortie.sort((a, b) => b.score - a.score);
  return sortie.slice(0, k);
}
