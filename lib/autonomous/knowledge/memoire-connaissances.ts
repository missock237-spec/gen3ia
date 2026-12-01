import "server-only";

/**
 * G-AKAE — MÉMOIRE DE CONNAISSANCES (Partie IV/V).
 *
 * EXTEND la persistance existante (convention var/… du projet, comme
 * entrainement-auto/etat.ts) sans créer une seconde mémoire permanente :
 * c'est le store dédié aux connaissances G-AKAE, indexé par les ondes
 * (rag-onde) pour la récupération. Les catégories HYPOTHESIS/CONFIRMED
 * ne sont jamais fusionnées ; REJECTED et SUPERSEDED sont conservés.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { Connaissance, CategorieConnaissance, PreuveConnaissance } from "../types";

export const CHEMIN_CONNAISSANCES = `${process.cwd()}/var/g-akae/connaissances.json`;

export interface EntreeConnaissance {
  readonly connaissance: Connaissance;
  /** Raison de la mutation (supersession, rejet…) — jamais muette. */
  readonly note: string;
}

export class MemoireConnaissances {
  private entrees: Map<string, EntreeConnaissance> = new Map();
  private chemin: string;

  constructor(chemin: string = CHEMIN_CONNAISSANCES) {
    this.chemin = chemin;
  }

  async charger(): Promise<void> {
    try {
      const brut = await readFile(this.chemin, "utf8");
      const parse = JSON.parse(brut) as { entrees?: EntreeConnaissance[] };
      this.entrees = new Map((parse.entrees ?? []).map((e) => [e.connaissance.id, e]));
    } catch {
      this.entrees = new Map();
    }
  }

  async enregistrer(): Promise<void> {
    await mkdir(dirname(this.chemin), { recursive: true });
    const liste = [...this.entrees.values()];
    await writeFile(this.chemin, JSON.stringify({ entrees: liste }, null, 2), "utf8");
  }

  /**
   * Enregistre une NOUVELLE connaissance (version 1). Aucune fusion
   * automatique : si une connaissance de même id de domaine/contenu existe
   * déjà en CONFIRMED, une HYPOTHESIS reste une entrée séparée.
   */
  async ajouter(params: {
    domaine: string;
    contenu: string;
    categorie: CategorieConnaissance;
    provenance: string;
    methode: string;
    preuves?: PreuveConnaissance[];
    confiance: number;
    valideLe?: string;
    limites?: readonly string[];
    relations?: ReadonlyArray<{ cible: string; type: string }>;
  }): Promise<Connaissance> {
    const connaissance: Connaissance = {
      id: `c${randomUUID().slice(0, 12)}`,
      domaine: params.domaine,
      contenu: params.contenu,
      categorie: params.categorie,
      provenance: params.provenance,
      methode: params.methode,
      preuves: params.preuves ?? [],
      confiance: Math.min(1, Math.max(0, params.confiance)),
      relations: params.relations ?? [],
      version: 1,
      creeLe: new Date().toISOString(),
      valideLe: params.valideLe ?? null,
      limites: params.limites ?? [],
      historiqueVersions: [],
    };
    this.entrees.set(connaissance.id, { connaissance, note: "création" });
    await this.enregistrer();
    return connaissance;
  }

  /**
   * Versionne une connaissance existante : l'ancien contenu est conservé
   * dans historiqueVersions (règle mission : ne jamais perdre l'ancien).
   */
  async versionner(
    id: string,
    nouveauContenu: string,
    note: string,
    patch: Partial<Pick<Connaissance, "categorie" | "confiance" | "valideLe">> = {},
  ): Promise<Connaissance | null> {
    const entree = this.entrees.get(id);
    if (!entree) return null;
    const ancienne = entree.connaissance;
    const maj: Connaissance = {
      ...ancienne,
      ...patch,
      contenu: nouveauContenu,
      version: ancienne.version + 1,
      historiqueVersions: [
        ...ancienne.historiqueVersions,
        { version: ancienne.version, contenu: ancienne.contenu, date: new Date().toISOString() },
      ],
    };
    this.entrees.set(id, { connaissance: maj, note });
    await this.enregistrer();
    return maj;
  }

  /** Marque comme SUPERSEDED en pointant le remplaçant (aucune suppression). */
  async superseder(idAncien: string, idNouveau: string, raison: string): Promise<boolean> {
    const entree = this.entrees.get(idAncien);
    if (!entree || !this.entrees.has(idNouveau)) return false;
    const maj: Connaissance = {
      ...entree.connaissance,
      categorie: "SUPERSEDED",
      relations: [...entree.connaissance.relations, { cible: idNouveau, type: "supersede_par" }],
    };
    this.entrees.set(idAncien, { connaissance: maj, note: `supersedée par ${idNouveau} : ${raison}` });
    await this.enregistrer();
    return true;
  }

  /** Marque comme REJECTED avec la preuve du rejet (conservé, jamais effacé). */
  async rejeter(id: string, preuveRejet: PreuveConnaissance): Promise<boolean> {
    const entree = this.entrees.get(id);
    if (!entree) return false;
    const maj: Connaissance = {
      ...entree.connaissance,
      categorie: "REJECTED",
      preuves: [...entree.connaissance.preuves, preuveRejet],
    };
    this.entrees.set(id, { connaissance: maj, note: `rejetée : ${preuveRejet.description}` });
    await this.enregistrer();
    return true;
  }

  parId(id: string): Connaissance | null {
    return this.entrees.get(id)?.connaissance ?? null;
  }

  /** Liste filtrée — les REJECTED sont inclus explicitement quand demandé. */
  lister(opts: { categorie?: CategorieConnaissance; domaine?: string; inclureRejetees?: boolean } = {}): Connaissance[] {
    let liste = [...this.entrees.values()].map((e) => e.connaissance);
    if (opts.categorie) liste = liste.filter((c) => c.categorie === opts.categorie);
    if (opts.domaine) liste = liste.filter((c) => c.domaine === opts.domaine);
    if (!opts.inclureRejetees && !opts.categorie) liste = liste.filter((c) => c.categorie !== "REJECTED");
    return liste;
  }

  /** Statistiques honnêtes pour la supervision (Partie VIII). */
  stats(): Record<CategorieConnaissance, number> & { total: number } {
    const base = Object.fromEntries(
      (["OBSERVATION", "SYNTHETIC", "HYPOTHESIS", "EXPERIMENTAL", "DERIVED", "MATHEMATICAL", "CONFIRMED", "REJECTED", "SUPERSEDED"] as const).map(
        (c) => [c, 0],
      ),
    ) as Record<CategorieConnaissance, number>;
    for (const { connaissance } of this.entrees.values()) base[connaissance.categorie]++;
    return { ...base, total: this.entrees.size };
  }
}

/** Singleton résistant au HMR (même motif que lib/neural/runtime.ts). */
const g = globalThis as typeof globalThis & { __gakaeMemoire?: MemoireConnaissances };
export async function getMemoireConnaissances(): Promise<MemoireConnaissances> {
  if (!g.__gakaeMemoire) {
    g.__gakaeMemoire = new MemoireConnaissances();
    await g.__gakaeMemoire.charger();
  }
  return g.__gakaeMemoire;
}
