/**
 * GBMA-X — MOTEUR CENTRAL (Gen3ia Biological Memory Architecture Extended).
 * Assemble les modules A/B/C/D/G/I avec :
 *  E  apprentissage continu (immédiat + adaptatif + file idempotente
 *     rejouable — un échec de persistance n'est JAMAIS marqué appris),
 *  F  consolidation autonomie (replay, cycles léger 5 min / intermédiaire
 *     6 h / profond 24 h, pausable pendant l'activité utilisateur,
 *     persistance atomique + reprise après crash),
 *  H  mémoire multimodale (texte/image/audio/vidéo par RÉFÉRENCES
 *     persistantes + associations inter-modales, jamais de binaire),
 *  et l'INTÉGRATION AU CERVEAU GEN3 : encode → neurones concept du cortex
 *  de motifs ; rappelCognitif(question) combine la récupération hybride
 *  GBMA-X avec la réponse du cortex columnnaire v2 et le comparateur CA1
 *  (contradictions mémoire ↔ cortex). Le moteur s'appelle directement
 *  (sans HTTP) depuis le moteur cognitif.
 */
import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { creerReseau, croitreNeurone, connecter, integrerEntree, reguler, refroidir, elager, statistiques, type ReseauNeural } from "./neurones";
import { creerRegistreOndes, signer, resonances, type RegistreOndes } from "./ondes";
import { encoderDentate, associerCA3, completerCA3, comparerCA1, cosinus, type RepresentationDentate } from "./hippocampe";
import { creerMagasins, regulerMagasins, autoriser, promouvoirVersGlobal, chiffrer, contenuLisible, journaliser, empreinteIntegrite, type Magasins, type SouvenirGBMAX, type Espace, type TypeMemoire, type Modalite, type Provenance } from "./magasin-memoire";
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { CORPUS_GEN3 } from "@/lib/neural/generation/corpus";

export interface ConfigGBMAX {
  readonly capaciteNeurones: number;      // palier
  readonly poidsHybride: { oscillatoire: number; vectoriel: number; contexte: number; fiabilite: number; recence: number };
  readonly seuilFiable: number;           // confiance minimale d'une procédure fiable
}

export const CONFIG_DEFAUT: ConfigGBMAX = {
  capaciteNeurones: 10000,
  poidsHybride: { oscillatoire: 0.3, vectoriel: 0.4, contexte: 0.15, fiabilite: 0.1, recence: 0.05 },
  seuilFiable: 0.75,
};

export interface GBMAX {
  reseau: ReseauNeural;
  ondes: RegistreOndes;
  magasins: Magasins;
  indexConcepts: Map<string, number>;
  lexiqueParNeurone: Map<number, string>;
  config: ConfigGBMAX;
  file: Map<string, { type: string; charge: Record<string, unknown>; horodatage: number; hash: string; statut: "attente" | "traite" | "echec" }>;
  hashesTraites: Set<string>;
  compteurs: { encodages: number; rappels: number; consolidations: number; latenceDerniereMs: number; latencesMs: number[] };
  dernierCycle: { leger: number; intermediaire: number; profond: number };
}

// ─── Création / persistance ────────────────────────────────────────────
export function creerGBMAX(config = CONFIG_DEFAUT): GBMAX {
  return {
    reseau: creerReseau(config.capaciteNeurones),
    ondes: creerRegistreOndes(),
    magasins: creerMagasins(),
    indexConcepts: new Map(),
    lexiqueParNeurone: new Map(),
    config,
    file: new Map(),
    hashesTraites: new Set(),
    compteurs: { encodages: 0, rappels: 0, consolidations: 0, latenceDerniereMs: 0, latencesMs: [] },
    dernierCycle: { leger: 0, intermediaire: 0, profond: 0 },
  };
}

const CHEMIN = (): string => join(process.cwd(), "var", "neural", "gbmax-v1.json");

/** Persistance ATOMIQUE (tmp → rename) ; échec = exception explicite. */
export function persister(g: GBMAX): { octets: number; empreinte: string } {
  const dir = join(process.cwd(), "var", "neural");
  mkdirSync(dir, { recursive: true });
  const tmp = `${CHEMIN()}.tmp`;
  const neurones = [...g.reseau.neurones.values()].map((n) => [n.id, n.domaine, n.potentiel, n.activation, n.seuil, n.frequence, n.phase, n.amplitude, n.plasticite, n.stabilite, n.emissions, n.derniereEmission, n.enmemoire]);
  const synapses: number[][] = [];
  for (const [, m] of g.reseau.sortants) for (const [, s] of m) synapses.push([s.source, s.cible, s.poids, s.force, s.consolidation, s.derniereActivation]);
  const souvenirs = [...g.magasins.travail.values(), ...g.magasins.episodique.values(), ...g.magasins.semantique.values(), ...g.magasins.procedurale.values()]
    .map((s) => ({ ...s, vecteur: [...s.vecteur], associations: [...s.associations] }));
  const donnees = {
    version: 1, horodatage: Date.now(),
    reseau: { horloge: g.reseau.horloge, prochainId: g.reseau.prochainId, neurones, synapses },
    ondes: { signatures: [...g.ondes.signatures.values()], collisionsCorrigees: g.ondes.collisionsCorrigees },
    souvenirs,
    indexConcepts: [...g.indexConcepts], lexiqueParNeurone: [...g.lexiqueParNeurone],
    compteurs: g.compteurs, dernierCycle: g.dernierCycle,
    empreinte: empreinteIntegrite(g.magasins),
  };
  writeFileSync(tmp, JSON.stringify(donnees)); // écriture transactionnelle
  renameSync(tmp, CHEMIN());
  return { octets: readFileSync(CHEMIN()).length, empreinte: donnees.empreinte };
}

/** Chargement avec REPRISE : si le .tmp existe et le final est absent,
 *  on restaure le tmp (annulation des modifications incomplètes). */
export function chargerGBMAX(config = CONFIG_DEFAUT): GBMAX | null {
  const chemin = CHEMIN();
  const source = existsSync(chemin) ? chemin : existsSync(`${chemin}.tmp`) ? `${chemin}.tmp` : null;
  if (!source) return null;
  try {
    const d = JSON.parse(readFileSync(source, "utf8")) as {
      reseau: { horloge: number; prochainId: number; neurones: unknown[][]; synapses: number[][] };
      ondes: { signatures: (SignatureOndeDTO)[]; collisionsCorrigees: number };
      souvenirs: (SouvenirDTO)[];
      indexConcepts: [string, number][]; lexiqueParNeurone: [number, string][];
      compteurs: GBMAX["compteurs"]; dernierCycle: GBMAX["dernierCycle"];
    };
    const g = creerGBMAX(config);
    g.reseau.horloge = d.reseau.horloge; g.reseau.prochainId = d.reseau.prochainId;
    for (const [id, domaine, potentiel, activation, seuil, frequence, phase, amplitude, plasticite, stabilite, emissions, derniereEmission, enmemoire] of d.reseau.neurones as Array<[number, string, number, number, number, number, number, number, number, number, number, number, boolean]>) {
      g.reseau.neurones.set(id, { id, domaine, potentiel, activation, seuil, frequence, phase, amplitude, plasticite, stabilite, emissions, derniereEmission, enmemoire });
    }
    for (const [s, c, poids, force, consolidation, derniereActivation] of d.reseau.synapses) {
      const syn = { source: s, cible: c, poids, force, plasticite: 1, consolidation: consolidation as 0 | 1 | 2, derniereActivation };
      if (!g.reseau.sortants.has(s)) g.reseau.sortants.set(s, new Map());
      if (!g.reseau.entrants.has(c)) g.reseau.entrants.set(c, new Map());
      g.reseau.sortants.get(s)!.set(c, syn); g.reseau.entrants.get(c)!.set(s, syn);
    }
    for (const sig of d.ondes.signatures) {
      g.ondes.signatures.set(sig.cle, sig as never);
      if (!g.ondes.parBande.has(sig.bande)) g.ondes.parBande.set(sig.bande, new Set());
      g.ondes.parBande.get(sig.bande)!.add(sig.cle);
    }
    g.ondes.collisionsCorrigees = d.ondes.collisionsCorrigees;
    for (const dto of d.souvenirs) {
      const s = { ...dto, vecteur: new Map(dto.vecteur) } as unknown as SouvenirGBMAX;
      const mag = s.type === "travail" ? g.magasins.travail : s.type === "episodique" ? g.magasins.episodique : s.type === "semantique" ? g.magasins.semantique : g.magasins.procedurale;
      mag.set(s.id, s);
    }
    for (const [k, v] of d.indexConcepts) g.indexConcepts.set(k, v);
    for (const [k, v] of d.lexiqueParNeurone) g.lexiqueParNeurone.set(k, v);
    g.compteurs = d.compteurs; g.dernierCycle = d.dernierCycle;
    rmSync(`${chemin}.tmp`, { force: true });
    return g;
  } catch {
    return null; // données corrompues → mémoire neuve (journalisé par l'appelant)
  }
}

type SignatureOndeDTO = { cle: string; souvenirId: string; bande: number; frequence: number; phase: number; amplitude: number; domaine: string; stabilité: number; version: number };
type SouvenirDTO = Omit<SouvenirGBMAX, "vecteur"> & { vecteur: [number, number][] };

// ─── Encodage (E1 : immédiat, avec provenance) ─────────────────────────
export interface DemandeEncodage {
  readonly contenu: string;
  readonly type: TypeMemoire;
  readonly espace: Espace;
  readonly proprietaire: string;
  readonly modalite?: Modalite;
  /** Référence persistante du média (image/audio/vidéo) — pas de binaire. */
  readonly ref?: string;
  readonly transcription?: string;
  readonly sensible?: boolean;
  readonly source?: string;
  readonly agent?: string;
  readonly associationsInitiales?: ReadonlyArray<string>;
}

/** Domaine gen3 réel : meilleur thème du corpus (cortex de motifs). */
function themeGen3(contenu: string): string {
  const mots = contenu.toLowerCase().split(/[^a-zàâäéèêëïîôöùûüç0-9]+/i).filter((w) => w.length > 3);
  let meilleur = "general", score = 0;
  for (const p of CORPUS_GEN3) {
    const bas = `${p.motif} ${p.reponse}`.toLowerCase();
    const s = mots.filter((m) => bas.includes(m)).length;
    if (s > score) { score = s; meilleur = p.theme; }
  }
  return meilleur;
}

let seqId = 0;
export function encoder(g: GBMAX, d: DemandeEncodage): SouvenirGBMAX | null {
  const domaine = themeGen3(d.contenu);
  const rep: RepresentationDentate = encoderDentate(g.reseau, d.contenu, domaine, g.indexConcepts);
  // Lexique inverse (complétion CA3) : neurone → token concept.
  for (const t of d.contenu.toLowerCase().split(/[^a-zàâäéèêëïîôöùûüç0-9]+/i).filter((w) => w.length > 2)) {
    const id = g.indexConcepts.get(t);
    if (id !== undefined && !g.lexiqueParNeurone.has(id)) g.lexiqueParNeurone.set(id, t);
  }
  const provenance: Provenance = { source: d.source ?? "conversation", utilisateur: d.proprietaire, agent: d.agent ?? "gbmax", horodatage: Date.now() };
  const importance = d.type === "semantique" ? 0.6 : d.type === "travail" ? 0.3 : 0.5;
  seqId++;
  const sig = signer(g.ondes, `gbmax-${seqId}-${Date.now()}`, d.contenu, domaine, importance);
  const souvenir: SouvenirGBMAX = {
    id: sig.souvenirId, type: d.type, espace: d.espace, proprietaire: d.proprietaire,
    modalite: d.modalite ?? "texte",
    contenu: d.sensible ? "" : d.contenu,
    ref: d.ref, transcription: d.transcription,
    domaine, empreinte: rep.empreinte, vecteur: rep.vecteur, signature: sig.cle,
    provenance, confiance: 0.6, importance, occurrences: 1,
    dernierAcces: Date.now(), version: 1, consolidation: 0,
    associations: d.associationsInitiales ?? [], sensible: Boolean(d.sensible),
  };
  if (d.sensible) souvenir.chiffre = chiffrer(d.contenu); // AES-256-GCM
  const mag = d.type === "travail" ? g.magasins.travail : d.type === "episodique" ? g.magasins.episodique : d.type === "semantique" ? g.magasins.semantique : g.magasins.procedurale;
  mag.set(souvenir.id, souvenir);
  g.magasins.graphe.set(souvenir.id, new Map());
  // Associations inter-modales : si transcription → concepts croisés.
  if (d.transcription) {
    const repTrans = encoderDentate(g.reseau, d.transcription, domaine, g.indexConcepts);
    associerCA3(g.reseau, rep, repTrans, 0.6);
    journaliser(g.magasins, "association-cross-modal", souvenir.id, d.espace, d.agent ?? "gbmax");
  }
  for (const idInit of d.associationsInitiales ?? []) {
    const autre = g.magasins.semantique.get(idInit);
    if (autre) associerCA3(g.reseau, rep, { ...encoderDentate(g.reseau, contenuLisible(autre), autre.domaine, g.indexConcepts) }, 0.5);
  }
  g.compteurs.encodages++;
  journaliser(g.magasins, "encodage", souvenir.id, d.espace, d.agent ?? "gbmax");
  return souvenir;
}

// ─── File d'apprentissage (E4 : identifiable, rejouable, idempotent) ────
export function mettreEnFile(g: GBMAX, type: string, charge: Record<string, unknown>, idEvenement?: string): string {
  const id = idEvenement ?? `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const hash = JSON.stringify([type, charge]);
  g.file.set(id, { type, charge, horodatage: Date.now(), hash, statut: "attente" });
  return id;
}

/** Traite la file : idempotent (même hash → sauté) ; échec de persistance
 *  → statut "echec" (jamais "traite" sans persistance validée). */
export function traiterFile(g: GBMAX): { traites: number; sautes: number; echecs: number } {
  let traites = 0, sautes = 0, echecs = 0;
  for (const [id, evt] of g.file) {
    if (evt.statut !== "attente") continue;
    if (g.hashesTraites.has(evt.hash)) { evt.statut = "traite"; sautes++; continue; }
    try {
      const c = evt.charge as { contenu?: string };
      if (evt.type === "encode" && typeof c.contenu === "string") {
        encoder(g, { contenu: c.contenu, type: "semantique", espace: "global", proprietaire: "commun", source: "file" });
      }
      const persiste = persister(g); // validation de la persistance
      if (persiste.octets <= 0) throw new Error("persistance vide");
      g.hashesTraites.add(evt.hash);
      evt.statut = "traite";
      traites++;
    } catch {
      evt.statut = "echec"; // rejouable : restera dans la file
      echecs++;
    }
  }
  return { traites, sautes, echecs };
}

// ─── Récupération (D3 : classement hybride, réactivation réelle) ───────
export interface ResultatRappel {
  readonly souvenir: SouvenirGBMAX;
  readonly score: number;
  readonly composantes: { osc: number; vec: number; ctx: number; conf: number; recence: number };
}

export function rappeler(g: GBMAX, question: string, espace: Espace, proprietaire: string, k = 5): { resultats: ResultatRappel[]; complets: string[]; latenceMs: number } {
  const t0 = performance.now();
  const p = g.config.poidsHybride;
  const domaineQ = themeGen3(question);
  const vecQ = encoderDentate(g.reseau, question, domaineQ, g.indexConcepts).vecteur;
  const reponses = resonances(g.ondes, question, domaineQ, 40);
  const scoreOsc = new Map(reponses.map((r) => [r.souvenirId, r.score]));
  const maintenant = Date.now();
  const candidats: ResultatRappel[] = [];
  const tous: SouvenirGBMAX[] = [];
  for (const mag of [g.magasins.semantique, g.magasins.episodique, g.magasins.travail, g.magasins.procedurale]) {
    for (const [, s] of mag) if (autoriser(s, espace, proprietaire)) tous.push(s);
  }
  for (const s of tous) {
    const vec = cosinus(vecQ, s.vecteur);
    const oscS = scoreOsc.get(s.id) ?? 0;
    const ctx = s.domaine === domaineQ ? 1 : 0;
    const conf = s.confiance;
    const recence = Math.exp(-(maintenant - s.dernierAcces) / (7 * 24 * 3600e3));
    const score = p.oscillatoire * oscS + p.vectoriel * Math.max(0, vec) + p.contexte * ctx + p.fiabilite * conf + p.recence * recence;
    if (score > 0.12) candidats.push({ souvenir: s, score, composantes: { osc: oscS, vec, ctx, conf, recence } });
  }
  candidats.sort((a, b) => b.score - a.score);
  const top = candidats.slice(0, k);
  // Réactivation neuronale réelle (rappel = réactivation) + comptage d'usage.
  for (const r of top) {
    r.souvenir.occurrences++;
    r.souvenir.dernierAcces = maintenant;
    const rep = encoderDentate(g.reseau, contenuLisible(r.souvenir).slice(0, 80), r.souvenir.domaine, g.indexConcepts);
    for (const id of rep.neurones) integrerEntree(g.reseau, id, 0.7);
  }
  // D4 : complétion associative pour requêtes partielles (≤3 tokens).
  const partiels = question.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const complets = partiels.length <= 3 ? completerCA3(g.reseau, partiels, g.indexConcepts, g.lexiqueParNeurone) : [];
  const latenceMs = performance.now() - t0;
  g.compteurs.rappels++;
  g.compteurs.latenceDerniereMs = latenceMs;
  g.compteurs.latencesMs.push(latenceMs);
  if (g.compteurs.latencesMs.length > 200) g.compteurs.latencesMs.shift();
  return { resultats: top, complets, latenceMs };
}

// ─── Consolidation (F1/F2/F3 : replay, cycles, reprise) ────────────────
export type CycleConsolidation = "leger" | "intermediaire" | "profond";

export interface RapportConsolidation {
  readonly cycle: CycleConsolidation;
  readonly replayes: number;
  readonly stabilises: number;
  readonly dedupliquees: number;
  readonly contradictions: number;
  readonly elagues: number;
  readonly corrigees: number;
  readonly integriteAvant: string;
  readonly integriteApres: string;
  readonly persisteOctets: number;
  readonly ms: number;
}

export function consolider(g: GBMAX, cycle: CycleConsolidation, persisterDonnees = true): RapportConsolidation {
  const t0 = performance.now();
  const avant = empreinteIntegrite(g.magasins);
  let replayes = 0, stabilises = 0;
  // F1 — Replay : importance, utilité, diversité par domaine, nouveaux/anciens entrelacés.
  const tous: SouvenirGBMAX[] = [
    ...g.magasins.semantique.values(), ...g.magasins.episodique.values(), ...g.magasins.procedurale.values(),
  ];
  const quota = cycle === "leger" ? 20 : cycle === "intermediaire" ? 100 : Math.min(400, tous.length);
  const selection = [...tous]
    .sort((a, b) => (b.importance * 0.5 + Math.min(1, b.occurrences * 0.1) * 0.3 + b.confiance * 0.2) - (a.importance * 0.5 + Math.min(1, a.occurrences * 0.1) * 0.3 + a.confiance * 0.2))
    .filter((s, i, arr) => arr.findIndex((x) => x.domaine === s.domaine) === i || i < quota) // diversité
    .slice(0, quota);
  for (const s of selection) {
    // F2 — Réactivation + renforcement + stabilisation.
    const rep = encoderDentate(g.reseau, contenuLisible(s).slice(0, 120), s.domaine, g.indexConcepts);
    for (const id of rep.neurones) integrerEntree(g.reseau, id, 0.8);
    const proche = tous.find((x) => x.id !== s.id && x.domaine === s.domaine && cosinus(x.vecteur, s.vecteur) > 0.3);
    if (proche) associerCA3(g.reseau, rep, encoderDentate(g.reseau, contenuLisible(proche).slice(0, 120), proche.domaine, g.indexConcepts), 0.3);
    if (s.consolidation < 2) { s.consolidation = (s.consolidation + 1) as 0 | 1 | 2; stabilises++; }
    s.importance = Math.min(1, s.importance + 0.03);
    replayes++;
  }
  // Contradictions (profond seulement) : paires proches → comparateur CA1.
  let contradictions = 0;
  if (cycle === "profond") {
    const sem = [...g.magasins.semantique.values()];
    for (let i = 0; i < sem.length; i++) {
      for (let j = i + 1; j < Math.min(sem.length, i + 30); j++) {
        if (sem[i].domaine !== sem[j].domaine) continue;
        const verdict = comparerCA1(contenuLisible(sem[i]), contenuLisible(sem[j]), sem[i].vecteur, sem[j].vecteur);
        if (!verdict.coherent) {
          contradictions++;
          (sem[i] as unknown as { conflits: { avec: string; sujet: string }[] }).conflits = [
            ...(sem[i].conflits ?? []), ...verdict.contradictions.map((c) => ({ avec: sem[j].id, sujet: c.sujet })),
          ];
          journaliser(g.magasins, "contradiction", `${sem[i].id}↔${sem[j].id}`, sem[i].espace, "ca1");
        }
      }
    }
  }
  const reg = regulerMagasins(g.magasins);
  const corrigees = reguler(g.reseau);
  refroidir(g.reseau);
  const elagues = cycle === "profond" ? elager(g.reseau) : 0;
  g.compteurs.consolidations++;
  g.dernierCycle[cycle] = Date.now();
  let persisteOctets = 0;
  if (persisterDonnees) persisteOctets = persister(g).octets; // échec → exception (l'appelant garde l'état)
  const apres = empreinteIntegrite(g.magasins);
  return { cycle, replayes, stabilises, dedupliquees: reg.dedupliquees, contradictions, elagues, corrigees, integriteAvant: avant, integriteApres: apres, persisteOctets, ms: performance.now() - t0 };
}

// ─── Intégration au cerveau gen3 : rappel cognitif ──────────────────────
export interface VerdictCognitif {
  readonly question: string;
  readonly reponseCortex: string;
  readonly scoreCortex: number;
  readonly souvenirs: ResultatRappel[];
  readonly complets: string[];
  readonly contradictionsAvecCortex: number;
  readonly latenceMs: number;
}

/** Le moteur cognitif consulte GBMA-X ET le cortex v2 ; CA1 compare. */
export function rappelCognitif(g: GBMAX, question: string, espace: Espace = "global", proprietaire = "commun"): VerdictCognitif {
  const { resultats, complets, latenceMs } = rappeler(g, question, espace, proprietaire);
  let reponseCortex = "", scoreCortex = 0;
  try {
    const cortex = getNeuralRuntime().cortex;
    const rep = cortex.repondre(question);
    reponseCortex = rep?.texte ?? "";
    scoreCortex = rep?.score ?? 0;
  } catch { /* cortex absent au runtime : GBMA-X reste opérationnel */ }
  let contradictions = 0;
  if (reponseCortex && resultats[0]) {
    const verdict = comparerCA1(reponseCortex, contenuLisible(resultats[0].souvenir), resultats[0].souvenir.vecteur, resultats[0].souvenir.vecteur);
    contradictions = verdict.contradictions.length;
  }
  return { question, reponseCortex, scoreCortex, souvenirs: resultats, complets, contradictionsAvecCortex: contradictions, latenceMs };
}

// ─── Métriques réelles (§13 : mesures, pas des promesses) ───────────────
export function metriques(g: GBMAX): {
  neurones: number; synapses: number; souvenirs: { travail: number; episodique: number; semantique: number; procedurale: number };
  encodages: number; rappels: number; consolidations: number; collisionsOndes: number;
  p95RappelMs: number; ramMB: number; fileAttente: number; echecsFile: number;
} {
  const stats = statistiques(g.reseau);
  let synapses = 0;
  for (const [, m] of g.reseau.sortants) synapses += m.size;
  const lat = [...g.compteurs.latencesMs].sort((a, b) => a - b);
  const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : 0;
  const echecs = [...g.file.values()].filter((e) => e.statut === "echec").length;
  return {
    neurones: stats.neurones, synapses,
    souvenirs: { travail: g.magasins.travail.size, episodique: g.magasins.episodique.size, semantique: g.magasins.semantique.size, procedurale: g.magasins.procedurale.size },
    encodages: g.compteurs.encodages, rappels: g.compteurs.rappels, consolidations: g.compteurs.consolidations,
    collisionsOndes: g.ondes.collisionsCorrigees, p95RappelMs: p95,
    ramMB: process.memoryUsage().heapUsed / 1e6,
    fileAttente: [...g.file.values()].filter((e) => e.statut === "attente").length, echecsFile: echecs,
  };
}

/** Promotion explicite (I) : autorisation + validation indépendante. */
export function promouvoir(g: GBMAX, id: string, confirmationExplicite: boolean): boolean {
  const s = g.magasins.semantique.get(id) ?? g.magasins.episodique.get(id);
  if (!s) return false;
  const ok = promouvoirVersGlobal(s, confirmationExplicite);
  journaliser(g.magasins, "promotion", id, s.espace, ok ? "autorisee" : "refusee");
  return ok;
}

/** Connecte deux souvenirs explicitement (association demandée). */
export function associer(g: GBMAX, idA: string, idB: string): boolean {
  const a = trouverSouvenir(g, idA), b = trouverSouvenir(g, idB);
  if (!a || !b) return false;
  associerCA3(g.reseau,
    encoderDentate(g.reseau, contenuLisible(a).slice(0, 120), a.domaine, g.indexConcepts),
    encoderDentate(g.reseau, contenuLisible(b).slice(0, 120), b.domaine, g.indexConcepts), 0.5);
  journaliser(g.magasins, "association", `${idA}↔${idB}`, a.espace, "gbmax");
  return true;
}

export function trouverSouvenir(g: GBMAX, id: string): SouvenirGBMAX | null {
  return g.magasins.semantique.get(id) ?? g.magasins.episodique.get(id) ?? g.magasins.travail.get(id) ?? g.magasins.procedurale.get(id) ?? null;
}
