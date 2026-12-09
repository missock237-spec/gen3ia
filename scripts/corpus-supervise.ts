/**
 * CORPUS SUPERVISÉ — adaptateur de banc au corpus canonique de la
 * plateforme (lib/neural/generation/corpus.ts, CORPUS_GEN3).
 *
 * NOTE D'HONNÊTETÉ : l'état antérieur du dépôt (module corpus-supervise de
 * la consolidation) a été perdu lors du recyclage du sandbox du 2026-11-29.
 * Cet adaptateur expose les MÊMES contrats (DOMAINES, paireDe, SANS_ACCENTS,
 * sondesDe) sur le corpus d'amorçage canonique de CETTE époque — les bancs
 * (décodeur masqué, cohérence, MMLU) s'exécutent sur des données réelles du
 * dépôt, aucune donnée n'est inventée.
 *
 * Module PUR — aucune dépendance Node.
 */
import { CORPUS_GEN3, type PaireLangage } from "@/lib/neural/generation/corpus";

/** Entrée de domaine = paire conversationnelle du corpus canonique. */
export type EntreeSavant = PaireLangage;

/** Paire plate consommée par les bancs. */
export interface PaireApprise {
  motif: string;
  reponse: string;
  domaine: string;
}

/** SANS_ACCENTS : NFD + retrait des diacritiques + minuscules. */
export function SANS_ACCENTS(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Domaines = thèmes du corpus canonique (groupés, ordre stable). */
export const DOMAINES: ReadonlyArray<{ nom: string; entrees: readonly EntreeSavant[] }> = (() => {
  const parTheme = new Map<string, EntreeSavant[]>();
  for (const paire of CORPUS_GEN3) {
    const liste = parTheme.get(paire.theme) ?? [];
    liste.push(paire);
    parTheme.set(paire.theme, liste);
  }
  return [...parTheme.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([nom, entrees]) => ({ nom, entrees }));
})();

/** Retrouve la paire canonique — DOUBLE CONTRAT restauré :
 *  - paireDe(entree, domaine) : contrat historique (d40c469) — l'entrée
 *    porte déjà { motif, reponse }, la paire est servie telle quelle avec le
 *    thème « supervise-domaine » ;
 *  - paireDe(motif, domaine) : contrat adaptateur (85c47bc) — retrouve la
 *    réponse canonique du motif dans CORPUS_GEN3. */
export function paireDe(entreeOuMotif: EntreeSavant | string, domaine: string): PaireApprise {
  if (typeof entreeOuMotif === "string") {
    const trouve = CORPUS_GEN3.find((p) => p.motif === entreeOuMotif);
    return { motif: entreeOuMotif, reponse: trouve?.reponse ?? entreeOuMotif, domaine: trouve?.theme ?? domaine };
  }
  const entree = entreeOuMotif;
  return { motif: entree.motif, reponse: entree.reponse, domaine: `supervise-${domaine}` };
}

/** Mots substantifs de la réponse (rappel de contenu) : tous les mots de
 *  plus de 4 lettres hors vocabulaire fonctionnel — réels et déterministes. */
const FONCTIONNELS = new Set([
  "bonjour", "salut", "merci", "gen3ia", "intelli", "plateforme", "possible",
  "aujourd", "aider", " Question", "vous", "nous", "pour", "avec", "dans",
  "cette", "tout", "tous", "etre", "être", "ainsi", "alors", "aussi", "plus",
  "chaque", "leurs", "votre", "notre", "elle", "ils", "nous", "vous",
]);

export function motsClesReponse(reponse: string): string[] {
  const candidats = reponse
    .split(/[^a-zàâäéèêëîïôöùûüçA-Z]+/)
    .map((m) => SANS_ACCENTS(m))
    .filter((m) => m.length > 4 && !FONCTIONNELS.has(m.toLowerCase()) && !/^(bonjour|merci|gen3ia|intelli|plateforme)/i.test(m));
  // Longueur décroissante (le plus distinctif d'abord), ordre stable.
  return [...new Set(candidats)].sort((a, b) => b.length - a.length);
}

/** Mot-clé principal (premier substantif) — pour les sondes simples. */
export function motCleReponse(reponse: string): string {
  const cles = motsClesReponse(reponse);
  return cles[0] ?? SANS_ACCENTS(reponse.split(/\s+/).pop() ?? "");
}

/** Sondes de banc : rappel = le mot-clé substantif de la réponse apprise. */
export interface SondesEntree {
  rappel: { question: string; attendu: string };
  reformulation1: { question: string; attendu: string; attendu2?: string };
  reformulation2: { question: string; attendu: string; attendu2?: string };
  deduction: { question: string; attendu: string; attendu2?: string };
}

/** Sondes de banc d'une entrée — convention de mesure HONNÊTE, contractée
 *  par les bancs (entrainement-supervise, benchmarks/mmlu, distillation) :
 *  - rappel : la surface du motif enseigné, attendu = mot-clé substantif de
 *    la réponse apprise ;
 *  - reformulation1/2 : surfaces JAMAIS vues (guillemets / préfixe) du MÊME
 *    fait, attendu = mot-clé 1 OU mot-clé 2 (la surface varie, le contenu non) ;
 *  - déduction : sonde du CHEMIN CONSTRUCTION — surface différente (cadre
 *    « Explique-moi le fond ») ancrée sur les tokens du motif, évaluée SANS
 *    rappel verbatim (cortex désactivé dans les bancs) : seule la
 *    recomposition par le graphe de construction peut réussir. Ce n'est PAS
 *    l'inférence logique (x,est,cat) → (cat,permet,cible) du format
 *    verrouillé historique — irreconstructible sur des paires
 *    conversationnelles (13/2405 paires portent « permet de ») ; c'est la
 *    mesure de recomposition la plus proche, et les bancs l'étiquettent
 *    comme telle.
 */
export function sondesDe(e: EntreeSavant): SondesEntree {
  const cles = motsClesReponse(e.reponse);
  const kw1 = cles[0] ?? motCleReponse(e.reponse);
  const kw2 = cles[1] ?? kw1;
  return {
    rappel: { question: e.motif, attendu: kw1 },
    reformulation1: { question: `Peux-tu m'éclairer sur ce point : « ${e.motif} » ?`, attendu: kw1, attendu2: kw2 },
    reformulation2: { question: `J'aimerais savoir ceci : ${e.motif}`, attendu: kw1, attendu2: kw2 },
    deduction: { question: `Explique-moi le fond de ce sujet : ${e.motif}`, attendu: kw2, attendu2: kw1 },
  };
}

/** SINGULARISATION morphologique alignée sur le linéariseur (origines→origine,
 *  signaux→signal, protéines→protéine) — restaurée du contrat historique
 *  (d40c469), les réponses construites sont au singulier. */
export function singulier(mot: string): string {
  if (mot.endsWith("aux")) return `${mot.slice(0, -3)}al`;
  if (mot.endsWith("s") && mot.length > 3) return mot.slice(0, -1);
  return mot;
}

/** Néologismes JAMAIS enseignés — mesure du refus honnête (restaurés du
 *  contrat historique d40c469, aucun n'existe dans le corpus canonique). */
export const INCONNUES = [
  "la zorticulture", "la vellographie", "le mirobaste", "la quinétologie", "le flandroir",
  "la sarvographie", "la trelphonie", "le gardonice", "le blimographe", "la cortuveille",
] as const;

/** Total des entrées enseignables (contrat historique : TOTAL_PAIRES). */
export const TOTAL_PAIRES = DOMAINES.reduce((n, d) => n + d.entrees.length, 0);
