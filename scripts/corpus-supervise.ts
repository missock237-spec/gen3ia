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

/** Retrouve la paire canonique d'un motif (ou retourne le motif tel quel). */
export function paireDe(motif: string, domaine: string): PaireApprise {
  const trouve = CORPUS_GEN3.find((p) => p.motif === motif);
  return { motif, reponse: trouve?.reponse ?? motif, domaine: trouve?.theme ?? domaine };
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
export function sondesDe(e: EntreeSavant): {
  rappel: { question: string; attendu: string };
} {
  return {
    rappel: {
      question: e.motif,
      attendu: motCleReponse(e.reponse),
    },
  };
}
