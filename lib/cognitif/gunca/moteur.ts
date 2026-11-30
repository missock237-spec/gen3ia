/**
 * GUNCA — ORCHESTRATION CENTRALE (moteur unifié).
 * Chaîne complète : percevoir (NTSE) → encoder (contrat standard) →
 * projeter/aligner (espace latent partagé) → fusionner → mémoriser
 * (5 catégories) → récupérer (hybride) → raisonner (hypothèses bornées,
 * « je ne sais pas » si aucune source) → générer (branchement sur les
 * systèmes existants professeur-media, mode dégradé).
 * Encoders remplaçables à chaud ; métriques réelles (latences par
 * modalité, fusion, RAM) ; aucun appel bloquant des fichiers complets.
 */
import { creerEvenement, synchroniser, type EvenementCognitif, type RapportSynchronisation, type Modalite } from "./evenements";
import { encodeursDefaut, cosinus, type EncodeurModalite, type RepresentationEncodeur } from "./encodeurs";
import { projeter, aligner, appliquer, resonanceOndes, type VecteurLatent, type EtatAlignement } from "./espace-latent";
import { fusionner, type VerdictFusion } from "./fusion";
import { creerMemoire, sensibiliser, memoriser, recuperer, consolider, chargerMemoire, persisterMemoire, type MemoireCognitive, type SouvenirMultimodal, type Espace } from "./memoire";
import { professeurImage, professeurDisponible } from "@/lib/neural/professeur-media";

export interface MesuresGUNCA {
  latenceParModalite: Map<Modalite, number[]>;
  latenceFusion: number[];
  ramMB: number;
  encodages: number;
  rappels: number;
  alignements: number;
  p95Ms: (valeurs: number[]) => number;
}

export interface ResultatPerception {
  readonly synchronisation: RapportSynchronisation;
  readonly representations: ReadonlyArray<{ id: string; representation: RepresentationEncodeur; latent: VecteurLatent }>;
  readonly fusion: VerdictFusion;
  readonly souvenir?: SouvenirMultimodal;
  readonly ms: number;
}

export interface VerdictRaisonnement {
  readonly question: string;
  readonly sources: ReadonlyArray<{ souvenir: SouvenirMultimodal; score: number }>;
  readonly hypotheses: ReadonlyArray<string>;
  readonly incertitude: number;
  readonly neSaitPas: boolean;
  readonly ms: number;
}

export interface DemandeGeneration {
  readonly type: "image" | "voix";
  readonly prompt: string;
  readonly espace: Espace;
  readonly proprietaire: string;
}

export interface OeuvreGeneration {
  readonly type: "image" | "voix";
  readonly ref?: string;
  readonly buffer?: Uint8Array;
  readonly degrade: boolean;
  readonly raison?: string;
}

export class GUNCA {
  readonly memoire: MemoireCognitive;
  encodeurs: EncodeurModalite[];
  alignement: EtatAlignement | null = null;
  readonly mesures: MesuresGUNCA = {
    latenceParModalite: new Map(), latenceFusion: [], ramMB: 0,
    encodages: 0, rappels: 0, alignements: 0,
    p95Ms(v) { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] ?? 0; },
  };

  constructor(opts: { encodeurs?: EncodeurModalite[]; hippocampus?: MemoireCognitive["hippocampus"]; restaurer?: boolean } = {}) {
    this.memoire = (opts.restaurer ? chargerMemoire(opts.hippocampus) : null) ?? creerMemoire(opts.hippocampus);
    this.encodeurs = opts.encodeurs ?? encodeursDefaut();
  }

  /** Perception multimodale complète (chaîne prioritaire). */
  async percevoir(evenements: ReadonlyArray<EvenementCognitif>, opts: { espace?: Espace; proprietaire?: string; memoriserComme?: "episodique" | "semantique" } = {}): Promise<ResultatPerception> {
    const t0 = performance.now();
    // 1) NTSE.
    const sync = synchroniser(evenements);
    sensibiliser(this.memoire, evenements);
    // 2) Encodage par modalité (contrat standard, mode dégradé inclus).
    const representations: Array<{ id: string; representation: RepresentationEncodeur; latent: VecteurLatent }> = [];
    for (const e of evenements) {
      const encodeur = this.encodeurs.find((x) => x.modalite === e.modalite);
      if (!encodeur) continue;
      const rep = await encodeur.encoder(e);
      const mesure = this.mesures.latenceParModalite.get(e.modalite) ?? [];
      mesure.push(rep.chargeMs);
      this.mesures.latenceParModalite.set(e.modalite, mesure);
      this.mesures.encodages++;
      representations.push({ id: e.id, representation: rep, latent: projeter(rep) });
    }
    // 3) Fusion sur la fenêtre synchronisée (si plusieurs événements).
    const fenetre = sync.fenetres[0] ?? { debut: 0, fin: 0, evenements: [] };
    const tF = performance.now();
    const fusion = fusionner(representations.map((r) => ({ id: r.id, latent: r.latent, texte: r.representation.modalite === "texte" || r.representation.tokens.some((t) => t.startsWith("transcription:") || t.startsWith("description:")) ? (e2texte(evenements, r.id) ?? r.representation.tokens.join(" ")) : undefined })), fenetre, this.alignement ?? undefined);
    this.mesures.latenceFusion.push(performance.now() - tF);
    // 4) Mémorisation de la fusion (souvenir multimodal).
    const latentFusion = representations[0]?.latent ?? projeter({ version: 1, modalite: "texte", vecteur: new Map(fusion.vecteur), tokens: [], traits: {}, confiance: 0.5, degrade: false, chargeMs: 0 });
    const texteAssocie = evenements.find((e) => e.contenu)?.contenu;
    const souvenir = evenements.length ? memoriser(this.memoire, {
      evenements, latent: latentFusion, fusion, texte: texteAssocie,
      espace: opts.espace ?? "global", proprietaire: opts.proprietaire ?? "commun",
      categorie: opts.memoriserComme ?? "episodique",
    }) : undefined;
    const ms = performance.now() - t0;
    this.mesures.ramMB = process.memoryUsage().heapUsed / 1e6;
    return { synchronisation: sync, representations, fusion, souvenir, ms };
  }

  /** Alignement contrastif : paires positives du même événement conceptuel. */
  apprendreAlignement(paires: ReadonlyArray<{ a: VecteurLatent; b: VecteurLatent }>): EtatAlignement {
    this.alignement = aligner(paires);
    this.mesures.alignements += paires.length;
    return this.alignement;
  }

  /** Récupération hybride à cinq canaux + oscillatoire. */
  async recuperer(question: string, espace: Espace = "global", proprietaire = "commun", k = 5): Promise<ResultatRappelGUNCA> {
    const t0 = performance.now();
    const encodeurTexte = this.encodeurs.find((x) => x.modalite === "texte")!;
    const repQ = await encodeurTexte.encoder(creerEvenement({ id: `q-${Date.now()}`, modalite: "texte", horodatage: Date.now(), source: "question", session: "interne", contenu: question }));
    const latentQ = projeter(repQ);
    const resultats = recuperer(this.memoire, question, latentQ.vecteur, latentQ.onde, espace, proprietaire, k);
    this.mesures.rappels++;
    return { question, resultats, latente: latentQ, ms: performance.now() - t0 };
  }

  /** Raisonnement borné : sources → hypothèses → incertitude → « je ne sais pas ». */
  async raisonner(question: string, espace: Espace = "global", proprietaire = "commun"): Promise<VerdictRaisonnement> {
    const t0 = performance.now();
    const rappel = await this.recuperer(question, espace, proprietaire, 3);
    const hypotheses: string[] = [];
    for (const r of rappel.resultats.slice(0, 3)) {
      if (r.souvenir.texte) hypotheses.push(r.souvenir.texte.slice(0, 120));
    }
    const incertitude = rappel.resultats.length ? 1 - Math.min(1, rappel.resultats[0].score * 2) : 1;
    return {
      question, sources: rappel.resultats.map((r) => ({ souvenir: r.souvenir, score: r.score })),
      hypotheses, incertitude, neSaitPas: rappel.resultats.length === 0 || incertitude > 0.95,
      ms: performance.now() - t0,
    };
  }

  /** Génération branchée sur les systèmes EXISTANTS (professeur-media). */
  async generer(demande: DemandeGeneration): Promise<OeuvreGeneration> {
    if (demande.type === "image") {
      if (!professeurDisponible()) return { type: "image", degrade: true, raison: "professeur-image indisponible (mode dégradé)" };
      try {
        const œuvre = await professeurImage({ prompt: demande.prompt, ratio: "16:9" });
        const { writeFileSync } = await import("node:fs");
        const ref = `var/cognitif/generations/img-${Date.now()}.jpg`;
        writeFileSync(ref, œuvre.buffer);
        return { type: "image", ref, buffer: œuvre.buffer, degrade: false };
      } catch (e) {
        return { type: "image", degrade: true, raison: `échec génération image: ${(e as Error).message.slice(0, 80)}` };
      }
    }
    return { type: "voix", degrade: true, raison: "génération voix à brancher (professeurVoix) — interface prête" };
  }

  /** Consolidation + persistance atomique. */
  consoliderEtPersister(): { consolidation: ReturnType<typeof consolider>; octets: number } {
    const consolidation = consolider(this.memoire);
    const octets = persisterMemoire(this.memoire);
    return { consolidation, octets };
  }

  mesuresP95(): { encodeMs: number; fusionMs: number } {
    const toutes: number[] = [];
    for (const [, v] of this.mesures.latenceParModalite) toutes.push(...v);
    return { encodeMs: this.mesures.p95Ms(toutes), fusionMs: this.mesures.p95Ms(this.mesures.latenceFusion) };
  }
}

export interface ResultatRappelGUNCA {
  readonly question: string;
  readonly resultats: ReadonlyArray<{ souvenir: SouvenirMultimodal; score: number; canaux: Record<string, number> }>;
  readonly latente: VecteurLatent;
  readonly ms: number;
}

/** Texte associé à un événement donné (contenu ou métadonnée). */
function e2texte(evenements: ReadonlyArray<EvenementCognitif>, id: string): string | undefined {
  const e = evenements.find((x) => x.id === id);
  return e?.contenu ?? (e?.metadonnees?.description as string | undefined);
}

/** Utilitaires d'alignement exposés (tests + adaptations futures). */
export { appliquer, resonanceOndes, cosinus };
