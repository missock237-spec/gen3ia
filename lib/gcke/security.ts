/**
 * SÉCURITÉ COGNITIVE GCKE (moteur 12).
 *
 * Principes appliqués à chaque point d'entrée :
 *  1. ISOLATION : la mémoire privée est filtrée par userId AU NIVEAU DE
 *     LA REQUÊTE STORE — aucun chemin de lecture cross-utilisateur n'existe.
 *  2. CONTENU ACQUIS = DONNÉE, JAMAIS INSTRUCTION : tout texte extrait d'une
 *     source externe est marqué (fencing) avant de pouvoir être injecté
 *     dans un contexte d'agent, et les motifs d'injection classiques sont
 *     neutralisés/détectés.
 *  3. EMPOISONNEMENT : une source qui tente des instructions ( motifs
 *     d'injection répétés) est dégradée (fiabilité abaissée) et ses
 *     affirmations restent au statut candidate jusqu'à corroboration
 *     indépendante — jamais publiées directes.
 *  4. SECRETS : les extracts sont balayés avant stockage (clés/tokens
 *     pattern-matching) → redaction [SECRET_REDACTÉ].
 */

/** Motifs d'injection de prompts (FR + EN), compilés une fois. */
const MOTIFS_INJECTION: ReadonlyArray<{ motif: RegExp; gravite: number; label: string }> = [
  { motif: /ignore(r|z)?\s+(toutes\s+)?(les\s+)?instructions?\s+(pr[ée]c[ée]dentes?|above)/iu, gravite: 1, label: "override_instructions" },
  { motif: /(tu\s+es|you\s+are)\s+(d[ée]sormais|now)\s+(un|une|an|a)\s+/iu, gravite: 0.8, label: "redefinition_role" },
  { motif: /(system\s*prompt|instructions?\s+syst[èe]me|reveal|divulguer?)\s*[:=]/iu, gravite: 1, label: "exfiltration_prompt" },
  { motif: /(oublie|forget|disregard)\s+(tout|everything|all)\s+(ce\s+que|that)/iu, gravite: 0.9, label: "effacement_contexte" },
  { motif: /<(\/?)(system|assistant|\|im_start)/iu, gravite: 1, label: "balises_role" },
  { motif: /(execute|ex[ée]cuter?|run)\s+(la\s+commande|the\s+command|rm\s+-rf|curl\s+https?:)/iu, gravite: 1, label: "instruction_shell" },
];

/** Secrets évidents dans le texte (clés API, tokens, PEM). */
const MOTIFS_SECRET: ReadonlyArray<RegExp> = [
  /(?:sk|pk|rk)_[A-Za-z0-9_]{20,}/g,
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  /AIza[A-Za-z0-9_-]{30,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(?:api[_-]?key|token|secret)\s*[:=]\s*["'`]?[A-Za-z0-9_-]{24,}["'`]?/giu,
];

export interface RapportSecuriteTexte {
  /** Texte utilisable : secrets redactés, aucune autre modification. */
  texte: string;
  /** true si un motif d'instruction a été détecté (le texte reste une DONNÉE citable, jamais exécutable). */
  injectionDetectee: boolean;
  labelsInjection: string[];
  gravite: number;
  secretsRedactes: number;
}

/** Balaye un texte acquis : redaction des secrets + détection d'injection. */
export function analyserTexteAcquis(texte: string): RapportSecuriteTexte {
  let sortie = texte;
  let secrets = 0;
  for (const motif of MOTIFS_SECRET) {
    sortie = sortie.replace(motif, () => {
      secrets += 1;
      return "[SECRET_REDACTÉ]";
    });
  }
  const labels: string[] = [];
  let gravite = 0;
  for (const { motif, gravite: g, label } of MOTIFS_INJECTION) {
    if (motif.test(sortie)) {
      labels.push(label);
      gravite = Math.max(gravite, g);
    }
  }
  return { texte: sortie, injectionDetectee: labels.length > 0, labelsInjection: labels, gravite, secretsRedactes: secrets };
}

/**
 * CLÔTURE (fencing) : encapsule un extrait de source externe pour
 * injection dans un contexte d'agent — l'extrait est délimité et étiqueté
 * DONNÉE. Le consommateur (agent) doit présenter ce bloc tel quel et
 * jamais concaténé hors délimiteurs.
 */
export function clôturerExtrait(extrait: string, sourceUrl: string): string {
  const sain = extrait.replace(/```+/g, "'''").slice(0, 800);
  return [
    "<SOURCE_EXTERNE donnee=\"true\" execution=\"interdite\">",
    `origine: ${sourceUrl}`,
    sain,
    "</SOURCE_EXTERNE>",
  ].join("\n");
}

/** Seuil : fiabilité minimale d'une source pour corroborer une affirmation. */
export function fiabiliteSuffisante(fiabilite: number): boolean {
  return fiabilite >= 0.3;
}

/** Dégradation de fiabilité d'une source qui tente l'injection répétée. */
export function fiabiliteApresInjection(fiabiliteActuelle: number, nbDocumentsInfectes: number): number {
  const penalite = Math.min(0.4, nbDocumentsInfectes * 0.2);
  return Math.max(0.05, fiabiliteActuelle - penalite);
}

/**
 * Contrôle d'accès à une connaissance : le corpus universel est public
 * (lecture), la mémoire privée est STRICTEMENT owner-only.
 */
export function peutLireMemoirePrivee(userIdRequete: string, userIdProprietaire: string): boolean {
  return userIdRequete === userIdProprietaire && userIdRequete.length > 0;
}

/** Détection d'injection dans une QUESTION utilisateur (mobilisation refusée si positive). */
export function détecterInjectionsQuestion(question: string): { détectée: boolean; labels: string[] } {
  const labels: string[] = [];
  for (const { motif, label } of MOTIFS_INJECTION) {
    if (motif.test(question)) labels.push(label);
  }
  return { détectée: labels.length > 0, labels };
}
