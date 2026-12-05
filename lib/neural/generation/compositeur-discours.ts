/**
 * COMPOSITEUR DE DISCOURS (audit 2026-12-05 — texte de qualité AU-DELÀ
 * DU VERBATIM).
 *
 * Le cortex langagier répond par UNE paire (verbatim du corpus). Quand
 * plusieurs paires candidates rappellent le même sujet, ce compositeur
 * TISSE un discours structuré (intro / développement / exemple /
 * conclusion) à partir des TOP-K sources — sans AUCUNE invention : chaque
 * phrase du corps provient littéralement d'une source, réordonnée,
 * reliée, tronquée ; les quasi-doublons sont fusionnés (trigrammes).
 *
 * AUTO-CONTENU (zéro import) : language.ts peut l'appeler sans créer de
 * cycle (analyser-semantique → language). Le typage fin de la question
 * est fait ici par heuristique locale, déterministe.
 */

/** Une source candidate (paire rappelée par le cortex, déjà scorée). */
export interface SourceDiscours {
  motif: string;
  reponse: string;
  theme: string;
  /** Score de rappel du cortex (ordre décroissant assumé côté appelant). */
  score?: number;
}

/** Discours composé (provenance honnête, distingué du verbatim). */
export interface DiscoursCompose {
  texte: string;
  /** Nombre de sources réellement tissées dans le corps. */
  sourcesUtilisees: number;
  /** Motif de la source dominante (traçabilité, tronqué). */
  cleSourceDominante?: string;
  /** Toujours true — distingue du verbatim du cortex. */
  compose: true;
}

/** Découpe en phrases informatives (≥ 25 caractères, méta-préfixes retirés). */
function phrasesDe(texte: string): string[] {
  return texte
    .replace(/^[\s>*-]+/u, "")
    .split(/(?<=[.!?])\s+/u)
    .map((p) => p.trim())
    .filter((p) => p.length >= 25);
}

/** Similarité trigramme LOCALE (version minimale, indépendante). */
function similarite(a: string, b: string): number {
  const norme = (s: string) =>
    s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/gu, " ").trim();
  const x = `  ${norme(a)}  `;
  const y = `  ${norme(b)}  `;
  if (x.length < 5 || y.length < 5) return 0;
  const grams = new Set<string>();
  for (let i = 0; i < x.length - 2; i++) grams.add(x.slice(i, i + 3));
  let communs = 0;
  for (let i = 0; i < y.length - 2; i++) if (grams.has(y.slice(i, i + 3))) communs += 1;
  return (2 * communs) / (x.length - 2 + y.length - 2);
}

/** Connectives de développement (rotation déterministe). */
const CONNECTIVES_DISCOURS = ["D'abord", "Ensuite", "Par ailleurs", "En outre"];

/** Type de question par heuristique locale (aucun import — pas de cycle). */
function typeQuestion(
  question: string,
): "definition" | "cause" | "procedure" | "enumeration" | "general" {
  const q = question.toLowerCase();
  if (/^pourquoi\b|\braison\b/.test(q)) return "cause";
  if (/^comment\b|\bétapes?\b/.test(q)) return "procedure";
  if (/^(liste|énumère|cite|quels|quelles)\b/.test(q)) return "enumeration";
  if (/^(qu'est-ce|qu'est ce|définis|definis|explique)\b/.test(q)) return "definition";
  return "general";
}

/**
 * Compose un DISCOURS structuré à partir des top-K sources rappelées.
 * Déterministe, sans invention : refus honnête (null) sans source
 * exploitable — le verbatim du cortex reprend alors la main.
 */
export function composerDiscours(entree: {
  question: string;
  sources: readonly SourceDiscours[];
}): DiscoursCompose | null {
  const brutes = entree.sources
    .map((s) => ({ ...s, reponse: s.reponse.trim() }))
    .filter((s) => s.reponse.length >= 20);
  if (brutes.length === 0) return null;

  // Fusion des quasi-doublons (similarité ≥ 0,82) : la première de chaque
  // grappe gagne (les sources arrivent triées par score décroissant).
  const sources: Array<SourceDiscours & { phrases: string[] }> = [];
  for (const candidate of brutes) {
    if (sources.some((s) => similarite(s.reponse, candidate.reponse) >= 0.82)) continue;
    const phrases = phrasesDe(candidate.reponse).slice(0, 3);
    if (phrases.length === 0) continue;
    sources.push({ ...candidate, phrases });
  }
  if (sources.length === 0) return null;

  const type = typeQuestion(entree.question);
  const sujet =
    entree.question
      .replace(
        /^(qu'est-ce que|qu'est ce que|pourquoi|comment|explique[- ]?moi|définis|definis|explique)\s*/i,
        "",
      )
      .replace(/[?.!]+$/u, "")
      .trim()
      .slice(0, 120) || "ce sujet";

  // INTRO : cadrage honnête selon le type de question.
  const intro =
    type === "cause"
      ? `Voici ce que la mémoire de gen3 établit sur les raisons de « ${sujet} ».`
      : type === "procedure"
        ? `Voici la marche à suivre pour « ${sujet} », d'après les éléments connus de gen3.`
        : type === "enumeration"
          ? `Voici les éléments connus sur « ${sujet} », rassemblés depuis plusieurs rappels.`
          : `Voici ce que la mémoire de gen3 établit sur « ${sujet} ».`;

  // DÉVELOPPEMENT : une idée par source, phrases réordonnées et reliées —
  // jamais collées verbatim bout à bout (connective + élagage des répétitions
  // par similarité trigramme).
  const vues = new Set<string>();
  const similaritesRetenues: string[] = [];
  const ideas: string[] = [];
  for (const [i, source] of sources.entries()) {
    const phrase = source.phrases.find((p) => {
      const cle = p.slice(0, 60).toLowerCase();
      if (vues.has(cle)) return false;
      // Une phrase proche d'une déjà retenue est élaguée (pas de répétition).
      return !similaritesRetenues.some((v) => similarite(v, p) >= 0.72);
    });
    if (!phrase) continue;
    vues.add(phrase.slice(0, 60).toLowerCase());
    similaritesRetenues.push(phrase);
    ideas.push(
      `${CONNECTIVES_DISCOURS[i % CONNECTIVES_DISCOURS.length]}, ${
        phrase.charAt(0).toLowerCase() + phrase.slice(1)
      }`,
    );
    if (ideas.length >= 3) break;
  }
  if (ideas.length === 0) return null;

  // EXEMPLE : une phrase concrète (chiffre) hors des idées retenues.
  const exemple = sources
    .flatMap((s) => s.phrases)
    .find(
      (p) =>
        /\d/.test(p) &&
        !similaritesRetenues.some((v) => similarite(v, p) >= 0.72),
    );
  const paragrapheExemple = exemple
    ? `\n\nConcrètement : ${exemple.charAt(0).toLowerCase() + exemple.slice(1)}`
    : "";

  // CONCLUSION : resserre sur la source dominante (phrase la plus courte).
  const dominante = sources[0]!;
  const resserre = dominante.phrases.slice().sort((a, b) => a.length - b.length)[0]!;
  const conclusion = `En somme : ${resserre.charAt(0).toLowerCase() + resserre.slice(1)}`;

  const texte = [intro, ideas.join(" "), paragrapheExemple, conclusion]
    .filter(Boolean)
    .join("\n\n");

  return {
    texte,
    sourcesUtilisees: ideas.length,
    cleSourceDominante: dominante.motif.slice(0, 80),
    compose: true,
  };
}
