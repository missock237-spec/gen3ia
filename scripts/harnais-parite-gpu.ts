// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- artefact d'exécution Deno (WebGPU réel, extensions .ts natives) :
// @ts-nocheck
// le typecheck du dépôt reste tsc sur lib/ et tests/ ; ce harnais est exécuté
// par deno run (validé à l'exécution par le compilateur WGSL réel).
/**
 * HARNAIS DE PARITÉ GPU RÉEL — exécute le kernel SNN WGSL sur un device
 * WebGPU VRAI (Deno + Dawn + Vulkan SwiftShader) et le miroir CPU sur le
 * MÊME réseau (10 000 neurones, ~50 000 synapses, graine 42), 100 pas,
 * puis compare les spikes pas par pas. Écrit le bilan JSON.
 *
 * Lancement :
 *   VK_ICD_FILENAMES=<bundle chromium>/vk_swiftshader_icd.json \
 *   deno run --allow-all --unstable-webgpu scripts/harnais-parite-gpu.deno.mjs
 *
 * Sortie : var/distribue/parite-gpu.json
 */
import { CONFIG_KERNEL_DEFAUT, creerEtatMiroir, pasMiroirCpu, sourceKernelSnnWgsl, versQ16 } from "../lib/neural/distribue/kernel-snn-wgsl.ts";

const NB_NEURONES = 10_000;
const NB_PAS = 100;
const GRAINE = 42;
const SORTIE = new URL("../var/distribue/parite-gpu.json", import.meta.url).pathname;

// PRNG mulberry32 — synapses déterministes (~5 sorties par neurone).
function mulberry32(a: number): () => number {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(GRAINE);
const synapses: Array<{ sourceId: number; targetId: number; weight: number }> = [];
for (let n = 0; n < NB_NEURONES; n++) {
  for (let j = 0; j < 5; j++) {
    const cible = Math.floor(rnd() * NB_NEURONES);
    if (cible !== n) synapses.push({ sourceId: n, targetId: cible, weight: rnd() });
  }
}
// Entrées déterministes par pas (hash FNV du numéro de pas).
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
const entreesDuPas = (t: number): Record<number, number> => {
  const e: Record<number, number> = {};
  for (let j = 0; j < 8; j++) e[fnv(`${t}:${j}`) % NB_NEURONES] = 1.4; // > seuil
  return e;
};

// ---------- GPU RÉEL (Dawn) ----------
let gpuExecute = false;
let raisonGpu = "adaptateur-null";
let infoAdaptateur = "";
const spikesGpu: number[][] = [];
const latencesGpu: number[] = [];

const gpu = navigator.gpu;
const adaptateur = await gpu.requestAdapter();
if (adaptateur) {
  try {
        // Les passes SNN ont besoin de 10 storage buffers (limite par défaut : 8) —
    // on demande la capacité max offerte par l'adaptateur.
    const device = await adaptateur.requestDevice({
      requiredLimits: { maxStorageBuffersPerShaderStage: adaptateur.limits.maxStorageBuffersPerShaderStage },
    });
    const cfg = CONFIG_KERNEL_DEFAUT;
    const moduleShader = device.createShaderModule({ code: sourceKernelSnnWgsl(cfg) });
    const info = await moduleShader.getCompilationInfo();
    const erreurs = info.messages.filter((m) => m.type === "error");
    if (erreurs.length > 0) throw new Error(`WGSL invalide: ${erreurs[0].message}`);

    const nbSyn = synapses.length;
    const src = new Uint32Array(synapses.map((s) => s.sourceId));
    const dst = new Uint32Array(synapses.map((s) => s.targetId));
    const poids = new Uint32Array(synapses.map((s) => versQ16(s.weight)));
    const zeros = new Uint32Array(NB_NEURONES);
    const seuils = new Uint32Array(NB_NEURONES).fill(versQ16(cfg.seuilDefaut));
    const decays = new Uint32Array(NB_NEURONES).fill(versQ16(1 - cfg.decayDefaut));
    const mk = (taille: number, usage: GPUBufferUsage, d?: ArrayBufferView) => {
      const b = device.createBuffer({ size: Math.max(16, taille), usage });
      if (d) device.queue.writeBuffer(b, 0, d);
      return b;
    };
    const RW = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const bEnergie = mk(4 * NB_NEURONES, RW, zeros);
    const bDernierSpike = mk(4 * NB_NEURONES, RW, zeros);
    const bSpike = mk(4 * NB_NEURONES, RW, zeros);
    const bSeuils = mk(4 * NB_NEURONES, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, seuils);
    const bDecays = mk(4 * NB_NEURONES, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, decays);
    const bSrc = mk(4 * nbSyn, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, src);
    const bDst = mk(4 * nbSyn, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, dst);
    const bPoids = mk(4 * nbSyn, RW, poids);
    const bEntIds = mk(4 * NB_NEURONES, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, zeros);
    const bEntVals = mk(4 * NB_NEURONES, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, zeros);
    const bParams = mk(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const bLecture = mk(4 * NB_NEURONES, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);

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
    const bind = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: bParams } },
        { binding: 1, resource: { buffer: bEnergie } },
        { binding: 2, resource: { buffer: bDernierSpike } },
        { binding: 3, resource: { buffer: bSpike } },
        { binding: 4, resource: { buffer: bSeuils } },
        { binding: 5, resource: { buffer: bDecays } },
        { binding: 6, resource: { buffer: bSrc } },
        { binding: 7, resource: { buffer: bDst } },
        { binding: 8, resource: { buffer: bPoids } },
        { binding: 9, resource: { buffer: bEntIds } },
        { binding: 10, resource: { buffer: bEntVals } },
      ],
    });
    const pl = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const erreursDevice: string[] = [];
    device.addEventListener?.("uncapturederror", (ev: Event) => { erreursDevice.push((ev as GPUUncapturedErrorEvent).error.message ?? String(ev)); });
    const pip = (entry: string) => device.createComputePipeline({ layout: pl, compute: { module, entryPoint: entry } });
    const pInj = pip("pasInjection");
    const pUpd = pip("pasUpdateNeurones");
    const pTr = pip("pasTransmissionSynapses");
    const wg = (n: number) => Math.max(1, Math.ceil(n / 64));

    gpuExecute = true;
    infoAdaptateur = JSON.stringify((adaptateur as GPUAdapter & { info?: unknown }).info ?? {});
    for (let t = 1; t <= NB_PAS; t++) {
      if (t === 1) device.pushErrorScope("validation");
      const entrees = entreesDuPas(t);
      const cles = Object.keys(entrees).map(Number);
      const ids = new Uint32Array(cles);
      const vals = new Uint32Array(cles.map((id) => versQ16(entrees[id])));
      device.queue.writeBuffer(bEntIds, 0, ids);
      device.queue.writeBuffer(bEntVals, 0, vals);
      device.queue.writeBuffer(bParams, 0, new Uint32Array([NB_NEURONES, nbSyn, cles.length, t, versQ16(cfg.seuilDefaut), versQ16(1 - cfg.decayDefaut), cfg.fenetrePlasticite, versQ16(cfg.tauxApprentissage)]));
      const t0 = performance.now();
      const enc = device.createCommandEncoder();
      const passe = enc.beginComputePass();
      passe.setPipeline(pInj); passe.setBindGroup(0, bind); passe.dispatchWorkgroups(wg(cles.length));
      passe.setPipeline(pUpd); passe.setBindGroup(0, bind); passe.dispatchWorkgroups(wg(NB_NEURONES));
      passe.setPipeline(pTr); passe.setBindGroup(0, bind); passe.dispatchWorkgroups(wg(nbSyn));
      passe.end();
      enc.copyBufferToBuffer(bSpike, 0, bLecture, 0, 4 * NB_NEURONES);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      await bLecture.mapAsync(GPUMapMode.READ);
      const flags = new Uint32Array(bLecture.getMappedRange().slice(0));
      bLecture.unmap();
      const spikes: number[] = [];
      for (let i = 0; i < NB_NEURONES; i++) if (flags[i] === 1) spikes.push(i);
      latencesGpu.push(performance.now() - t0);
      spikesGpu.push(spikes);
      if (t === 1) {
        const err = await device.popErrorScope();
        if (err) (globalThis as Record<string, unknown>).erreurDevice = `validation: ${err.message}`;
        await new Promise((r) => setTimeout(r, 20)); // laisser livrer les uncaptured
        (globalThis as Record<string, unknown>).erreursCreation = erreursDevice.slice(0, 3);
        // Diagnostic : énergie des 8 neurones d'entrée après le pas 1.
        const encE = device.createCommandEncoder();
        encE.copyBufferToBuffer(bEnergie, 0, bLecture, 0, 4 * NB_NEURONES);
        device.queue.submit([encE.finish()]);
        await device.queue.onSubmittedWorkDone();
        await bLecture.mapAsync(GPUMapMode.READ);
        const energies = new Uint32Array(bLecture.getMappedRange().slice(0));
        bLecture.unmap();
        (globalThis as Record<string, unknown>).energiePas1 = cles.map((id) => ({ id, q16: energies[id], f32: energies[id] / 65536 }));
      }
    }
  } catch (e) {
    gpuExecute = false;
    raisonGpu = `erreur: ${(e as Error).message.slice(0, 900)}`;
  }
}

// ---------- MIROIR CPU (même réseau, même arithmétique Q16.16) ----------
const etat = creerEtatMiroir(NB_NEURONES, synapses, CONFIG_KERNEL_DEFAUT);
const spikesCpu: number[][] = [];
const latencesCpu: number[] = [];
for (let t = 1; t <= NB_PAS; t++) {
  const t0 = performance.now();
  const pas = pasMiroirCpu(etat, entreesDuPas(t), t, CONFIG_KERNEL_DEFAUT);
  latencesCpu.push(performance.now() - t0);
  spikesCpu.push([...pas.spikes].sort((a, b) => a - b));
}

// ---------- COMPARAISON ----------
let pasIdentiques = 0;
let divergences = 0;
if (gpuExecute) {
  for (let t = 0; t < NB_PAS; t++) {
    const g = [...spikesGpu[t]].sort((a, b) => a - b);
    const c = spikesCpu[t];
    if (g.length === c.length && g.every((v, i) => v === c[i])) pasIdentiques++;
    else divergences++;
  }
}
const pct = (arr: number[], p: number) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0; };

const echantillon = gpuExecute ? [0, 1, 2].map((t) => ({ pas: t + 1, gpu: spikesGpu[t].sort((a, b) => a - b), cpu: spikesCpu[t] })) : [];
const energiePas1 = (globalThis as Record<string, unknown>).energiePas1 ?? null;
const bilan = {
  echantillon,
  energiePas1,
  erreurDevice: (globalThis as Record<string, unknown>).erreurDevice ?? null,
  erreursCreation: (globalThis as Record<string, unknown>).erreursCreation ?? null,
  graine: GRAINE,
  nbNeurones: NB_NEURONES,
  nbSynapses: synapses.length,
  nbPas: NB_PAS,
  gpu: { execute: gpuExecute, raison: gpuExecute ? "device-ok" : raisonGpu, adaptateur: infoAdaptateur, pasIdentiques, divergences, latenceP50ms: +pct(latencesGpu, 0.5).toFixed(3), latenceP99ms: +pct(latencesGpu, 0.99).toFixed(3), latenceMoyenneMs: +(latencesGpu.reduce((a, b) => a + b, 0) / Math.max(1, latencesGpu.length)).toFixed(3) },
  cpu: { latenceP50ms: +pct(latencesCpu, 0.5).toFixed(3), latenceP99ms: +pct(latencesCpu, 0.99).toFixed(3), latenceMoyenneMs: +(latencesCpu.reduce((a, b) => a + b, 0) / Math.max(1, latencesCpu.length)).toFixed(3), spikesTotaux: spikesCpu.reduce((a, s) => a + s.length, 0) },
  parite: gpuExecute ? { pasIdentiques, divergences, taux: `${pasIdentiques}/${NB_PAS}` } : null,
};
await Deno.mkdir(new URL("../var/distribue/", import.meta.url).pathname, { recursive: true });
await Deno.writeTextFile(SORTIE, JSON.stringify(bilan, null, 2));
console.log("BILAN:", JSON.stringify(bilan));
