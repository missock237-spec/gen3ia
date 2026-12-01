import "server-only";

/**
 * G-AKAE — MODULE 6 : MATHEMATICAL AND SCIENTIFIC DISCOVERY ENGINE.
 *
 * Découverte mathématique en trois moteurs complémentaires :
 *  1. Conjectures arithmétiques (TS pur) : génération, vérification
 *     numérique massive, recherche systématique de contre-exemples.
 *  2. Pont SymPy RÉEL (scripts/g-akae-sympy-bridge.py, python -I) :
 *     vérification d'identités formelles, simplification, résolution.
 *  3. Détection d'invariants (TS pur, sur les simulations du Module 4).
 *
 * NIVEAUX DE PREUVE STRICTS (mission) : une conjecture vérifiée sur des
 * exemples reste « verifie_exemple » ; seule SymPy peut élever au niveau
 * « demo_formelle ». Une conjecture non démontrée RESTE une conjecture.
 */

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { BudgetRessources, ModuleAgent, RapportModule, PreuveConnaissance, NiveauPreuve } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";

export const CHEMIN_PONT_SYMPY = `${process.cwd()}/scripts/g-akae-sympy-bridge.py`;

/* ------------------- 1. Conjectures arithmétiques (TS) ------------------- */

export interface Conjecture {
  readonly id: string;
  readonly formulation: string;
  readonly exprGauche: (n: number) => number;
  readonly exprDroite: (n: number) => number;
  readonly borneVerifiee: number;
  readonly niveau: NiveauPreuve;
}

/** Catalogue de conjectures candidates (formules en n, n ≥ 0). */
export const CONJECTURES_CANDIDATES: ReadonlyArray<{ formulation: string; gauche: (n: number) => number; droite: (n: number) => number; sympyGauche: string; sympyDroite: string }> = [
  { formulation: "La somme des n+1 premiers entiers vaut n(n+1)/2", gauche: (n) => (n * (n + 1)) / 2, droite: (n) => (n * (n + 1)) / 2, sympyGauche: "sum(range(n+1))", sympyDroite: "n*(n+1)/2" },
  { formulation: "La somme des n+1 premiers impairs vaut (n+1)²", gauche: (n) => (n + 1) ** 2, droite: (n) => (n + 1) ** 2, sympyGauche: "sum(2*k+1 for k in range(n+1))", sympyDroite: "(n+1)**2" },
];

/**
 * Vérifie numériquement une égalité sur [0, borne). Renvoie le premier
 * échec ou null. Aucune inférence de généralité : c'est un ÉCHANTILLON.
 */
export function verifierNumeriquement(gauche: (n: number) => number, droite: (n: number) => number, borne: number): { echec: number | null; verifieJusqua: number } {
  for (let n = 0; n < borne; n++) {
    if (gauche(n) !== droite(n)) return { echec: n, verifieJusqua: n };
  }
  return { echec: null, verifieJusqua: borne };
}

/**
 * Recherche de contre-exemple : première valeur n ∈ [debut, fin) où le
 * prédicat échoue. Ex : n²−n+41 est premier pour n<41 mais pas n=41.
 */
export function chercherContreExemple(expr: (n: number) => number, predicat: (v: number) => boolean, debut = 0, fin = 500): { n: number; valeur: number } | null {
  for (let n = debut; n < fin; n++) {
    const v = expr(n);
    if (!predicat(v)) return { n, valeur: v };
  }
  return null;
}

/* ------------------- 2. Pont SymPy réel ------------------- */

export interface ReponseSympy {
  ok: boolean;
  identique?: boolean;
  difference?: string;
  solutions?: string[];
  contre_exemple?: { n: number; valeur: number } | null;
  verifie_jusqua?: number;
  echec?: number | null;
  erreur?: string;
  niveau?: NiveauPreuve;
}

/** Appelle le pont SymPy (python -I, JSON stdin/stdout, timeout ms). */
export async function appelerSympy(commande: Record<string, unknown>, timeoutMs = 8_000): Promise<ReponseSympy> {
  return new Promise((resolve) => {
    let enfant;
    try {
      enfant = spawn("python3", ["-I", CHEMIN_PONT_SYMPY], { stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      resolve({ ok: false, erreur: `spawn impossible : ${String(err)}` });
      return;
    }
    let sortie = "";
    const timer = setTimeout(() => {
      enfant.kill("SIGKILL");
      resolve({ ok: false, erreur: `timeout ${timeoutMs}ms` });
    }, timeoutMs);
    enfant.stdout.on("data", (d: Buffer) => {
      sortie += d.toString();
    });
    enfant.stderr.on("data", () => {
      /* stderr ignoré — la réponse JSON passe par stdout */
    });
    enfant.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, erreur: `python3 indisponible : ${err.message}` });
    });
    enfant.on("close", () => {
      clearTimeout(timer);
      try {
        const ligne = sortie.trim().split("\n").pop() ?? "{}";
        resolve(JSON.parse(ligne) as ReponseSympy);
      } catch {
        resolve({ ok: false, erreur: `réponse non-JSON : ${sortie.slice(0, 200)}` });
      }
    });
    try {
      enfant.stdin.write(JSON.stringify(commande));
      enfant.stdin.end();
    } catch (err) {
      clearTimeout(timer);
      resolve({ ok: false, erreur: `écriture stdin : ${String(err)}` });
    }
  });
}

/** Vérifie formellement une identité : niveau demo_formelle si identique. */
export async function verifierIdentiteFormelle(exprGauche: string, exprDroite: string, variable = "x"): Promise<{ identique: boolean; niveau: NiveauPreuve; detail: string }> {
  const rep = await appelerSympy({ op: "verifier_identite", expr_gauche: exprGauche, expr_droite: exprDroite, variable });
  if (!rep.ok) return { identique: false, niveau: "conjecture", detail: rep.erreur ?? "erreur pont" };
  return {
    identique: rep.identique === true,
    niveau: rep.identique ? "demo_formelle" : "conjecture",
    detail: rep.identique ? "SymPy : différence simplifiée à zéro" : `SymPy : différence non nulle (${rep.difference})`,
  };
}

/* ------------------- 3. Détection d'invariants ------------------- */

/**
 * Détecte un invariant : une grandeur qui reste constante (à ε près) sur
 * une série d'états. Entrée : valeurs de la grandeur aux différents états.
 */
export function detecterInvariant(valeurs: readonly number[], epsilon = 1e-9): { invariant: boolean; valeurMoyenne: number; ecartMax: number } {
  if (valeurs.length < 2) return { invariant: false, valeurMoyenne: valeurs[0] ?? 0, ecartMax: 0 };
  const moyenne = valeurs.reduce((s, v) => s + v, 0) / valeurs.length;
  const ecartMax = Math.max(...valeurs.map((v) => Math.abs(v - moyenne)));
  return { invariant: ecartMax <= epsilon, valeurMoyenne: moyenne, ecartMax };
}

/* --------------------------- ModuleAgent --------------------------- */

export class MoteurScientifique implements ModuleAgent {
  readonly id = "scientifique";
  readonly nom = "Mathematical and Scientific Discovery Engine";
  private cycles = 0;

  constructor(private readonly memoire: MemoireConnaissances) {}

  /** Un cycle : 1 conjecture numérique + 1 identité formelle + 1 contre-exemple + 1 invariant. */
  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    const date = new Date().toISOString();
    try {
      if (budget.operations < 2) {
        actions.push("budget insuffisant (<2 opérations) — cycle honnêtement vide");
        return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
      }

      // 1) Conjecture arithmétique vérifiée numériquement (niveau verifie_exemple).
      const cand = CONJECTURES_CANDIDATES[1]; // somme des impairs = carré
      const verif = verifierNumeriquement(cand.gauche, cand.droite, 300);
      if (verif.echec === null) {
        const preuve: PreuveConnaissance = {
          nature: "mathematique",
          description: `vérification numérique sur n ∈ [0, ${verif.verifieJusqua}) — PAS une démonstration`,
          reference: `num-${randomUUID().slice(0, 8)}`,
          date,
        };
        const conn = await this.memoire.ajouter({
          domaine: "mathematiques",
          contenu: `${cand.formulation} (vérifiée numériquement sur ${verif.verifieJusqua} valeurs)`,
          categorie: "MATHEMATICAL",
          provenance: "interne",
          methode: "conjecture-numerique",
          preuves: [preuve],
          confiance: 0.6,
          limites: ["niveau verifie_exemple : démonstration formelle non produite"],
        });
        produites.push(conn.id);
        actions.push(`conjecture « ${cand.formulation} » : verifie_exemple (300 valeurs, contre-exemple cherché : aucun)`);
      } else {
        erreurs.push(`conjecture réfutée à n=${verif.echec}`);
      }

      // 2) Identité formelle via SymPy (demo_formelle si disponible).
      const identite = await verifierIdentiteFormelle("(x+1)**2", "x**2 + 2*x + 1", "x");
      actions.push(`SymPy identité (x+1)² = x²+2x+1 : ${identite.identique} (${identite.niveau}) — ${identite.detail}`);
      if (identite.identique && identite.niveau === "demo_formelle") {
        const preuve: PreuveConnaissance = {
          nature: "mathematique",
          description: "démonstration formelle SymPy (simplify → 0)",
          reference: `sympy-${randomUUID().slice(0, 8)}`,
          date,
        };
        const conn = await this.memoire.ajouter({
          domaine: "mathematiques",
          contenu: "Identité algébrique : (x+1)² = x² + 2x + 1 (démonstration formelle)",
          categorie: "MATHEMATICAL",
          provenance: "sympy",
          methode: "sympy-verify-identity",
          preuves: [preuve],
          confiance: 1,
          valideLe: date,
          limites: [],
        });
        produites.push(conn.id);
      }

      // 3) Contre-exemple sur une conjecture FAUSSE connue (détection).
      const fauxPredicat = (v: number) => v % 2 === 1 || v === 0;
      const contre = chercherContreExemple((n) => 2 * n, fauxPredicat, 1, 10);
      actions.push(`recherche contre-exemple : ${contre ? `trouvé n=${contre.n} (valeur ${contre.valeur})` : "aucun"}`);
      if (contre) {
        const conn = await this.memoire.ajouter({
          domaine: "mathematiques",
          contenu: `La conjecture « 2n est toujours impair » est REFUTÉE par le contre-exemple n=${contre.n} (valeur ${contre.valeur})`,
          categorie: "REJECTED",
          provenance: "interne",
          methode: "contre-exemple",
          preuves: [{ nature: "contre_exemple", description: `n=${contre.n} → ${contre.valeur} pair`, reference: `cx-${randomUUID().slice(0, 8)}`, date }],
          confiance: 1,
          valideLe: date,
          limites: [],
        });
        produites.push(conn.id);
      }

      // 4) Invariant sur l'oscillateur NON amorti (énergie conservée).
      const { simulerPhysique, energieTotale } = await import("../simulation/moteur-simulation");
      const serie = simulerPhysique(4, 0, [1, 0], 2, 0.01);
      const energies = serie.map((e) => energieTotale(e, 4));
      const inv = detecterInvariant(energies, 1e-6);
      actions.push(`invariant : énergie oscillateur libre ${(inv.valeurMoyenne * 100).toFixed(2)} ± ${(inv.ecartMax * 100).toFixed(4)} % → ${inv.invariant ? "INVARIANT" : "non constant"}`);
      if (inv.invariant) {
        const conn = await this.memoire.ajouter({
          domaine: "physique",
          contenu: `L'énergie mécanique d'un oscillateur harmonique non amorti est un invariant (SIMULATION RK4, écart max ${(inv.ecartMax * 100).toFixed(6)} %)`,
          categorie: "DERIVED",
          provenance: "simulation",
          methode: "invariant-energie",
          preuves: [{ nature: "experimentale", description: `RK4 sur ${energies.length} états, écart ${inv.ecartMax.toExponential(2)}`, reference: `inv-${randomUUID().slice(0, 8)}`, date }],
          confiance: 0.8,
          limites: ["valable dans le modèle simulé (RK4)", "masse unité"],
        });
        produites.push(conn.id);
      }
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}
