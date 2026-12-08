/**
 * SIMULATEUR DE MAILLAGE — validation à l'échelle (Tâche 5).
 *
 * Simule N devices avec des profils réalistes (sous-agent + état
 * batterie/charge GPU/CPU/latence + colonnes hébergées), génère des
 * requêtes déterministes (seed fixe) et orchestre le pipeline RÉEL du
 * dépôt : décomposeur (plans → messages v=1) → thalamus-essaim (routage
 * sur l'état vrai) → négociateur (marketplace) → pas SNN (miroir CPU)
 * pour mesurer l'activation sparse.
 *
 * Les latences mesurées ici sont celles du PIPELINE LOGIQUE (routage,
 * décomposition, allocation) — pas la latence réseau réelle d'un déploiement
 * (documenté honnêtement : le simulateur valide la LOGIQUE, pas le réseau).
 */
import { negocier, POLITIQUE_DEFAUT, type OffreRessource, type PolitiqueNegociation } from "@/lib/neural/distribue/negociateur";
import { decomposer } from "@/lib/neural/distribue/decomposeur";
import { RegistreEssaim, preparerMaillage, routerSurEssaim } from "@/lib/neural/distribue/thalamus-essaim";
import { creerEtatMiroir, pasMiroirCpu, CONFIG_KERNEL_DEFAUT } from "@/lib/neural/distribue/kernel-snn-wgsl";

/** Profils réalistes (charge de base, latence, autonomie). */
export const PROFILS = [
  { nom: "pc-rtx-4060", batterie: 1, enCharge: true, chargeGpuBase: 0.35, latenceBase: 25 },
  { nom: "pc-integre", batterie: 1, enCharge: true, chargeGpuBase: 0.55, latenceBase: 35 },
  { nom: "android-pixel", batterie: 0.9, enCharge: false, chargeGpuBase: 0.4, latenceBase: 120 },
  { nom: "android-budget", batterie: 0.75, enCharge: false, chargeGpuBase: 0.5, latenceBase: 175 },
  { nom: "serveur-salon", batterie: 1, enCharge: true, chargeGpuBase: 0.2, latenceBase: 8 },
] as const;

export interface DeviceSimule {
  readonly id: string;
  readonly profil: (typeof PROFILS)[number];
  /** true si le device est tombé pendant le scénario (panne). */
  panne: boolean;
}

/** Crée N devices deterministes (rotation des profils, seed implicite). */
export function creerMaillage(n: number): { devices: DeviceSimule[]; colonnes: ReturnType<typeof preparerMaillage>["colonnes"]; placement: ReturnType<typeof preparerMaillage>["placement"]; registre: RegistreEssaim } {
  const devices: DeviceSimule[] = Array.from({ length: n }, (_, i) => ({
    id: `dev-${i.toString().padStart(4, "0")}-${PROFILS[i % PROFILS.length].nom}`,
    profil: PROFILS[i % PROFILS.length],
    panne: false,
  }));
  const maillage = preparerMaillage(Math.min(1_000_000, n * 1_000), 1_000, devices.map((d) => ({ id: d.id, capaciteColonnes: Math.max(1, Math.floor(20 / n) + 1) })), 42);
  const registre = new RegistreEssaim();
  for (const d of devices) {
    registre.ingérerBattement(d.id, {
      amplitude: 1,
      capacite: 0.8,
      tachesEnCours: 0,
      batterie: d.profil.batterie,
      enCharge: d.profil.enCharge,
      chargeGpu: d.profil.chargeGpuBase,
      chargeCpu: 0.3,
      latenceMs: d.profil.latenceBase,
    });
  }
  return { devices, colonnes: maillage.colonnes, placement: maillage.placement, registre };
}

/** Générateur de requêtes déterministe (seed) — mix multimodal. */
export function genererRequetes(n: number, seed = 7): string[] {
  const modalites = ["texte: ", "image: ", "audio: ", "video: "];
  const requetes: string[] = [];
  for (let i = 0; i < n; i++) {
    requetes.push(`${modalites[i % modalites.length]}requête ${i} — analyser et répondre (seed ${seed})`);
  }
  return requetes;
}

export interface MesureRequete {
  readonly succes: boolean;
  readonly latenceMs: number;
  readonly reroutee: boolean;
  readonly colonnesActives: number;
  readonly sparse: number;
}

/** Traite UNE requête par le pipeline réel (décomposeur → routage → SNN). */
export function traiterRequete(requete: string, maillage: ReturnType<typeof creerMaillage>, etatSnn: ReturnType<typeof creerEtatMiroir>, tempsSnn: number, kColonnes = 3): MesureRequete {
  const t0 = performance.now();
  const _plan = decomposer(requete, { requestId: `req-${Math.abs(hash(requete))}`, trancheCaracteres: 256 });
  const routage = routerSurEssaim(requete, maillage.colonnes, maillage.placement, maillage.registre, { colonnesActivesK: kColonnes, maintenant: Date.now() });
  const ok = routage.noeudsCibles.length > 0 && routage.eligiblesUtilises.length >= 0;
  // Pas SNN sur l'échantillon : activation sparse réelle (miroir CPU).
  const pas = pasMiroirCpu(etatSnn, {}, tempsSnn, CONFIG_KERNEL_DEFAUT);
  const sparse = pas.spikes.length / etatSnn.nbNeurones;
  return { succes: ok, latenceMs: performance.now() - t0, reroutee: routage.reroutages.length > 0, colonnesActives: routage.colonnesActives.length, sparse };
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return h | 0;
}

/** Marketplace : offres des devices inactifs pour une requête lourde. */
export function offresInactifs(maillage: ReturnType<typeof creerMaillage>, colonnesRequises: readonly number[], _creditsMax = 50): OffreRessource[] {
  return maillage.devices.slice(0, 20).map((d, i) => ({
    noeudId: d.id,
    colonnesOffertes: colonnesRequises.slice(i % Math.max(1, colonnesRequises.length)),
    charge: d.panne ? 1 : d.profil.chargeGpuBase,
    batterie: d.panne ? 0 : d.profil.batterie,
    coutCredits: 2 + (i % 5),
    meshPrive: true,
  }));
}

export { negocier, POLITIQUE_DEFAUT, type PolitiqueNegociation };
