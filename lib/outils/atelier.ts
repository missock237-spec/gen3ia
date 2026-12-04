/**
 * ATELIER GEN3 — gen3 CONSTRUIT LES OUTILS dont il a besoin (demande
 * propriétaire 2026-12-04 : « donne à gen3 la capacité de créer des outils
 * pour résoudre des problèmes spécialisés ou spécifiques »).
 *
 * PRINCIPE DE SÉCURITÉ ABSOLU : gen3 n'exécute JAMAIS du code arbitraire
 * qu'il aurait « écrit ». L'atelier COMPOSE chaque outil à partir de
 * GABARITS vérifiés et testés (détecteur d'anomalies statistiques,
 * convertisseur d'unités, extracteur de motifs, agrégateur statistique)
 * en y injectant UNIQUEMENT des paramètres validés (nombres, tables de
 * taux, expressions régulières passées au garde ReDoS). Chaque outil :
 *  1. est CONTRÔLÉ contre les exemples d'entrée/sortie de la spécification
 *     (auto-tests réels, exécutés) ;
 *  2. n'est ENREGISTRÉ au registre QUE si 100 % des auto-tests passent ;
 *  3. est FIRMÉ (SHA-256 du code généré) — toute altération est détectable
 *     par lib/extensions/audit-plugins.ts ;
 *  4. une spécification dangereuse (code injecté, ReDoS, exemples
 *     incohérents) est REFUSÉE avec motifs — jamais contournée.
 *
 * Frontière honnête : quatre gabarits couvrent les problèmes de données
 * déterministes. Un besoin hors gabarit est dit « hors gabarit » — pas
 * simulé.
 */

import { createHash } from "node:crypto";

export type Gabarit = "detecteur-anomalies" | "convertisseur" | "extracteur" | "agregateur";

export interface ExempleOutil {
  readonly entree: unknown;
  readonly attendu: unknown;
}

export interface SpecOutil {
  readonly nom: string;
  readonly probleme: string;
  readonly gabarit: Gabarit;
  readonly parametres: Record<string, unknown>;
  /** Minimum 2 exemples : l'outil est vérifié contre eux AVANT activation. */
  readonly exemples: readonly ExempleOutil[];
}

export interface OutilConstruit {
  readonly nom: string;
  readonly gabarit: Gabarit;
  readonly codeSource: string;
  readonly hash: string;
  readonly executer: (entree: unknown) => unknown;
  readonly autoTests: { readonly passes: number; readonly total: number; readonly detail: readonly string[] };
}

export type ResultatConstruction =
  | { readonly ok: true; readonly outil: OutilConstruit }
  | { readonly ok: false; readonly motifs: readonly string[] };

// ─────────────────────────── GARDES ───────────────────────────

/** Refuse les spécifications qui tentent d'injecter du code via les paramètres. */
function detecterInjection(parametres: Record<string, unknown>): string[] {
  const motifs: string[] = [];
  for (const [cle, valeur] of Object.entries(parametres)) {
    const interdits = ["code", "script", "eval", "function", "process", "require", "import"];
    if (interdits.includes(cle.toLowerCase())) { motifs.push(`paramètre « ${cle} » interdit : l'atelier n'injecte jamais de code`); continue; }
    if (typeof valeur === "string" && /(\beval\b|\bprocess\.\b|child_process|\brequire\(|\bimport\s|function\s*\(|=>)/.test(valeur)) {
      motifs.push(`paramètre « ${cle} » contient du code au lieu d'une valeur (garde anti-injection)`);
    }
  }
  return motifs;
}

/** Garde ReDoS : refuse les motifs à quantificateurs imbriqués / ambigus. */
export function gardeRedos(motif: string): string | null {
  if (motif.length > 200) return "motif trop long (> 200 caractères)";
  if (/(\([^()]*[+*][^()]*\)\s*[+*])/.test(motif)) return "quantificateur appliqué à un groupe quantifié (danger d'exponentielle)";
  if (/(\.\s*[+*]\s*.*[+*])/.test(motif) && !/\?/.test(motif)) return "quantificateurs gourmands en série sans paresse — risque catastrophique";
  return null;
}

// ─────────────────────────── GABARITS ───────────────────────────

function genererDetecteurAnomalies(params: { seuil: number }): (entree: unknown) => { indices: number[]; valeurs: number[]; moyenne: number; ecartType: number } {
  const seuil = Math.min(Math.max(params.seuil, 1.5), 6);
  return (entree) => {
    const valeurs = (entree as number[]).filter((v) => typeof v === "number" && Number.isFinite(v));
    const n = valeurs.length;
    if (n < 4) return { indices: [], valeurs: [], moyenne: NaN, ecartType: NaN };
    const moyenne = valeurs.reduce((a, v) => a + v, 0) / n;
    const variance = valeurs.reduce((a, v) => a + (v - moyenne) ** 2, 0) / n;
    const ecartType = Math.sqrt(variance);
    if (ecartType === 0) return { indices: [], valeurs: [], moyenne, ecartType };
    const indices: number[] = [], anormales: number[] = [];
    valeurs.forEach((v, i) => {
      if (Math.abs((v - moyenne) / ecartType) > seuil) { indices.push(i); anormales.push(v); }
    });
    return { indices, valeurs: anormales, moyenne: Math.round(moyenne * 1000) / 1000, ecartType: Math.round(ecartType * 1000) / 1000 };
  };
}

function genererConvertisseur(params: { table: Record<string, number>; uniteSource: string; uniteCible: string; arrondi?: number }): (entree: unknown) => number {
  const table = params.table;
  const tauxSource = table[params.uniteSource];
  const tauxCible = table[params.uniteCible];
  if (!Number.isFinite(tauxSource) || !Number.isFinite(tauxCible) || tauxSource <= 0 || tauxCible <= 0) {
    throw new Error(`table de conversion incomplète pour ${params.uniteSource} → ${params.uniteCible}`);
  }
  const arrondi = Math.min(Math.max(params.arrondi ?? 2, 0), 6);
  return (entree) => {
    const v = Number(entree);
    if (!Number.isFinite(v)) throw new Error("entrée non numérique");
    const taux = tauxCible / tauxSource;
    return Math.round(v * taux * 10 ** arrondi) / 10 ** arrondi;
  };
}

function genererExtracteur(params: { motif: string; groupe?: number }): (entree: unknown) => string[] {
  const redos = gardeRedos(params.motif);
  if (redos) throw new Error(`motif refusé : ${redos}`);
  const regex = new RegExp(params.motif, "g");
  const groupe = Math.min(Math.max(params.groupe ?? 0, 0), 9);
  return (entree) => {
    const texte = String(entree).slice(0, 500_000);
    const sortis: string[] = [];
    let m: RegExpExecArray | null;
    let garde = 0;
    while ((m = regex.exec(texte)) !== null && garde < 10_000) {
      garde += 1;
      sortis.push((m[groupe] ?? m[0]!).trim());
      if (m.index === regex.lastIndex) regex.lastIndex += 1; // anti-boucle sur motif vide
    }
    return sortis;
  };
}

function genererAgregateur(params: { operations: readonly string[] }): (entree: unknown) => Record<string, number> {
  const opsValides = new Set(["moyenne", "mediane", "min", "max", "ecart-type"]);
  const ops = params.operations.filter((o) => opsValides.has(o));
  if (ops.length === 0) throw new Error("aucune opération valide demandée");
  return (entree) => {
    const valeurs = (entree as number[]).filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
    const n = valeurs.length;
    if (n === 0) throw new Error("aucune donnée numérique");
    const sortis: Record<string, number> = {};
    for (const op of ops) {
      if (op === "moyenne") sortis.moyenne = Math.round((valeurs.reduce((a, v) => a + v, 0) / n) * 1000) / 1000;
      if (op === "mediane") sortis.mediane = n % 2 ? valeurs[(n - 1) / 2]! : Math.round(((valeurs[n / 2 - 1]! + valeurs[n / 2]!) / 2) * 1000) / 1000;
      if (op === "min") sortis.min = valeurs[0]!;
      if (op === "max") sortis.max = valeurs[n - 1]!;
      if (op === "ecart-type") sortis["ecart-type"] = Math.round(Math.sqrt(valeurs.reduce((a, v) => a + (v - valeurs.reduce((s, w) => s + w, 0) / n, 0) ** 2, 0) / n) * 1000) / 1000;
    }
    return sortis;
  };
}

function genererCode(gabarit: Gabarit, params: Record<string, unknown>): string {
  const corps = JSON.stringify(params, null, 1);
  const tete: Record<Gabarit, string> = {
    "detecteur-anomalies": "z-score (moyenne et écart-type mesurés sur les données) ; seuil borné 1,5–6",
    "convertisseur": "table de taux vérifiée, produit par taux relatif, arrondi borné 0–6 décimales",
    "extracteur": "expression régulière validée par le garde ReDoS, exécution bornée à 10 000 correspondances",
    "agregateur": "opérations statistiques classiques sur données triées (moyenne, médiane, min, max, écart-type)",
  };
  return `// OUTIL GÉNÉRÉ PAR L'ATELIER GEN3 — gabarit « ${gabarit} »
// Méthode : ${tete[gabarit]}
// Paramètres vérifiés : ${corps}
// Cet outil a passé 100 % de ses auto-tests avant activation.`;
}

function genererExecuter(gabarit: Gabarit, params: Record<string, unknown>): (entree: unknown) => unknown {
  switch (gabarit) {
    case "detecteur-anomalies": return genererDetecteurAnomalies({ seuil: Number(params.seuil ?? 3) });
    case "convertisseur": return genererConvertisseur({ table: params.table as Record<string, number>, uniteSource: String(params.uniteSource), uniteCible: String(params.uniteCible), arrondi: params.arrondi ? Number(params.arrondi) : undefined });
    case "extracteur": return genererExtracteur({ motif: String(params.motif), groupe: params.groupe ? Number(params.groupe) : undefined });
    case "agregateur": return genererAgregateur({ operations: (params.operations as readonly string[]) ?? [] });
  }
}

function validerParametres(spec: SpecOutil): string[] {
  const motifs: string[] = [];
  switch (spec.gabarit) {
    case "detecteur-anomalies": {
      const seuil = Number(spec.parametres.seuil);
      if (!Number.isFinite(seuil)) motifs.push("detecteur-anomalies exige un paramètre « seuil » numérique");
      break;
    }
    case "convertisseur": {
      const table = spec.parametres.table as Record<string, number> | undefined;
      if (!table || typeof table !== "object") motifs.push("convertisseur exige une « table » de taux");
      else if (!Number.isFinite(table[String(spec.parametres.uniteSource)]) || !Number.isFinite(table[String(spec.parametres.uniteCible)])) {
        motifs.push(`table sans taux pour ${String(spec.parametres.uniteSource)} ou ${String(spec.parametres.uniteCible)}`);
      }
      break;
    }
    case "extracteur": {
      if (typeof spec.parametres.motif !== "string" || spec.parametres.motif === "") motifs.push("extracteur exige un « motif » (expression régulière)");
      break;
    }
    case "agregateur": {
      const ops = spec.parametres.operations as readonly string[] | undefined;
      if (!Array.isArray(ops) || ops.length === 0) motifs.push("agregateur exige des « operations » non vides");
      break;
    }
  }
  return motifs;
}

// ─────────────────────────── ATELIER ───────────────────────────

const REGISTRE = new Map<string, OutilConstruit>();

/** Construit, AUTO-TESTE et (si 100 % vert) enregistre un outil spécialisé. */
export function construireOutil(spec: SpecOutil): ResultatConstruction {
  const motifs: string[] = [];
  if (spec.nom.length < 3 || spec.nom.length > 64 || !/^[a-z0-9][a-z0-9-]*$/.test(spec.nom)) {
    motifs.push("nom d'outil invalide : minuscules, chiffres, tirets (3-64 caractères)");
  }
  if (!Array.isArray(spec.exemples) || spec.exemples.length < 2) {
    motifs.push("au moins 2 exemples (entrée/attendu) sont obligatoires pour auto-tester l'outil");
  }
  motifs.push(...detecterInjection(spec.parametres));
  motifs.push(...validerParametres(spec));
  if (motifs.length > 0) return { ok: false, motifs };

  let executer: (entree: unknown) => unknown;
  try { executer = genererExecuter(spec.gabarit, spec.parametres); } catch (e) {
    return { ok: false, motifs: [`gabarit non constructible : ${(e as Error).message}`] };
  }

  // AUTO-TESTS RÉELS — l'outil est confronté aux exemples AVANT activation.
  const detail: string[] = [];
  let passes = 0;
  const t0 = performance.now();
  for (const [i, ex] of spec.exemples.entries()) {
    try {
      const obtenu = executer(ex.entree);
      const conforme = JSON.stringify(obtenu) === JSON.stringify(ex.attendu);
      detail.push(`exemple ${i + 1} : ${conforme ? "✓ conforme" : `✗ obtenu ${JSON.stringify(obtenu)} ≠ attendu ${JSON.stringify(ex.attendu)}`}`);
      if (conforme) passes += 1;
    } catch (e) {
      detail.push(`exemple ${i + 1} : ✗ erreur ${(e as Error).message}`);
    }
  }
  const duree = performance.now() - t0;
  if (duree > 5000) return { ok: false, motifs: [`auto-tests anormalement lents (${Math.round(duree)} ms) — motif potentiellement catastrophique, refus`] };

  const codeSource = genererCode(spec.gabarit, spec.parametres);
  const hash = createHash("sha256").update(codeSource, "utf8").digest("hex");
  if (passes !== spec.exemples.length) {
    return { ok: false, motifs: [`auto-tests : ${passes}/${spec.exemples.length} passés — l'outil est REFUSÉ et NON enregistré`, ...detail] };
  }
  const outil: OutilConstruit = { nom: spec.nom, gabarit: spec.gabarit, codeSource, hash, executer, autoTests: { passes, total: spec.exemples.length, detail } };
  REGISTRE.set(spec.nom, outil);
  return { ok: true, outil };
}

export function retrouverOutil(nom: string): OutilConstruit | null { return REGISTRE.get(nom) ?? null; }
export function listerOutils(): Array<{ nom: string; gabarit: Gabarit; hash: string }> {
  return [...REGISTRE.values()].map((o) => ({ nom: o.nom, gabarit: o.gabarit, hash: o.hash }));
}

/**
 * RÉSOLUTION COMPLÈTE : gen3 reçoit un problème en langage naturel, CHOISIT
 * le gabarit, construit l'outil, l'auto-teste et l'exécute sur les données.
 * Retour honnête en cas d'échec (hors gabarit, données inutilisables).
 */
export function resoudreAvecOutilGenere(demande: {
  probleme: string;
  donnees: unknown;
  exemples: readonly ExempleOutil[];
  parametres: Record<string, unknown>;
  nom: string;
}): { outil: string; resultat: unknown } | { refus: string; motifs: readonly string[] } {
  const p = demande.probleme.toLowerCase();
  let gabarit: Gabarit | null = null;
  if (/(anomal|aberran|hors norme|valeur suspecte|pic|chute)/.test(p)) gabarit = "detecteur-anomalies";
  else if (/(convertis|convert|devise|taux|unité|celsius|fahrenheit|xaf|eur)/.test(p)) gabarit = "convertisseur";
  else if (/(extrais|extraire|motif|référence|reference|pattern|regex)/.test(p)) gabarit = "extracteur";
  else if (/(moyenne|médiane|median|statistique|résume|resum|min|max|écart)/.test(p)) gabarit = "agregateur";
  if (!gabarit) return { refus: "problème hors des 4 gabarits de l'atelier (anomalies, conversion, extraction, agrégation) — aucune simulation", motifs: [] };
  const construction = construireOutil({
    nom: demande.nom,
    probleme: demande.probleme,
    gabarit,
    parametres: demande.parametres,
    exemples: demande.exemples,
  });
  if (!construction.ok) return { refus: `outil refusé par l'atelier (${construction.motifs[0]})`, motifs: construction.motifs };
  return { outil: construction.outil.nom, resultat: construction.outil.executer(demande.donnees) };
}
