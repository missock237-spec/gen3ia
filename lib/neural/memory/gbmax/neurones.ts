/**
 * GBMA-X — MODULE A : BIOLOGICAL NEURAL CORE (CPU uniquement).
 * Neurones à intégration-fuite DÉCLENCHÉS PAR ÉVÉNEMENT (variante LIF) :
 * aucun calcul permanent — le potentiel est mis à jour uniquement quand
 * une entrée arrive (horloge logique = compteur d'événements, pas un
 * temps réel simulé permanent).
 *
 * Synapses CLAIRMESÉES (Map d'adjacence, jamais de matrice dense N×N).
 * Plasticité : Hebbian (co-activation), STDP (timing pré→post), borne
 * [0,1], régulation périodique de la somme des poids sortants (protection
 * contre l'explosion des poids), stabilité et croissance mesurée et
 * réversible (élagage des neurones à stabilité nulle et sans connexion).
 */

export interface Neurone {
  readonly id: number;
  /** Domaine de spécialisation (thème gen3, modalité, région hippocampique). */
  domaine: string;
  /** Potentiel de membrane courant (0..seuil). */
  potentiel: number;
  /** Activation récente (décroît à chaque événement global). */
  activation: number;
  seuil: number;
  /** Fréquence oscillatoire simulée (Hz, bande porteuse gen3) et phase (rad). */
  frequence: number;
  phase: number;
  amplitude: number;
  /** Capacité de plasticité (0..1) — décroît avec la consolidation. */
  plasticite: number;
  /** Indice de stabilité (0..1) — croît quand le neurone est réactivé et consolidé. */
  stabilite: number;
  /** Historique compact : compteurs d'émission (pas de trace détaillée). */
  emissions: number;
  derniereEmission: number; // horloge logique
  enmemoire: boolean; // false = élagué (réversible)
}

export interface Synapse {
  source: number;
  cible: number;
  /** Poids synaptique 0..1. */
  poids: number;
  /** Force de connexion (0..1) — probabilité d'usage dans la propagation. */
  force: number;
  plasticite: number;
  /** État de consolidation : labile → stabilisée → consolidée. */
  consolidation: 0 | 1 | 2;
  /** Horloge logique de la dernière activation (pour STDP). */
  derniereActivation: number;
}

export interface ReseauNeural {
  neurones: Map<number, Neurone>;
  /** Adjacence clairsemée : id source → Map(id cible → synapse). */
  sortants: Map<number, Map<number, Synapse>>;
  entrants: Map<number, Map<number, Synapse>>;
  horloge: number;
  prochainId: number;
  /** Bornes de capacité (paliers). */
  capaciteMax: number;
}

export function creerReseau(capaciteMax = 10000): ReseauNeural {
  return { neurones: new Map(), sortants: new Map(), entrants: new Map(), horloge: 0, prochainId: 0, capaciteMax };
}

/** Constantes du modèle (mesurables, documentées — pas des mesures biologiques). */
export const TAU_FUITE = 8;          // constante de temps (événements)
export const SEUIL_DEFAUT = 1.0;
export const ETHeA = 0.08;           // taux Hebbian
export const ETA_STDP = 0.05;        // taux STDP
export const FENETRE_STDP = 4;       // fenêtre de timing (événements)
export const REGULATION_SOMME = 6.0; // somme max des poids sortants par neurone

/** Crée un neurone (croissance mesurée : refus si capacité atteinte). */
export function croitreNeurone(reseau: ReseauNeural, domaine: string, frequence: number, phase: number, motif?: "dentate" | "ca3" | "ca1" | "gateway" | "concept"): Neurone | null {
  if (reseau.neurones.size >= reseau.capaciteMax) return null;
  const n: Neurone = {
    id: reseau.prochainId++,
    domaine: motif ? `${domaine}:${motif}` : domaine,
    potentiel: 0, activation: 0, seuil: SEUIL_DEFAUT,
    frequence, phase, amplitude: 1,
    plasticite: 1, stabilite: 0, emissions: 0, derniereEmission: 0, enmemoire: true,
  };
  reseau.neurones.set(n.id, n);
  return n;
}

/** Connecte deux neurones (connexion clairsemée réelle). */
export function connecter(reseau: ReseauNeural, source: number, cible: number, poids: number): Synapse | null {
  if (!reseau.neurones.has(source) || !reseau.neurones.has(cible)) return null;
  const existante = reseau.sortants.get(source)?.get(cible);
  if (existante) { existante.poids = Math.min(1, Math.max(0, poids)); return existante; }
  const s: Synapse = { source, cible, poids: Math.min(1, Math.max(0, poids)), force: Math.min(1, poids), plasticite: 1, consolidation: 0, derniereActivation: -1 };
  if (!reseau.sortants.has(source)) reseau.sortants.set(source, new Map());
  if (!reseau.entrants.has(cible)) reseau.entrants.set(cible, new Map());
  reseau.sortants.get(source)!.set(cible, s);
  reseau.entrants.get(cible)!.set(source, s);
  return s;
}

/** Événement d'entrée sur un neurone : intègre, fuit, tire éventuellement. */
export function integrerEntree(reseau: ReseauNeural, cible: number, courant: number): boolean {
  const n = reseau.neurones.get(cible);
  if (!n || !n.enmemoire) return false;
  reseau.horloge++;
  // Fuite exponentielle vers le repos (0) depuis le dernier événement.
  n.potentiel = n.potentiel * Math.exp(-1 / TAU_FUITE) + courant;
  if (n.potentiel >= n.seuil) {
    n.potentiel = 0;
    n.activation = 1;
    n.emissions++;
    n.derniereEmission = reseau.horloge;
    n.stabilite = Math.min(1, n.stabilite + 0.02);
    propager(reseau, cible);
    return true;
  }
  n.activation = Math.max(n.activation * 0.6, Math.min(0.99, courant));
  return false;
}

/** Propagation d'un spike aux sortants (amorçage Hebbian/STDP). */
function propager(reseau: ReseauNeural, source: number): void {
  const sortants = reseau.sortants.get(source);
  if (!sortants) return;
  const pre = reseau.neurones.get(source)!;
  for (const [, s] of sortants) {
    const cible = reseau.neurones.get(s.cible);
    if (!cible || !cible.enmemoire) continue;
    const dt = reseau.horloge - s.derniereActivation;
    s.derniereActivation = reseau.horloge;
    // STDP : renforcement si le pré a tiré juste avant (LTP), affaiblissement sinon (LTD léger).
    if (dt <= FENETRE_STDP) s.poids = Math.min(1, s.poids + ETA_STDP * pre.plasticite * (1 - dt / (FENETRE_STDP + 1)));
    else s.poids = Math.max(0, s.poids - ETA_STDP * 0.2);
    s.force = 0.7 * s.force + 0.3 * s.poids;
    // Transmission vers la cible (récursion contrôlée : le courant diminue).
    integrerEntree(reseau, s.cible, s.poids * pre.amplitude * 0.8);
  }
}

/** Hebbian : co-activation pré/post → renforcement de la liaison. */
export function renforcerHebbian(reseau: ReseauNeural, source: number, cible: number, eta = ETHeA): void {
  const s = reseau.sortants.get(source)?.get(cible);
  if (!s) return;
  s.poids = Math.min(1, s.poids + eta * s.plasticite);
  s.force = 0.7 * s.force + 0.3 * s.poids;
}

/** Décroissance globale douce des activations (appelée après chaque cycle). */
export function refroidir(reseau: ReseauNeural): void {
  for (const [, n] of reseau.neurones) {
    n.activation *= 0.5;
    n.potentiel *= 0.5;
  }
}

/** Régulation : borne la somme des poids sortants (anti-explosion). */
export function reguler(reseau: ReseauNeural): number {
  let corrigees = 0;
  for (const [, sortants] of reseau.sortants) {
    let somme = 0;
    for (const [, s] of sortants) somme += s.poids;
    if (somme > REGULATION_SOMME) {
      const g = REGULATION_SOMME / somme;
      for (const [, s] of sortants) s.poids *= g;
      corrigees++;
    }
  }
  return corrigees;
}

/** Élagage réversible : désactive les neurones labiles sans usage (jamais les consolidés). */
export function elager(reseau: ReseauNeural, seuilInactivite = 500): number {
  let elagues = 0;
  for (const [, n] of reseau.neurones) {
    const stabilise = n.stabilite > 0.5 || n.domaine.includes("consolide");
    const inactif = reseau.horloge - n.derniereEmission > seuilInactivite && n.emissions === 0;
    if (!stabilise && inactif && n.enmemoire) { n.enmemoire = false; elagues++; }
  }
  return elagues;
}

/** Statistiques réelles du réseau (mesures, pas des promesses). */
export function statistiques(reseau: ReseauNeural): { neurones: number; actifs: number; synapses: number; horloge: number } {
  let actifs = 0, synapses = 0;
  for (const [, n] of reseau.neurones) if (n.enmemoire) actifs++;
  for (const [, m] of reseau.sortants) synapses += m.size;
  return { neurones: actifs, actifs, synapses, horloge: reseau.horloge };
}
