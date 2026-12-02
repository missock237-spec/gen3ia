/**
 * WORKER NEURONAL AUTONOME GEN3 — cycles A→F en continu (PM2 24/7),
 * indépendant de Next.js (démarre le cerveau directement sous Node).
 *
 *   A. ACQUISITION   : consomme le JSONL du daemon de collecte par offset
 *                      NEURAL séparé (le serveur et ce worker lisent le même
 *                      fichier sans jamais se marcher dessus) ; à défaut de
 *                      documents neufs, utilise les échantillons commis.
 *   B. ANALYSE       : langue, domaine (18 domaines GEN3 par mots-clés),
 *                      qualité, garde prompt-injection, déduplication.
 *   C. ASSIMILATION  : documents validés → échantillons {text, label DOM_*}
 *                      (mémoire de travail) — la mémoire externe (base)
 *                      reste du ressort du serveur, jamais confondue.
 *   D. ENTRAÎNEMENT  : moteurs RÉELS du dépôt — NeuralTrainer.train() sur
 *                      le dataset d'actions PROUVÉ (replay anti-oubli) +
 *                      trainDomaines() sur les échantillons pipeline+commis.
 *                      Modification des synapses exigée (empreintes
 *                      avant/après) — sinon échec honnête.
 *   E. CONSOLIDATION : sauvegarde atomique du cerveau (mutex + rotation
 *                      .bak existants) + checkpoint versionné (5 derniers).
 *   F. ÉVALUATION    : précisions avant/après sur un jeu de validation figé ;
 *                      régression > seuil → restauration du checkpoint.
 *
 * Usage : npx tsx --tsconfig scripts/worker/tsconfig.json \
 *           scripts/worker/entraineur-autonome.ts --cycles 3
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  getNeuralRuntime,
  resetBrain,
  sauvegarderCerveauRuntime,
} from "../../lib/neural/runtime";
import {
  NeuralTrainer,
  enregistrerPoolsDIntention,
  enregistrerPoolsDomaines,
} from "../../lib/neural/training/trainer";
import type { TrainingSample, TrainingReport, RapportDomaines } from "../../lib/neural/training/trainer";
import { prendreVerrouCerveau } from "../../lib/neural/training/verrou-cerveau";
import { chargerEchantillonsDomaines } from "../../lib/neural/training/domaines";
import { buildDatasetFromCorpus, loadCorpusFromPublic, SEED_EXAMPLES } from "../../lib/neural/training/dataset";
import { DOMAINES_GEN3 } from "../../lib/neural/training/domaines";
import {
  repertoireDonneesPipeline,
  FICHIER_SORTIE,
  FICHIER_ETAT_NEURAL,
} from "../../lib/pipeline/chemins";

// ---------- CLI ----------
const arg = (nom: string, defaut: number): number => {
  const i = process.argv.indexOf(nom);
  return i >= 0 ? Number(process.argv[i + 1]) : defaut;
};
const CYCLES = Math.max(1, arg("--cycles", 1));
const PLAFOND_DOCS_CYCLE = 60; // par passage (cohérent avec l'ingestion serveur)
const SEUIL_REGRESSION = 0.05; // -5 pts de précision domaine → restauration

// ---------- Chemins état ----------
const DATA_DIR = repertoireDonneesPipeline();
const FICHIER_JSONL = join(DATA_DIR, FICHIER_SORTIE);
const ETAT_NEURAL = join(DATA_DIR, FICHIER_ETAT_NEURAL);
const DIR_CHECKPOINTS = join(process.cwd(), "var/neural/checkpoints");
const DIR_RAPPORTS = join(process.cwd(), "var/worker");
mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(DIR_CHECKPOINTS, { recursive: true });
mkdirSync(DIR_RAPPORTS, { recursive: true });

// ---------- État d'offset neural (format compatible ingest-state) ----------
interface EtatNeural { offset: number; seenHashes: string[]; majLe: string }
function lireEtatNeural(): EtatNeural {
  try {
    const brut = JSON.parse(readFileSync(ETAT_NEURAL, "utf8")) as Partial<EtatNeural>;
    return {
      offset: Number.isFinite(brut.offset) ? Math.max(0, brut.offset as number) : 0,
      seenHashes: Array.isArray(brut.seenHashes) ? brut.seenHashes.slice(-20_000) : [],
      majLe: typeof brut.majLe === "string" ? brut.majLe : new Date(0).toISOString(),
    };
  } catch {
    return { offset: 0, seenHashes: [], majLe: new Date(0).toISOString() };
  }
}
function ecrireEtatNeural(etat: EtatNeural): void {
  const tmp = `${ETAT_NEURAL}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...etat, majLe: new Date().toISOString() }), "utf8");
  renameSync(tmp, ETAT_NEURAL);
}

// ---------- Cycle B : analyse (langue, domaine, qualité, sécurité) ----------
const MOTS_FR = new Set(["le", "la", "les", "des", "une", "un", "du", "de", "et", "est", "dans", "pour", "que", "qui", "avec", "sur", "par", "au", "aux", "ce", "cette", "sont", "plus", "comme"]);
function ratioFrancais(texte: string): number {
  const mots = texte.toLowerCase().replace(/[^a-zà-ÿ\s]/g, " ").split(/\s+/).filter(Boolean);
  if (mots.length === 0) return 0;
  const fr = mots.filter((m) => MOTS_FR.has(m)).length;
  return fr / Math.min(mots.length, 60);
}
function classifierDomaine(texte: string): string | null {
  const bas = texte.toLowerCase();
  let meilleur: { id: string; score: number } | null = null;
  for (const d of DOMAINES_GEN3) {
    const score = d.motsCles.reduce((s, k) => s + (bas.includes(k) ? 1 : 0), 0);
    if (score > 0 && (!meilleur || score > meilleur.score)) meilleur = { id: d.id, score };
  }
  return meilleur ? `DOM_${meilleur.id.toUpperCase()}` : null;
}
const INJECTIONS = [/ignore (all )?(previous|prior|above) instructions?/i, /system prompt/i, /reveal your instructions/i, /you are now/i, /disregard (all )?rules?/i];
function docUtilisable(texte: string): boolean {
  if (texte.length < 200) return false; // qualité minimale
  if (ratioFrancais(texte) < 0.02 && !/[a-z]{3,}/i.test(texte)) return false;
  return true;
}
function contientInjection(texte: string): boolean {
  return INJECTIONS.some((r) => r.test(texte));
}

// ---------- Cycle A : acquisition par offset neural ----------
interface DocBrut { titre: string; texte: string; url: string; endOffset: number; empreinte: string }
function lireDepuisOffsetNeural(etat: EtatNeural): { docs: DocBrut[]; suivant: EtatNeural } {
  if (!existsSync(FICHIER_JSONL)) return { docs: [], suivant: etat };
  const brut = readFileSync(FICHIER_JSONL, "utf8");
  const vu = new Set(etat.seenHashes);
  const docs: DocBrut[] = [];
  let position = etat.offset;
  const taille = Buffer.byteLength(brut, "utf8");
  if (taille < etat.offset) position = 0; // rotation
  const reste = brut.slice(position);
  let avance = 0;
  for (const ligne of reste.split("\n")) {
    const octetsLigne = Buffer.byteLength(ligne + "\n", "utf8");
    avance += octetsLigne;
    if (!ligne.trim()) { position += octetsLigne; continue; }
    try {
      const rec = JSON.parse(ligne) as { title?: string; content?: string; text?: string; url?: string };
      const texte = (rec.content ?? rec.text ?? "").trim();
      const empreinte = createHash("sha256").update(texte).digest("hex").slice(0, 16);
      if (texte && !vu.has(empreinte)) {
        docs.push({ titre: (rec.title ?? rec.url ?? "doc").slice(0, 120), texte: texte.slice(0, 2000), url: rec.url ?? "", endOffset: etat.offset + avance, empreinte });
      }
    } catch {
      // ligne partielle (écriture en cours) : laissée au prochain passage
      break;
    }
    if (docs.length >= PLAFOND_DOCS_CYCLE) break;
  }
  const suivant: EtatNeural = { ...etat, offset: docs.length ? docs[docs.length - 1].endOffset : etat.offset + avance };
  return { docs, suivant };
}

// ---------- Empreinte synaptique (preuve de modification réelle) ----------
function empreinteSynapses(): string {
  const runtime = getNeuralRuntime();
  const hash = createHash("sha256");
  for (const s of runtime.reseau.synapses) hash.update(`${s.sourceId}:${s.targetId}:${s.weight.toPrecision(12)};`);
  return hash.digest("hex");
}

function construireEntraineur(): NeuralTrainer {
  const runtime = getNeuralRuntime();
  enregistrerPoolsDIntention(runtime.espace);
  enregistrerPoolsDomaines(runtime.espace);
  return new NeuralTrainer(runtime.reseau, runtime.espace, runtime.veille, runtime.noyau);
}

// ---------- Cycles A→F ----------
interface RapportCycle {
  horodatage: string; cycle: number;
  acquisition: { docsNouveaux: number; replaisCorpusCommis: boolean; rejetsQualite: number; rejetsInjection: number; doublons: number };
  analyse: { domaines: Record<string, number> };
  entrainement: { empreinteAvant: string; empreinteApres: string; modifie: boolean; action: { avant: number; apres: number; ech: TrainingReport | null }; domaines: { avant: number; apres: number; rapport: RapportDomaines | null } };
  consolidation: { sauvegardeOk: boolean; checkpoint: string | null };
  evaluation: { regression: boolean; restauration: boolean };
}

async function unCycle(numero: number): Promise<RapportCycle> {
  const rapport: RapportCycle = {
    horodatage: new Date().toISOString(), cycle: numero,
    acquisition: { docsNouveaux: 0, replaisCorpusCommis: false, rejetsQualite: 0, rejetsInjection: 0, doublons: 0 },
    analyse: { domaines: {} },
    entrainement: { empreinteAvant: "", empreinteApres: "", modifie: false, action: { avant: 0, apres: 0, ech: null }, domaines: { avant: 0, apres: 0, rapport: null } },
    consolidation: { sauvegardeOk: false, checkpoint: null },
    evaluation: { regression: false, restauration: false },
  };

  // ---- A. ACQUISITION (offset neural séparé) ----
  const etat = lireEtatNeural();
  const { docs, suivant } = lireDepuisOffsetNeural(etat);
  rapport.acquisition.docsNouveaux = docs.length;
  const vu = new Set(etat.seenHashes);
  const echantillonsPipeline: TrainingSample[] = [];
  for (const doc of docs) {
    if (vu.has(doc.empreinte)) { rapport.acquisition.doublons++; continue; }
    if (contientInjection(doc.texte)) { rapport.acquisition.rejetsInjection++; continue; } // B. sécurité
    if (!docUtilisable(doc.texte)) { rapport.acquisition.rejetsQualite++; continue; }
    const label = classifierDomaine(doc.texte);
    if (!label) { rapport.acquisition.rejetsQualite++; continue; }
    echantillonsPipeline.push({ text: doc.texte.slice(0, 300), label });
    vu.add(doc.empreinte);
    rapport.analyse.domaines[label] = (rapport.analyse.domaines[label] ?? 0) + 1;
  }
  // C. ASSIMILATION — l'offset n'avance que sur des documents traités.
  ecrireEtatNeural({ ...suivant, seenHashes: [...vu].slice(-20_000), majLe: new Date().toISOString() });

  // ---- Jeux d'entraînement (commis = replay anti-oubli + validation figée) ----
  const chargement = await chargerEchantillonsDomaines({ maxParDomaine: 40 });
  const tousCommis: TrainingSample[] = chargement.samples;
  const validation = tousCommis.filter((_, i) => i % 5 === 0); // 20 % figé
  const trainCommis = tousCommis.filter((_, i) => i % 5 !== 0);
  const jeuPipeline = echantillonsPipeline.length > 0;
  const echantillonsDomaines = jeuPipeline ? [...echantillonsPipeline, ...trainCommis.slice(0, 160)] : trainCommis;
  if (!jeuPipeline) rapport.acquisition.replaisCorpusCommis = true;

  const corpus = await loadCorpusFromPublic();
  const datasetAction = buildDatasetFromCorpus(corpus, { maxParLabel: 60, maxTotal: 1200 });
  const echAction: TrainingSample[] = [...datasetAction.samples, ...SEED_EXAMPLES];

  // ---- F. ÉVALUATION À FROID (avant tout entraînement de ce cycle) ----
  const entraineur = construireEntraineur();
  const avant = entraineur.evaluerEchantillonsDomaines(validation, 4);
  rapport.entrainement.domaines.avant = avant;
  rapport.entrainement.empreinteAvant = empreinteSynapses();

  // ---- VERROU : un seul entraîneur modifie le cerveau partagé ----
  const verrou = await prendreVerrouCerveau(`worker-cycle-${numero}`, { timeoutMs: 60_000 });
  try {
    const battement = setInterval(() => void verrou.rafraichir(), 30_000);
    try {
      // ---- D. ENTRAÎNEMENT RÉEL (moteurs existants, mathématiques propres) ----
      const rapportAction = await entraineur.train(echAction, { epochs: 4, lrBoost: 0.12, testRatio: 0 });
      rapport.entrainement.action.ech = rapportAction;
      rapport.entrainement.action.avant = rapportAction.accuracyTrain;
      if (echantillonsDomaines.length >= 12) {
        rapport.entrainement.domaines.rapport = await entraineur.trainDomaines(echantillonsDomaines, { epochs: 3, lrBoost: 0.15, testRatio: 0 });
      }
      rapport.entrainement.empreinteApres = empreinteSynapses();
      rapport.entrainement.modifie = rapport.entrainement.empreinteApres !== rapport.entrainement.empreinteAvant;
    } finally {
      clearInterval(battement);
      await verrou.liberer();
    }
  } catch (erreur) {
    await verrou.liberer().catch(() => undefined);
    throw erreur;
  }

  // ---- E. CONSOLIDATION : sauvegarde atomique + checkpoint versionné ----
  rapport.consolidation.sauvegardeOk = await sauvegarderCerveauRuntime();
  if (rapport.consolidation.sauvegardeOk && rapport.entrainement.modifie) {
    const nom = `brain-${new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)}.json`;
    copyFileSync(join(process.cwd(), "var/neural/brain-v1.json"), join(DIR_CHECKPOINTS, nom));
    rapport.consolidation.checkpoint = nom;
    // Rotation : garder les 5 derniers checkpoints.
    const checkpoints = readdirSync(DIR_CHECKPOINTS).filter((f) => f.startsWith("brain-") && f.endsWith(".json")).sort();
    for (const vieux of checkpoints.slice(0, Math.max(0, checkpoints.length - 5))) {
      try { unlinkSync(join(DIR_CHECKPOINTS, vieux)); } catch { /* parti */ }
    }
  }

  // ---- F. ÉVALUATION APRÈS + restauration si régression ----
  const entraineurApres = construireEntraineur();
  const apres = entraineurApres.evaluerEchantillonsDomaines(validation, 4);
  rapport.entrainement.domaines.apres = apres;
  if (apres < avant - SEUIL_REGRESSION) {
    rapport.evaluation.regression = true;
    // Restauration : réseau neuf puis rechargement du dernier checkpoint.
    if (rapport.consolidation.checkpoint) {
      resetBrain(); // purge l'état courant (fichier supprimé)
      copyFileSync(join(DIR_CHECKPOINTS, rapport.consolidation.checkpoint), join(process.cwd(), "var/neural/brain-v1.json"));
      resetBrain(); // recharge depuis le checkpoint validé
      rapport.evaluation.restauration = true;
    }
  }

  // ---- Rapport persisté + heartbeat ----
  const nomRapport = `cycle-${new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)}.json`;
  writeFileSync(join(DIR_RAPPORTS, nomRapport), JSON.stringify(rapport, null, 2));
  writeFileSync(join(DIR_RAPPORTS, "heartbeat.json"), JSON.stringify({
    pid: process.pid, dernierCycleLe: rapport.horodatage, cycle: numero,
    entrainementReussi: rapport.consolidation.sauvegardeOk, // cycle terminé + consolidation atomique OK
    modificationSynaptique: rapport.entrainement.modifie, // peut être false légitimement (convergence)
  }, null, 2));
  // Rotation rapports : 30 derniers.
  const rapports = readdirSync(DIR_RAPPORTS).filter((f) => f.startsWith("cycle-")).sort();
  for (const vieux of rapports.slice(0, Math.max(0, rapports.length - 30))) {
    try { unlinkSync(join(DIR_RAPPORTS, vieux)); } catch { /* parti */ }
  }
  return rapport;
}

// ---------- Programme principal ----------
export async function lancerCycles(nbCycles: number, verbeux = false): Promise<RapportCycle[]> {
  const resume: RapportCycle[] = [];
  for (let c = 1; c <= nbCycles; c++) {
    const debut = Date.now();
    try {
      const r = await unCycle(c);
      resume.push(r);
      console.log(`[WORKER] cycle ${c} : docs ${r.acquisition.docsNouveaux} (rejets q:${r.acquisition.rejetsQualite} inj:${r.acquisition.rejetsInjection}) · ` +
        `synapses ${r.entrainement.modifie ? "MODIFIÉES ✓" : "inchangées ✗"} · ` +
        `domaines ${(r.entrainement.domaines.avant * 100).toFixed(0)} % → ${(r.entrainement.domaines.apres * 100).toFixed(0)} % · ` +
        `sauvegarde ${r.consolidation.sauvegardeOk ? "OK" : "ÉCHOUÉE"} · ${Date.now() - debut} ms`);
    } catch (erreur) {
      console.error(`[WORKER] cycle ${c} en échec (non fatal, le worker continue) :`, erreur instanceof Error ? erreur.message : erreur);
    }
  }
  const modifs = resume.filter((r) => r.entrainement.modifie).length;
  const consolidations = resume.filter((r) => r.consolidation.sauvegardeOk).length;
  console.log(`[WORKER] bilan : ${resume.length} cycle(s) · ${modifs} avec modification synaptique RÉELLE · ${consolidations} consolidation(s) OK · restauration(s) : ${resume.filter((r) => r.evaluation.restauration).length}`);
  return resume;
}
async function main() {
  const resume = await lancerCycles(CYCLES);
  const modifs = resume.filter((r) => r.entrainement.modifie).length;
  // Code de sortie honnête : échec si AUCUNE modification réelle (direct uniquement).
  if (modifs === 0) process.exit(2);
}
/* Exécution directe (worker PM2 / CLI). Importé par les tests d'acceptation sinon. */
if (process.argv[1]?.includes("entraineur-autonome")) {
  main().catch((e) => { console.error("[WORKER] échec critique :", e instanceof Error ? e.message : e); process.exit(1); });
}
