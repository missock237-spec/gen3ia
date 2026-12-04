import "server-only";

/**
 * ENTRAÎNEMENT TEXTE RÉEL — gen3 APPREND de la langue de qualité à partir
 * de Wikipédia FR (Hugging Face, demande propriétaire 2026-12-04) :
 * les articles sont transformés en PAIRES { motif, réponse } honnêtes
 * (le sujet = titre de l'article, la réponse = ses premières phrases
 * RÉELLES — aucune invention), filtrées par qualité et dédupliquées,
 * puis GÉNÉRÉES en module TS consommé par le cortex langagier
 * (corpus-encyclopedie.ts).
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";

export interface PaireApprise {
  motif: string;
  reponse: string;
  theme: string;
}

/** Nettoie un extrait d'article Wikipédia (markdown, refs, espaces). */
function nettoyerExtrait(texte: string): string {
  return texte
    .replace(/={2,}[^=]*={2,}/gu, " ")            // titres de sections
    .replace(/\(\[\[[^\]]*\]\]\)/gu, " ")          // refs markdown renfermées
    .replace(/\[\[[^\]]*\|([^\]]*)\]\]/gu, "$1")   // [[lien|libellé]] → libellé
    .replace(/\[\[([^\]]*)\]\]/gu, "$1")           // [[lien]] → lien
    .replace(/\{\{[^}]*\}\}/gu, " ")               // templates
    .replace(/&[a-z]+;/gu, " ")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/\n+/gu, " ")
    .trim();
}

/** Extrait 1 à 3 phrases propres (≥ 120 chars, ≤ 400 chars). */
function phrasesDeQualite(texte: string): string | null {
  const propre = nettoyerExtrait(texte);
  const phrases = propre.split(/(?<=[.!?])\s+/u).filter((p) => p.length > 40);
  if (phrases.length === 0) return null;
  let sortie = phrases[0]!;
  for (let i = 1; i < Math.min(3, phrases.length); i++) {
    if (sortie.length >= 260) break;
    sortie += ` ${phrases[i]}`;
  }
  if (sortie.length < 120) return null;
  return sortie.slice(0, 400).replace(/[,;:]\s*$/u, "") + (/[.!?]$/u.test(sortie) ? "" : ".");
}

/** Construit les paires apprises depuis wikipedia-fr.jsonl. */
export function construireCorpusEncyclopedie(cheminJsonl: string, maxPaires = 240): {
  paires: PaireApprise[];
  stats: { articles: number; retenus: number; doublons: number; tropCourts: number };
} {
  if (!existsSync(cheminJsonl)) return { paires: [], stats: { articles: 0, retenus: 0, doublons: 0, tropCourts: 0 } };
  const lignes = readFileSync(cheminJsonl, "utf8").split("\n").filter(Boolean);
  const vus = new Set<string>();
  const paires: PaireApprise[] = [];
  let doublons = 0, tropCourts = 0;
  for (const ligne of lignes) {
    if (paires.length >= maxPaires) break;
    let article: { titre: string; texte: string };
    try {
      article = JSON.parse(ligne) as { titre: string; texte: string };
    } catch { continue; }
    const titre = (article.titre ?? "").trim();
    if (!titre || titre.length < 3) { tropCourts += 1; continue; }
    const reponse = phrasesDeQualite(article.texte ?? "");
    if (!reponse) { tropCourts += 1; continue; }
    const cle = titre.toLowerCase();
    if (vus.has(cle)) { doublons += 1; continue; }
    vus.add(cle);
    // Motifs multiples d'un même besoin (comme les autres corpus gen3) :
    // le titre seul + formulations interrogatives naturelles.
    const motif = `${titre.toLowerCase()}|qu'est-ce que ${titre.toLowerCase()}|c'est quoi ${titre.toLowerCase()}|parle-moi de ${titre.toLowerCase()}`;
    paires.push({ motif, reponse, theme: "encyclopedie-wikipedia" });
  }
  return { paires, stats: { articles: lignes.length, retenus: paires.length, doublons, tropCourts } };
}

/** Génère le module TS consommé par le cortex (corpus-encyclopedie.ts). */
export function genererModuleCorpus(
  paires: readonly PaireApprise[],
  cheminSortie: string,
  metriques: { exactitudeScenes?: number; exactitudeObjets?: number; exactitudeSons?: number },
): void {
  const corps = paires
    .map((p) => `  { motif: ${JSON.stringify(p.motif)}, reponse: ${JSON.stringify(p.reponse)}, theme: "encyclopedie-wikipedia" },`)
    .join("\n");
  const metriquesNotes = [
    metriques.exactitudeScenes !== undefined ? ` *  - scènes (Kaggle Intel)   : ${(metriques.exactitudeScenes * 100).toFixed(1)} %` : null,
    metriques.exactitudeObjets !== undefined ? ` *  - objets (CIFAR-10)      : ${(metriques.exactitudeObjets * 100).toFixed(1)} %` : null,
    metriques.exactitudeSons !== undefined ? ` *  - sons familles (ESC-50) : ${(metriques.exactitudeSons * 100).toFixed(1)} %` : null,
  ].filter(Boolean).join("\n");
  writeFileSync(
    cheminSortie,
    `/** CORPUS ENCYCLOPÉDIQUE APPRIS — GÉNÉRÉ par l'entraînement gen3 sur\n`
    + ` *  Wikipédia FR (Hugging Face, ${paires.length} paires). Chaque réponse est\n`
    + ` *  un EXTRAIT RÉEL de l'article correspondant (aucune invention).\n`
    + ` *  Entraînement du même jour — exactitudes des classifieurs gen3 :\n`
    + `${metriquesNotes}\n`
    + ` *  Fichier généré — régénérer par l'entraînement, ne pas éditer à la main. */\n`
    + `import type { PaireLangage } from "./corpus";\n\n`
    + `export const CORPUS_ENCYCLOPEDIE_WIKI: readonly PaireLangage[] = [\n${corps}\n];\n`,
  );
}
