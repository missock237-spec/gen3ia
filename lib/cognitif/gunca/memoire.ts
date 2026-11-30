/**
 * GUNCA — PHASE 6 : COGNITIVE MEMORY SYSTEM (5 catégories).
 * PAS DE DOUBLON : les tours de chat restent dans HippocampusMemory
 * existante (injectée si fournie) ; GUNCA ajoute la couche multimodale :
 * sensorielle (buffer TTL), travail (contexte actif), épisodique
 * (événements + fusions), sémantique (concepts consolidés),
 * procédurale (méthodes évaluées). Récupération hybride : vectorielle,
 * sémantique, temporelle, relationnelle (graphe), associative (1-hop),
 * pondération de pertinence, rétention contrôlée, isolation stricte
 * par propriétaire (les données personnelles ne nourrissent JAMAIS
 * l'entraînement global).
 */
import { cosinus, MOTS_VIDES } from "./encodeurs";
import { resonanceOndes, type VecteurLatent } from "./espace-latent";
import type { VerdictFusion } from "./fusion";
import type { EvenementCognitif, Modalite } from "./evenements";

export type CategorieMemoire = "sensorielle" | "travail" | "episodique" | "semantique" | "procedurale";
export type Espace = "global" | "personnel" | "agent";

export interface SouvenirMultimodal {
  readonly id: string;
  readonly categorie: CategorieMemoire;
  readonly evenements: ReadonlyArray<EvenementCognitif>;
  readonly modalites: ReadonlyArray<Modalite>;
  readonly vecteur: Map<number, number>;
  readonly onde: { frequence: number; phase: number; amplitude: number; bande: number };
  readonly texte?: string;
  readonly coherenceFusion: number;
  readonly contradictions: number;
  readonly proprietaire: string;
  readonly espace: Espace;
  importance: number;
  occurrences: number;
  dernierAcces: number;
  consolidation: 0 | 1;
  associations: ReadonlyArray<string>;
}

export interface MemoireCognitive {
  sensorielle: Map<string, SouvenirMultimodal>;
  travail: Map<string, SouvenirMultimodal>;
  episodique: Map<string, SouvenirMultimodal>;
  semantique: Map<string, SouvenirMultimodal>;
  procedurale: Map<string, SouvenirMultimodal>;
  /** Graphe relationnel : souvenir → souvenir → poids. */
  graphe: Map<string, Map<string, number>>;
  hippocampus?: { remember(u: string, s: string): void; getContextString(): string };
  prochainId: number;
}

export function creerMemoire(hippocampus?: MemoireCognitive["hippocampus"]): MemoireCognitive {
  return {
    sensorielle: new Map(), travail: new Map(), episodique: new Map(), semantique: new Map(), procedurale: new Map(),
    graphe: new Map(), hippocampus, prochainId: 0,
  };
}

/** Sensibilise : buffer TTL court (2 s) — mémoire sensorielle. */
export function sensibiliser(m: MemoireCognitive, evenements: ReadonlyArray<EvenementCognitif>): void {
  const limite = Date.now() - 2000;
  for (const [id, s] of m.sensorielle) if (s.dernierAcces < limite) m.sensorielle.delete(id);
  for (const e of evenements) {
    const id = `sen-${m.prochainId++}`;
    m.sensorielle.set(id, {
      id, categorie: "sensorielle", evenements: [e], modalites: [e.modalite],
      vecteur: new Map<number, number>(), onde: { frequence: 0, phase: 0, amplitude: 0, bande: 0 },
      proprietaire: e.source, espace: "global", importance: 0.2, occurrences: 1,
      dernierAcces: Date.now(), consolidation: 0, associations: [],
      coherenceFusion: 0, contradictions: 0,
    });
  }
}

/** Enregistre une fusion cognitive en mémoire (travail puis épisodique). */
export function memoriser(m: MemoireCognitive, opts: {
  evenements: ReadonlyArray<EvenementCognitif>;
  latent: { onde: { frequence: number; phase: number; amplitude: number; bande: number } };
  fusion: VerdictFusion;
  texte?: string;
  espace: Espace;
  proprietaire: string;
  categorie?: CategorieMemoire;
}): SouvenirMultimodal {
  const categorie = opts.categorie ?? "episodique";
  const id = `sou-${m.prochainId++}`;
  const s: SouvenirMultimodal = {
    id, categorie, evenements: opts.evenements,
    modalites: [...new Set(opts.evenements.map((e) => e.modalite))],
    vecteur: new Map(opts.fusion.vecteur), onde: { ...opts.latent.onde },
    texte: opts.texte, coherenceFusion: opts.fusion.coherence,
    contradictions: opts.fusion.contradictions.length,
    proprietaire: opts.proprietaire, espace: opts.espace,
    importance: 0.5 + Math.min(0.3, opts.fusion.coherence * 0.3), occurrences: 1,
    dernierAcces: Date.now(), consolidation: 0, associations: [],
  };
  const mag = m[categorie];
  mag.set(id, s);
  m.graphe.set(id, new Map());
  // Associations automatiques par recouvrement conceptuel (garde-fou : similarité > 0.35).
  const magEpisodique = m.episodique;
  for (const [idAutre, autre] of magEpisodique) {
    if (idAutre === id) continue;
    const sim = cosinus(s.vecteur, autre.vecteur);
    if (sim > 0.35) {
      if (!m.graphe.has(idAutre)) m.graphe.set(idAutre, new Map());
      m.graphe.get(id)!.set(idAutre, sim);
      m.graphe.get(idAutre)!.set(id, sim);
      s.associations = [...s.associations, idAutre];
      autre.associations = [...autre.associations, id];
    }
  }
  if (opts.espace === "global" && m.hippocampus && opts.texte) m.hippocampus.remember(opts.texte, "");
  return s;
}

export interface ResultatRecuperation {
  readonly souvenir: SouvenirMultimodal;
  readonly score: number;
  readonly canaux: { vectoriel: number; semantique: number; temporel: number; relationnel: number; associatif: number; oscillatoire: number };
}

/** Récupération hybride à cinq canaux + résonance oscillatoire complémentaire. */
export function recuperer(m: MemoireCognitive, question: string, vecteurQ: Map<number, number>, ondeQ: { frequence: number; phase: number; amplitude: number; bande: number }, espace: Espace, proprietaire: string, k = 5): ResultatRecuperation[] {
  const tokensQ = [...new Set(question.toLowerCase().split(/[^a-zàâäéèêëïîôöùûüç0-9]+/).filter((t) => t.length > 0 && !MOTS_VIDES.has(t)))];
  const maintenant = Date.now();
  const candidats: ResultatRecuperation[] = [];
  // IDF local : nb de souvenirs contenant chaque token (pondération standard
  // de recherche d'information — les tokens discriminants comptent plus).
  const contient = (s: SouvenirMultimodal, t: string): boolean => Boolean(s.texte?.toLowerCase().includes(t));
  const idf = new Map<string, number>();
  for (const t of tokensQ) {
    let n = 0;
    for (const mag of [m.episodique, m.semantique, m.travail, m.procedurale]) for (const [, s] of mag) if (contient(s, t)) n++;
    idf.set(t, Math.log(1 + (n === 0 ? 0 : 1 / n)));
  }
  for (const mag of [m.episodique, m.semantique, m.travail, m.procedurale]) {
    for (const [id, s] of mag) {
      // Isolation stricte (sécurité) : global + espaces propres uniquement.
      if (s.espace !== "global" && !(s.espace === espace && s.proprietaire === proprietaire)) continue;
      const vectoriel = Math.max(0, cosinus(vecteurQ, s.vecteur));
      // Pondération IDF locale + Jaccard sur bigrammes de tokens (l'ordre des
      // mots départage les souvenirs jumeaux) + bonus d'exact-match.
      const idfBrut = s.texte ? tokensQ.reduce((acc, t) => acc + (contient(s, t) ? (idf.get(t) ?? 0) : 0), 0) / Math.max(0.001, tokensQ.reduce((acc, t) => acc + (idf.get(t) ?? 0), 0)) : 0;
      let jaccard = 0;
      if (s.texte) {
        const toks = s.texte.toLowerCase().split(/[^a-zàâäéèêëïîôöùûüç0-9]+/).filter((t) => t.length > 1);
        const bS = new Set(toks.slice(0, -1).map((t, i) => `${t} ${toks[i + 1]}`));
        const bQ = tokensQ.length > 1 ? new Set(tokensQ.slice(0, -1).map((t, i) => `${t} ${tokensQ[i + 1]}`)) : new Set<string>();
        if (bQ.size) {
          let inter = 0;
          for (const b of bQ) if (bS.has(b)) inter++;
          jaccard = inter / (bQ.size + bS.size - inter);
        }
      }
      const semantique = Math.min(1, Math.max(idfBrut, jaccard) + (s.texte && question.length > 10 && s.texte.toLowerCase().includes(question.toLowerCase()) ? 0.3 : 0));
      const temporel = Math.exp(-(maintenant - s.dernierAcces) / (6 * 3600e3));
      const relationnel = (m.graphe.get(id)?.size ?? 0) / 20;
      const associatif = s.associations.length / 10;
      const oscillatoire = resonanceOndes({ modalite: "texte", vecteur: vecteurQ, confiance: 1, onde: ondeQ }, { modalite: s.modalites[0] ?? "texte", vecteur: s.vecteur, confiance: 1, onde: s.onde });
      const score = 0.24 * vectoriel + 0.42 * semantique + 0.12 * temporel + 0.08 * Math.min(1, relationnel) + 0.06 * Math.min(1, associatif) + 0.08 * oscillatoire;
      // Une récupération exige une CORRESPONDANCE DE CONTENU (vectoriel ou
      // sémantique) : la fraîcheur seule ne fait jamais remonter un souvenir.
      if (score > 0.1 && vectoriel + semantique >= 0.15) candidats.push({ souvenir: s, score, canaux: { vectoriel, semantique, temporel, relationnel, associatif, oscillatoire } });
    }
  }
  candidats.sort((a, b) => b.score - a.score);
  const top = candidats.slice(0, k);
  for (const r of top) { r.souvenir.occurrences++; r.souvenir.dernierAcces = maintenant; r.souvenir.importance = Math.min(1, r.souvenir.importance + 0.02); }
  return top;
}

/** Consolidation : épisodique → sémantique (concepts récurrents), rétention contrôlée. */
export function consolider(m: MemoireCognitive): { promus: number; retenu: number; associes: number } {
  let promus = 0, associes = 0;
  for (const [id, s] of m.episodique) {
    if (s.occurrences >= 2 && s.consolidation === 0 && s.contradictions === 0) {
      s.consolidation = 1;
      const copie: SouvenirMultimodal = { ...s, categorie: "semantique", importance: Math.min(1, s.importance + 0.15) };
      m.semantique.set(id, copie);
      promus++;
    } else if (s.contradictions > 0) {
      // Une contradiction n'est jamais promue silencieusement en connaissance.
      s.importance = Math.max(0.1, s.importance - 0.1);
    }
  }
  for (const [id, relations] of m.graphe) if (relations.size > 0 && m.semantique.has(id)) associes++;
  const avant = m.episodique.size;
  m.episodique.forEach((s, id) => { if (s.importance <= 0.1 && s.consolidation === 0) m.episodique.delete(id); });
  return { promus, retenu: avant - m.episodique.size, associes };
}

/** Persistance atomique (redémarrage — scénario 6). */
export function persisterMemoire(m: MemoireCognitive): number {
  const { mkdirSync, writeFileSync, renameSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const dir = join(process.cwd(), "var", "cognitif");
  mkdirSync(dir, { recursive: true });
  const data = {
    version: 1, prochainId: m.prochainId,
    magasins: ["episodique", "semantique", "procedurale", "travail"].map((c) => ({ categorie: c, items: [...(m[c as "episodique"] as Map<string, SouvenirMultimodal>).values()].map((s) => ({ ...s, vecteur: [...s.vecteur], associations: [...s.associations], evenements: s.evenements })) })),
  };
  const tmp = join(dir, "gunca-v1.json.tmp");
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, join(dir, "gunca-v1.json"));
  return JSON.stringify(data).length;
}

export function chargerMemoire(hippocampus?: MemoireCognitive["hippocampus"]): MemoireCognitive | null {
  const { existsSync, readFileSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const chemin = join(process.cwd(), "var", "cognitif", "gunca-v1.json");
  if (!existsSync(chemin)) return null;
  try {
    const data = JSON.parse(readFileSync(chemin, "utf8")) as { prochainId: number; magasins: Array<{ categorie: string; items: Array<SouvenirMultimodal & { vecteur: [number, number][] }> }> };
    const m = creerMemoire(hippocampus);
    m.prochainId = data.prochainId;
    for (const mag of data.magasins) {
      for (const item of mag.items) {
        (m[mag.categorie as CategorieMemoire] as Map<string, SouvenirMultimodal>).set(item.id, { ...item, vecteur: new Map(item.vecteur) });
        m.graphe.set(item.id, new Map());
      }
    }
    return m;
  } catch { return null; }
}
