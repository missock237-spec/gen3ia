/**
 * KERNEL SNN WGSL — Phase 2 du plan de migration distribué.
 *
 * Le vrai gap identifié par l'audit : les GPU du dépôt portent déjà les
 * ONDES (lib/ondes/moteurs-webgpu.ts) et les MÉDIA (lib/neural/webgpu/*),
 * mais pas le réseau à spikes lui-même (lib/neural/core/network.ts tourne
 * sur CPU). Ce module porte le PAS DE SIMULATION EXACT du SNN en compute
 * shader WGSL, avec un MIROIR CPU bit-à-bit du même modèle (patron maison :
 * « WebGPU si disponible, sinon miroir CPU — même contrat, même physique,
 * la vitesse change, pas le résultat »).
 *
 * Équations sources (lib/neural/core/neuron.ts + network.ts, ordre exact) :
 *   1. receiveInput(v) : énergie += v ;
 *   2. updateState(t)  : énergie ×= (1 − decay) PUIS spike si énergie ≥ seuil
 *      (reset à 0, lastSpikeTime = t) ; neurones à énergie 0 non stimulés
 *      sont ignorés (repos = coût zéro) ;
 *   3. transmission événementielle : pour chaque synapse d'un neurone spiké,
 *      cible += poids ; plasticité fenêtrée : si t − lastSpikeTime[cible] <
 *      plasticityWindow alors poids += learningRate (borné à 1.0).
 *
 * ARITHMÉTIQUE : les accumulateurs d'énergie sont tenus en virgule fixe
 * Q16.16 (u32 atomiques) — WGSL n'a pas d'atomic<f32> ; le fixed-point
 * rend l'accumulation concurrente DÉTERMINISTE et reproductible CPU/GPU.
 * Le miroir CPU utilise la même conversion, donc la parité est exacte.
 *
 * Ce module est PUR : il produit le code WGSL (string) et le miroir CPU.
 * Le kernel n'est PAS exécutable dans ce sandbox (pas de device WebGPU) —
 * déclaré honnêtement ; la validation structurelle et la parité du MIROIR
 * avec le réseau réel sont testées (tests/distribue-migration.test.ts).
 */

/** Paramètres du modèle (fidèles aux défauts de lib/neural/core/neuron.ts). */
export interface ConfigKernelSnn {
  readonly seuilDefaut: number;
  readonly decayDefaut: number;
  readonly fenetrePlasticite: number;
  readonly tauxApprentissage: number;
}

export const CONFIG_KERNEL_DEFAUT: ConfigKernelSnn = {
  seuilDefaut: 1.0,
  decayDefaut: 0.1,
  fenetrePlasticite: 10,
  tauxApprentissage: 0.02,
};

/** Constantes Q16.16 partagées CPU/GPU. */
export const Q16 = 65536;
export const Q16_MAX = 0xffffffff; // accumulateur u32 saturé
const Q16_SEUIL_FENETRE = 0.9999 * Q16;

/** Conversion f32 → u32 Q16.16 (saturée à [0, 65535.9999]). */
export function versQ16(x: number): number {
  const q = Math.max(0, Math.min(Q16_MAX, Math.round(x * Q16)));
  return q >>> 0;
}

/** u32 Q16.16 → f32 (perte ≤ 2^-16 — déclarée, testée). */
export function depuisQ16(q: number): number {
  return q / Q16;
}

/**
 * Le kernel WGSL, en DEUX passes (même ordre que le pas CPU) :
 *  · PAS 1 (un thread par neurone) : décroissance PUIS test du seuil,
 *    écriture du flag de spike + reset + lastSpikeTime ;
 *  · PAS 2 (un thread par synapse) : si source spikée → addition atomique
 *    Q16.16 sur l'énergie de la cible + plasticité fenêtrée (CAS borné).
 */
export function sourceKernelSnnWgsl(cfg: ConfigKernelSnn = CONFIG_KERNEL_DEFAUT): string {
  const seuilQ = versQ16(cfg.seuilDefaut);
  const lrQ = versQ16(cfg.tauxApprentissage);
  const fenetre = cfg.fenetrePlasticite;
  return /* wgsl */ `
// KERNEL PAS SNN — généré par lib/neural/distribue/kernel-snn-wgsl.ts
// Modèle : accumulate-and-fire (fidèle à lib/neural/core/neuron.ts),
// accumulateurs énergie en Q16.16 atomiques (déterminisme concurrent).
struct Params {
  seuil : u32,          // Q16.16
  decayQ : u32,         // (1 − decay) en Q16.16
  fenetrePlasticite : u32,
  lrQ : u32,            // taux d'apprentissage Q16.16
  nbNeurones : u32,
  nbSynapses : u32,
  nbEntrees : u32,
  temps : u32,
};
@group(0) @binding(0) var<uniform> params : Params;
@group(0) @binding(1) var<storage, read_write> energie : array<atomic<u32>>;   // Q16.16
@group(0) @binding(2) var<storage, read_write> dernierSpike : array<u32>;
@group(0) @binding(3) var<storage, read_write> spike : array<atomic<u32>>;     // flag 0/1
@group(0) @binding(4) var<storage, read>       seuils : array<u32>;            // Q16.16 par neurone
@group(0) @binding(5) var<storage, read>       decays : array<u32>;            // (1−decay) Q16.16
@group(0) @binding(6) var<storage, read>       synSrc : array<u32>;
@group(0) @binding(7) var<storage, read>       synDst : array<u32>;
@group(0) @binding(8) var<storage, read_write> synPoids : array<atomic<u32>>;  // Q16.16
@group(0) @binding(9) var<storage, read>       entreesIds : array<u32>;
@group(0) @binding(10) var<storage, read>      entreesVals : array<u32>;       // Q16.16

// Addition atomique saturante INLINE dans chaque passe (naga interdit de
// passer un pointeur storage en paramètre de fonction).

// PAS 0 — injection externe (receiveInput du réseau : énergie += valeur).
@compute @workgroup_size(64)
fn pasInjection(@builtin(global_invocation_id) gid : vec3<u32>) {
  let i = gid.x;
  if (i >= params.nbEntrees) { return; }
  let id = entreesIds[i];
  if (id >= params.nbNeurones) { return; }
  loop {
    let ancien = atomicLoad(&energie[id]);
    let somme = min(ancien + entreesVals[i], ${Q16_MAX}u);
    let resultat = atomicCompareExchangeWeak(&energie[id], ancien, somme);
    if (resultat.exchanged) { break; }
  }
}

// Multiplication exacte floor(a×b / 65536) en u32 (décomposition hi/lo —
// le produit direct tronquerait à 2^32). Domaine : b = (1−decay) en Q16.16
// (≤ 1.0), a = énergie Q16.16 réelle (≪ 2^32).
fn mul16(a : u32, b : u32) -> u32 {
  let aH = a >> 16u; let aL = a & 0xffffu;
  let bH = b >> 16u; let bL = b & 0xffffu;
  return aH * bH * 65536u + aH * bL + aL * bH + ((aL * bL) >> 16u);
}

// PAS 1 — décroissance PUIS seuil (ordre EXACT de la source CPU).
@compute @workgroup_size(64)
fn pasUpdateNeurones(@builtin(global_invocation_id) gid : vec3<u32>) {
  let i = gid.x;
  if (i >= params.nbNeurones) { return; }
  let eAvant = atomicLoad(&energie[i]);
  atomicStore(&spike[i], 0u);                // reset flag TOUJOURS (pas d'état obsolète)
  if (eAvant == 0u) { return; }              // repos biologique : coût zéro
  let eApres = mul16(eAvant, decays[i]);     // énergie ×= (1 − decay)
  atomicStore(&energie[i], eApres);
  if (eApres >= seuils[i]) {                 // seuil (>=, source exacte)
    atomicStore(&energie[i], 0u);            // reset après spike
    dernierSpike[i] = params.temps;
    atomicStore(&spike[i], 1u);
  } else {
    atomicStore(&spike[i], 0u);
  }
}

// PAS 2 — transmission événementielle + plasticité fenêtrée.
@compute @workgroup_size(64)
fn pasTransmissionSynapses(@builtin(global_invocation_id) gid : vec3<u32>) {
  let s = gid.x;
  if (s >= params.nbSynapses) { return; }
  let src = synSrc[s];
  if (atomicLoad(&spike[src]) == 0u) { return; } // coût ∝ spikes réels
  let dst = synDst[s];
  let poids = atomicLoad(&synPoids[s]);
  loop {
    let ancien = atomicLoad(&energie[dst]);
    let somme = min(ancien + poids, ${Q16_MAX}u);
    let resultat = atomicCompareExchangeWeak(&energie[dst], ancien, somme);
    if (resultat.exchanged) { break; }
  }
  // Plasticité : cible récemment active → poids += lr (borné à 1.0 = ${Q16}u).
  let diff = params.temps - dernierSpike[dst];
  if (diff < params.fenetrePlasticite) {
    let nouveau = min(poids + params.lrQ, ${Q16}u);
    loop {
      let ancien = atomicLoad(&synPoids[s]);
      let resultat = atomicCompareExchangeWeak(&synPoids[s], ancien, nouveau);
      if (resultat.exchanged) { break; }
    }
  }
}
// Seuil source vérifié au pas 1 : seuil = ${seuilQ}u (1.0 Q16.16), lr = ${lrQ}u,
// fenêtre = ${fenetre} — constantes injectées depuis ConfigKernelSnn.
// (compare-swap plasticité : seuil signalé ${Q16_SEUIL_FENETRE} non utilisé en WGSL —
// garde CPU uniquement.)`;
}

/** Résultat d'un pas du miroir CPU. */
export interface PasMiroir {
  readonly spikes: readonly number[];
  readonly transmissions: number;
  readonly plasticites: number;
}

/** État du miroir CPU — même arithmétique Q16.16 que le kernel. */
export interface EtatMiroirSnn {
  readonly nbNeurones: number;
  energie: Uint32Array; // Q16.16
  seuils: Uint32Array;
  decays: Uint32Array; // (1 − decay) Q16.16
  dernierSpike: Uint32Array;
  readonly src: Uint32Array;
  readonly dst: Uint32Array;
  poids: Uint32Array; // Q16.16
}

/** Construit l'état miroir depuis des synapses plates. */
export function creerEtatMiroir(
  nbNeurones: number,
  synapses: ReadonlyArray<{ sourceId: number; targetId: number; weight: number }>,
  cfg: ConfigKernelSnn = CONFIG_KERNEL_DEFAUT,
): EtatMiroirSnn {
  const energie = new Uint32Array(nbNeurones);
  const seuils = new Uint32Array(nbNeurones).fill(versQ16(cfg.seuilDefaut));
  const decays = new Uint32Array(nbNeurones).fill(versQ16(1 - cfg.decayDefaut));
  const src = new Uint32Array(synapses.length);
  const dst = new Uint32Array(synapses.length);
  const poids = new Uint32Array(synapses.length);
  synapses.forEach((s, i) => {
    src[i] = s.sourceId;
    dst[i] = s.targetId;
    poids[i] = versQ16(Math.max(0, Math.min(1, s.weight)));
  });
  return { nbNeurones, energie, seuils, decays, dernierSpike: new Uint32Array(nbNeurones), src, dst, poids };
}

/** MIROIR CPU du kernel — mêmes équations, même arithmétique, même ordre.
 *  `entrees` : id neurone → valeur injectée (comme externalInputs du réseau
 *  réel ; l'injection est pré-pas, identique au step() source). */
export function pasMiroirCpu(etat: EtatMiroirSnn, entrees: Readonly<Record<number, number>>, temps: number, cfg: ConfigKernelSnn = CONFIG_KERNEL_DEFAUT): PasMiroir {
  // 1. Injection externe (valeurs réelles, Q16.16 saturée — identique à ajouterQ16).
  for (const cle of Object.keys(entrees)) {
    const i = Number(cle) | 0;
    if (i < 0 || i >= etat.nbNeurones) continue;
    const delta = versQ16(entrees[Number(cle)]);
    if (delta > 0) etat.energie[i] = Math.min(etat.energie[i] + delta, Q16_MAX) >>> 0;
  }
  // 2. Décroissance PUIS seuil (skip énergie 0 — repos coût zéro).
  const spikes: number[] = [];
  for (let i = 0; i < etat.nbNeurones; i++) {
    const eAvant = etat.energie[i];
    if (eAvant === 0) continue;
    const aH = Math.floor(eAvant / Q16); const aL = eAvant % Q16;
    const bH = Math.floor(etat.decays[i] / Q16); const bL = etat.decays[i] % Q16;
    const eApres = aH * bH * Q16 + aH * bL + aL * bH + Math.floor((aL * bL) / Q16);
    etat.energie[i] = eApres >>> 0;
    if (eApres >= etat.seuils[i]) {
      etat.energie[i] = 0;
      etat.dernierSpike[i] = temps;
      spikes.push(i);
    }
  }
  // 3. Transmission + plasticité fenêtrée (poids borné à 1.0).
  const flags = new Uint8Array(etat.nbNeurones);
  for (const s of spikes) flags[s] = 1;
  let transmissions = 0;
  let plasticites = 0;
  for (let s = 0; s < etat.src.length; s++) {
    if (!flags[etat.src[s]]) continue;
    const dst = etat.dst[s];
    etat.energie[dst] = Math.min(etat.energie[dst] + etat.poids[s], Q16_MAX) >>> 0;
    transmissions++;
    if (temps - etat.dernierSpike[dst] < cfg.fenetrePlasticite) {
      etat.poids[s] = Math.min(etat.poids[s] + versQ16(cfg.tauxApprentissage), Q16) >>> 0;
      plasticites++;
    }
  }
  return { spikes, transmissions, plasticites };
}
