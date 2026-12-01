import "server-only";

/**
 * G-AKAE — MODULE 3 : AUTONOMOUS EXPERIMENT ENGINE.
 *
 * Conçoit et exécute ses PROPRES expériences virtuelles : designer →
 * contrôleur de variables → ordonnanceur → exécuteur → analyseur →
 * moteur de reproductibilité → historique durable. Toute expérience porte
 * une graine, un protocole, des paramètres, un budget et une trace.
 * Les protocoles dangereux ou externes sont REFUSÉS par l'exécuteur
 * (seuls les protocoles virtuels enregistrés localement sont exécutables).
 * Une expérience ne modifie JAMAIS le cerveau central : elle rend un
 * verdict qui alimente le validateur (Module 9).
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { Experience, EssaiExperience, RapportExperience, BudgetRessources, ModuleAgent, RapportModule } from "../../types";
import type { FileTachesGakae } from "../../pipeline/queue";

export const CHEMIN_EXPERIENCES = `${process.cwd()}/var/g-akae/experiences.json`;

/** PRNG déterministe (mulberry32) — même graine = mêmes nombres. */
export function prng(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Protocole exécutable : (config + graine) → résultat déterministe. */
export type Protocole = (config: Readonly<Record<string, number | string>>, graine: number) => number;

/** Registre des protocoles VIRTUELS exécutables en local (CPU, borné). */
export class RegistreProtocoles {
  private protocoles = new Map<string, Protocole>();
  enregistrer(nom: string, fn: Protocole): void {
    this.protocoles.set(nom, fn);
  }
  get(nom: string): Protocole | null {
    return this.protocoles.get(nom) ?? null;
  }
  noms(): string[] {
    return [...this.protocoles.keys()];
  }
}

/** Protocole « relation-linaire » : mesure la réponse de B à A (bruit contrôlé). */
export function protocoleRelationLineaire(config: Readonly<Record<string, number | string>>, graine: number): number {
  const a = Number(config.a ?? 0);
  const pente = Number(config.penteReelle ?? 1);
  const bruit = Number(config.bruit ?? 0.05);
  const r = prng(graine + Math.round(a * 1000));
  return pente * a + bruit * (r() - 0.5) * 2;
}

/** Protocole « nulle » : A n'a AUCUN effet sur B (falsificateur par défaut). */
export function protocoleRelationNulle(config: Readonly<Record<string, number | string>>, graine: number): number {
  const r = prng(graine + 77);
  return 10 + Number(config.bruit ?? 0.1) * (r() - 0.5) * 2;
}

/* --------------------------- Designer --------------------------- */

/** Conçoit une expérience A/B multi-niveaux : la variable indépendante varie, les autres sont FIXÉES (contrôleur de variables). */
export function concevoirExperience(params: {
  hypotheseId: string;
  protocole: string;
  variableIndep: string;
  variableDep: string;
  niveaux: number[];
  facteursFixes?: Record<string, number | string>;
  budgetMs?: number;
}): Experience {
  return {
    id: `exp${randomUUID().slice(0, 10)}`,
    hypotheseId: params.hypotheseId,
    protocole: params.protocole,
    graine: 42 + Math.floor(Math.random() * 1e6),
    configurations: params.niveaux.map((n) => ({ ...params.facteursFixes, [params.variableIndep]: n })),
    variableIndep: params.variableIndep,
    variableDep: params.variableDep,
    budgetMs: params.budgetMs ?? 3_000,
    statut: "concue",
    essais: [],
    rapport: null,
    creeLe: new Date().toISOString(),
  };
}

/* --------------------------- Executor --------------------------- */

export class ExecuterExperiment {
  constructor(private readonly registre: RegistreProtocoles) {}

  /** Exécute tous les essais dans le budget (sinon → statut échec honnête). */
  executer(exp: Experience, budget: BudgetRessources): Experience {
    const protocole = this.registre.get(exp.protocole);
    if (!protocole) {
      return { ...exp, statut: "echec", essais: [], rapport: null };
    }
    const debut = Date.now();
    const essais: EssaiExperience[] = [];
    let operations = 0;
    for (const config of exp.configurations) {
      if (operations >= budget.operations || Date.now() - debut > Math.min(exp.budgetMs, budget.ms)) break;
      const t0 = performance.now();
      const resultat = protocole(config, exp.graine);
      essais.push({
        config,
        resultat,
        dureeMs: Math.round(performance.now() - t0),
        trace: `graine=${exp.graine} config=${JSON.stringify(config)}`,
      });
      operations++;
    }
    const complete = essais.length === exp.configurations.length;
    return { ...exp, essais, statut: complete ? "terminee" : "echec" };
  }
}

/* --------------------------- Analyzer --------------------------- */

/** Compare prédiction vs observation : pente mesurée > seuil → confirmée, < seuil/2 → réfutée, sinon inconclusive. */
export function analyserResultats(exp: Experience, seuilDecision = 0.3): RapportExperience | null {
  if (exp.statut !== "terminee" || exp.essais.length < 2) return null;
  const points = exp.essais.map((e) => ({ x: Number(e.config[exp.variableIndep] ?? 0), y: e.resultat }));
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - mx) * (p.y - my);
    den += (p.x - mx) ** 2;
  }
  const pente = den === 0 ? 0 : num / den;
  // Effet relatif INVARIANT D'ÉCHELLE : |pente| × étendue(x) / moyenne(|y|).
  // (une pente divisée par la moyenne brute dépendrait du gabarit de y)
  const minX = Math.min(...points.map((p) => p.x));
  const maxX = Math.max(...points.map((p) => p.x));
  const moyenneAbsY = points.reduce((s, p) => s + Math.abs(p.y), 0) / n;
  const normalisee = (Math.abs(pente) * (maxX - minX)) / Math.max(1e-9, moyenneAbsY);
  const conclusion: RapportExperience["conclusion"] =
    normalisee >= seuilDecision ? "confirmee" : normalisee <= seuilDecision / 2 ? "refutee" : "inconclusive";
  return {
    experienceId: exp.id,
    graine: exp.graine,
    nEssais: exp.essais.length,
    conclusion,
    ecartMesure: Math.round(normalisee * 1000) / 1000,
    seuilDecision,
    preuve: `pente relative ${normalisee.toFixed(3)} (seuil ${seuilDecision}) sur ${n} essais, graine ${exp.graine}`,
    reproductible: false, // rempli par le moteur de reproductibilité
  };
}

/* ------------------- Reproducibility Engine ------------------- */

/** Re-exécute la MÊME expérience avec la MÊME graine et compare bit à bit. */
export function verifierReproductibilite(exp: Experience, registre: RegistreProtocoles): boolean {
  const protocole = registre.get(exp.protocole);
  if (!protocole || exp.essais.length === 0) return false;
  for (const essai of exp.essais) {
    const rejoue = protocole(essai.config, exp.graine);
    if (rejoue !== essai.resultat) return false;
  }
  return true;
}

/* --------------------------- History --------------------------- */

export class HistoriqueExperiences {
  private liste: Experience[] = [];
  constructor(private readonly chemin: string = CHEMIN_EXPERIENCES) {}
  async charger(): Promise<void> {
    try {
      const brut = await readFile(this.chemin, "utf8");
      this.liste = (JSON.parse(brut) as { experiences?: Experience[] }).experiences ?? [];
    } catch {
      this.liste = [];
    }
  }
  async ajouter(exp: Experience): Promise<void> {
    this.liste.push(exp);
    await mkdir(dirname(this.chemin), { recursive: true });
    await writeFile(this.chemin, JSON.stringify({ experiences: this.liste }, null, 2), "utf8");
  }
  lister(): readonly Experience[] {
    return this.liste;
  }
}

/* --------------------------- ModuleAgent --------------------------- */

export class MoteurExperiments implements ModuleAgent {
  readonly id = "experiments";
  readonly nom = "Autonomous Experiment Engine";
  private cycles = 0;

  constructor(
    private readonly registre: RegistreProtocoles,
    private readonly historique: HistoriqueExperiences,
    private readonly file: FileTachesGakae,
  ) {}

  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    try {
      // 1) Prendre UNE tâche « hypothese » de la file (séquentiel, budget).
      const tache = this.file.prochaine();
      if (tache && tache.type === "hypothese") {
        const hypId = String(tache.charge.hypotheseId ?? "inconnue");
        const exp = concevoirExperience({
          hypotheseId: hypId,
          protocole: String(tache.charge.protocole ?? "relation-lineaire"),
          variableIndep: String(tache.charge.variableIndep ?? "a"),
          variableDep: String(tache.charge.variableDep ?? "b"),
          niveaux: [0, 5, 10, 15, 20],
          facteursFixes: { penteReelle: Number(tache.charge.penteReelle ?? 1), bruit: 0.05 },
        });
        const executee = new ExecuterExperiment(this.registre).executer(exp, budget);
        const rapport = analyserResultats(executee);
        let rapportFinal = rapport;
        if (rapport) {
          const reproductible = verifierReproductibilite(executee, this.registre);
          rapportFinal = { ...rapport, reproductible };
        }
        const complete = { ...executee, rapport: rapportFinal };
        await this.historique.ajouter(complete);
        this.file.ajouter({
          type: "validation",
          charge: { hypotheseId: hypId, experienceId: complete.id, conclusion: rapportFinal?.conclusion ?? "echec", preuve: rapportFinal?.preuve ?? "" },
          priorite: 80,
        });
        produites.push(complete.id);
        actions.push(`expérience ${complete.id} ${complete.statut} → verdict ${rapportFinal?.conclusion ?? "échec"} (reproductible: ${rapportFinal?.reproductible ?? "n/a"})`);
        await this.file.enregistrer();
      } else {
        actions.push("aucune hypothèse en attente d'expérience");
        if (tache) this.file.ajouter({ type: tache.type, charge: tache.charge, priorite: tache.priorite });
      }
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}
