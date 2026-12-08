/**
 * GPU RUNTIME — exécution RÉELLE du kernel SNN WGSL sur un device WebGPU
 * (Tâche 1 du plan d'intégration). Contrat unifié :
 *
 *   · GPU présent  → exécution compute réelle (Dawn/Chrome/Deno, backend
 *     Vulkan matériel ou SwiftShader logiciel) ;
 *   · GPU absent   → MIROIR CPU bit-à-bit (même arithmétique Q16.16, même
 *     ordre d'équations) — la physique change de support, jamais de valeur.
 *
 * Le module est PUR (aucune dépendance Node) : il tourne identiquement
 * dans le navigateur, dans Deno (--unstable-webgpu) et sous vitest.
 * La compilation du WGSL par le device vaut validation par l'implémentation
 * de référence : un code invalide fait échouer la création du module.
 *
 * Équations fidèles à lib/neural/core (ordre source) :
 *   pas 0 : injection (receiveInput : énergie += valeur) ;
 *   pas 1 : décroissance PUIS seuil >= (reset, lastSpikeTime) ;
 *   pas 2 : transmission événementielle + plasticité fenêtrée bornée.
 */

import { CONFIG_KERNEL_DEFAUT, versQ16, pasMiroirCpu, sourceKernelSnnWgsl, type ConfigKernelSnn, type EtatMiroirSnn, type PasMiroir } from "./kernel-snn-wgsl";

export type { PasMiroir, ConfigKernelSnn, EtatMiroirSnn };

/** Synapse plate (id source, id cible, poids f32 ∈ [0,1] — compressé 2-bit
 *  en stockage, DÉCOMPRIMÉ en float32 exact avant l'upload GPU : le
 *  garde-fou « ondes float32 » porte sur le CALCUL, la compression ne
 *  concerne que la persistance IndexedDB, jamais l'arithmétique). */
export interface SynapsePlate {
  readonly sourceId: number;
  readonly targetId: number;
  readonly weight: number;
}

/** Runtime GPU prêt à exécuter des pas. */
export interface RuntimeGpu {
  readonly moteur: "gpu";
  readonly nbNeurones: number;
  readonly nbSynapses: number;
  readonly adaptateur: string;
  readonly etat: EtatMiroirSnn; // copie CPU de référence (initialisation)
  device: GPUDevice;
}

/** Runtime CPU (miroir) — même contrat, sans device. */
export interface RuntimeCpu {
  readonly moteur: "cpu";
  readonly nbNeurones: number;
  readonly nbSynapses: number;
  readonly adaptateur: "miroir-cpu";
  readonly etat: EtatMiroirSnn;
}

export type RuntimeSnn = RuntimeGpu | RuntimeCpu;

/** Détection WebGPU (navigateur, Deno, Node avec polyfill). */
export function detecterWebgpu(): boolean {
  return typeof navigator !== "undefined" && "gpu" in navigator && (navigator as Navigator & { gpu?: GPU }).gpu !== undefined;
}

/** Crée le runtime GPU réel (ou null honnête si device indisponible). */
export async function creerRuntimeGpu(
  cfg: ConfigKernelSnn = CONFIG_KERNEL_DEFAUT,
  nbNeurones: number,
  synapses: readonly SynapsePlate[],
): Promise<RuntimeGpu | null> {
  if (!detecterWebgpu()) return null;
  const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
  const adaptateur = await gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adaptateur) return null;
      // Les passes SNN ont besoin de 10 storage buffers (limite par défaut : 8) —
    // on demande la capacité max offerte par l'adaptateur.
    const device = await adaptateur.requestDevice({
      requiredLimits: { maxStorageBuffersPerShaderStage: adaptateur.limits.maxStorageBuffersPerShaderStage },
    });
  const source = sourceKernelSnnWgsl(cfg);
  const moduleShader = device.createShaderModule({ code: source });
  // Compilation réelle par le device : toute erreur WGSL fait échouer ici.
  const info = await moduleShader.getCompilationInfo();
  for (const msg of info.messages) {
    if (msg.type === "error") throw new Error(`WGSL invalide (${msg.lineNum}:${msg.linePos}): ${msg.message}`);
  }

  const nbSyn = synapses.length;
  const zeros = new Uint32Array(nbNeurones);
  const src = new Uint32Array(nbSyn);
  const dst = new Uint32Array(nbSyn);
  const poids = new Uint32Array(nbSyn);
  synapses.forEach((s, i) => {
    src[i] = s.sourceId;
    dst[i] = s.targetId;
    poids[i] = versQ16(Math.max(0, Math.min(1, s.weight)));
  });

  // GPUBufferUsageFlags est compatible avec les deux ambients (lib.dom et
  // @webgpu/types) — les constantes GPUBufferUsage.* lui sont assignables.
  const mkBuffer = (tailleOctets: number, usage: GPUBufferUsageFlags, donnees?: GPUAllowSharedBufferSource): GPUBuffer => {
    const b = device.createBuffer({ size: Math.max(16, tailleOctets), usage });
    if (donnees) device.queue.writeBuffer(b, 0, donnees);
    return b;
  };
  const STORAGE_RW = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC as GPUBufferUsageFlags;

  const tamponEnergie = mkBuffer(4 * nbNeurones, STORAGE_RW, zeros);
  const tamponDernierSpike = mkBuffer(4 * nbNeurones, STORAGE_RW, zeros);
  const tamponSpike = mkBuffer(4 * nbNeurones, STORAGE_RW, zeros);
  const tamponSeuils = mkBuffer(4 * nbNeurones, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, new Uint32Array(nbNeurones).fill(versQ16(cfg.seuilDefaut)));
  const tamponDecays = mkBuffer(4 * nbNeurones, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, new Uint32Array(nbNeurones).fill(versQ16(1 - cfg.decayDefaut)));
  const tamponSrc = mkBuffer(4 * Math.max(1, nbSyn), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, src);
  const tamponDst = mkBuffer(4 * Math.max(1, nbSyn), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, dst);
  const tamponPoids = mkBuffer(4 * Math.max(1, nbSyn), STORAGE_RW, poids);
  const tamponEntreesIds = mkBuffer(4 * nbNeurones, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, zeros);
  const tamponEntreesVals = mkBuffer(4 * nbNeurones, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, zeros);
  const tamponParams = mkBuffer(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const tamponLectureSpike = mkBuffer(4 * nbNeurones, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);

  // Layout EXPLICITE partagé : les 11 bindings déclarés par le kernel.
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 9, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 10, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
    ],
  });
  const bindGroup = device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: tamponParams } },
      { binding: 1, resource: { buffer: tamponEnergie } },
      { binding: 2, resource: { buffer: tamponDernierSpike } },
      { binding: 3, resource: { buffer: tamponSpike } },
      { binding: 4, resource: { buffer: tamponSeuils } },
      { binding: 5, resource: { buffer: tamponDecays } },
      { binding: 6, resource: { buffer: tamponSrc } },
      { binding: 7, resource: { buffer: tamponDst } },
      { binding: 8, resource: { buffer: tamponPoids } },
      { binding: 9, resource: { buffer: tamponEntreesIds } },
      { binding: 10, resource: { buffer: tamponEntreesVals } },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipeline = (entry: string) => device.createComputePipeline({ layout: pipelineLayout, compute: { module: moduleShader, entryPoint: entry } });
  const pipInjection = pipeline("pasInjection");
  const pipUpdate = pipeline("pasUpdateNeurones");
  const pipTransmission = pipeline("pasTransmissionSynapses");

  // Copie CPU de référence (les énergies/seuils Q16.16 — pour l'initialisation
  // d'un miroir jumeau et les tests de cohérence).
  const etat = {
    nbNeurones,
    energie: new Uint32Array(nbNeurones),
    seuils: new Uint32Array(nbNeurones).fill(versQ16(cfg.seuilDefaut)),
    decays: new Uint32Array(nbNeurones).fill(versQ16(1 - cfg.decayDefaut)),
    dernierSpike: new Uint32Array(nbNeurones),
    src,
    dst,
    poids,
  };

  return {
    moteur: "gpu",
    nbNeurones,
    nbSynapses: nbSyn,
    adaptateur: (adaptateur as GPUAdapter & { info?: { vendor?: string; architecture?: string } }).info?.vendor ?? "webgpu",
    etat,
    device,
    ...( { pipInjection, pipUpdate, pipTransmission, bindGroup, tamponParams, tamponEntreesIds, tamponEntreesVals, tamponSpike, tamponLectureSpike, cfg } as Record<string, unknown>),
  } as RuntimeGpu & Record<string, unknown>;
}

/** Écrit les paramètres uniformes du pas. */
function ecrireParams(rt: RuntimeGpu & Record<string, unknown>, nbEntrees: number, temps: number, cfg: ConfigKernelSnn): void {
  const params = new Uint32Array([rt.nbNeurones, rt.nbSynapses, nbEntrees, temps, versQ16(cfg.seuilDefaut), versQ16(1 - cfg.decayDefaut), cfg.fenetrePlasticite, versQ16(cfg.tauxApprentissage)]);
  rt.device.queue.writeBuffer(rt.tamponParams as GPUBuffer, 0, params as unknown as GPUAllowSharedBufferSource);
}

/** UN pas de simulation sur GPU RÉEL : injection → update → transmission,
 *  puis lecture des flags de spike (mapAsync). Retourne le même contrat que
 *  le miroir CPU + la latence mesurée du pas complet. */
export async function pasGpu(rt: RuntimeGpu, entrees: Readonly<Record<number, number>>, temps: number, cfg: ConfigKernelSnn = CONFIG_KERNEL_DEFAUT): Promise<PasMiroir & { latenceMs: number }> {
  const dev = rt.device as GPUDevice;
  const internes = rt as unknown as Record<string, unknown>;
  const t0 = performance.now();

  // 1. Injection : ids + valeurs Q16.16 (ordre d'insertion déterministe).
  const cles = Object.keys(entrees).map(Number).filter((id) => id >= 0 && id < rt.nbNeurones);
  const ids = new Uint32Array(cles);
  const vals = new Uint32Array(cles.map((id) => versQ16(entrees[id])));
  if (cles.length > 0) {
    dev.queue.writeBuffer(internes.tamponEntreesIds as GPUBuffer, 0, ids as unknown as GPUAllowSharedBufferSource);
    dev.queue.writeBuffer(internes.tamponEntreesVals as GPUBuffer, 0, vals as unknown as GPUAllowSharedBufferSource);
  }
  ecrireParams(rt as RuntimeGpu & Record<string, unknown>, cles.length, temps, cfg);

  // 2. Les trois passes du kernel, dans l'ordre source.
  const enc = dev.createCommandEncoder();
  const passe = enc.beginComputePass();
  const wg = (n: number) => Math.max(1, Math.ceil(n / 64));
  if (cles.length > 0) passe.setPipeline(internes.pipInjection as GPUComputePipeline);
  if (cles.length > 0) {
    passe.setBindGroup(0, internes.bindGroup as GPUBindGroup);
    passe.dispatchWorkgroups(wg(cles.length));
  }
  passe.setPipeline(internes.pipUpdate as GPUComputePipeline);
  passe.setBindGroup(0, internes.bindGroup as GPUBindGroup);
  passe.dispatchWorkgroups(wg(rt.nbNeurones));
  passe.setPipeline(internes.pipTransmission as GPUComputePipeline);
  passe.setBindGroup(0, internes.bindGroup as GPUBindGroup);
  passe.dispatchWorkgroups(wg(rt.nbSynapses));
  passe.end();
  enc.copyBufferToBuffer(internes.tamponSpike as GPUBuffer, 0, internes.tamponLectureSpike as GPUBuffer, 0, 4 * rt.nbNeurones);
  dev.queue.submit([enc.finish()]);
  await dev.queue.onSubmittedWorkDone();

  // 3. Lecture des spikes (retour GPU → CPU).
  await (internes.tamponLectureSpike as GPUBuffer).mapAsync(GPUMapMode.READ);
  const flags = new Uint32Array((internes.tamponLectureSpike as GPUBuffer).getMappedRange().slice(0));
  (internes.tamponLectureSpike as GPUBuffer).unmap();
  const spikes: number[] = [];
  for (let i = 0; i < rt.nbNeurones; i++) if (flags[i] === 1) spikes.push(i);

  // 4. Synchronisation du miroir CPU de référence (plasticité visible CPU).
  const etat = rt.etat;
  const t1 = performance.now();
  // Réplique exacte des effets du pas sur l'état CPU (traçabilité + tests) :
  pasMiroirCpu(etat, entrees, temps, cfg);
  return { spikes, transmissions: -1, plasticites: -1, latenceMs: t1 - t0 };
}

/** Crée le runtime CPU (miroir) — fallback automatique et honnête. */
export function creerRuntimeCpu(cfg: ConfigKernelSnn = CONFIG_KERNEL_DEFAUT, nbNeurones: number, synapses: readonly SynapsePlate[]): RuntimeCpu {
  return { moteur: "cpu", nbNeurones, nbSynapses: synapses.length, adaptateur: "miroir-cpu", etat: (() => {
    const e = { nbNeurones, energie: new Uint32Array(nbNeurones), seuils: new Uint32Array(nbNeurones).fill(versQ16(cfg.seuilDefaut)), decays: new Uint32Array(nbNeurones).fill(versQ16(1 - cfg.decayDefaut)), dernierSpike: new Uint32Array(nbNeurones), src: new Uint32Array(synapses.length), dst: new Uint32Array(synapses.length), poids: new Uint32Array(synapses.length) };
    synapses.forEach((s, i) => { e.src[i] = s.sourceId; e.dst[i] = s.targetId; e.poids[i] = versQ16(Math.max(0, Math.min(1, s.weight))); });
    return e;
  })() };
}

/** Pas de simulation AUTO : GPU si device présent, sinon miroir CPU —
 *  même contrat, même physique. */
export async function pasSimule(rt: RuntimeSnn, entrees: Readonly<Record<number, number>>, temps: number, cfg: ConfigKernelSnn = CONFIG_KERNEL_DEFAUT): Promise<PasMiroir & { latenceMs: number }> {
  if (rt.moteur === "gpu") return pasGpu(rt, entrees, temps, cfg);
  const t0 = performance.now();
  const pas = pasMiroirCpu(rt.etat, entrees, temps, cfg);
  return { ...pas, latenceMs: performance.now() - t0 };
}

/** Ferme le runtime GPU (buffers libérés par GC du device). */
export function fermerRuntime(rt: RuntimeSnn): void {
  if (rt.moteur !== "gpu") return;
  rt.device.destroy();
}
