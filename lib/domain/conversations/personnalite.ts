import "server-only";

import { z } from "zod";

import { adminDb } from "@/lib/firebase/admin";

/**
 * PERSONNALITÉ DE GEN3 (défaut + personnalisation par utilisateur).
 *
 * La personnalité PAR DÉFAUT est un caractère complet et déterministe :
 * même personnalité pour tous les utilisateurs tant qu'ils n'ont rien
 * personnalisé. La personnalisation PAR UTILISATEUR est un override PARTIEL
 * (seuls les champs choisis remplacent le défaut — les nouveaux champs de
 * défauts se propagent toujours), stocké isolément par utilisateur dans
 * Firestore `userSettings/{uid}` (champ `personnalite`, même collection que
 * les autres préférences — isolation garantie par le document par uid).
 *
 * Le rendu `sectionPersonnalite` est DÉTERMINISTE (aucun appel externe) :
 * la même personnalité produit exactement la même directive système.
 * Les règles de plateforme (honnêteté anti-hallucination it.154, formats,
 * médias réels) prévalent TOUJOURS en dernier — la personnalité ne peut pas
 * les relâcher, elle ne règle que le TON, la LONGUEUR et l'ADRESSE.
 */

/** Collection des préférences utilisateur (identique à settings/preferences). */
const COLLECTION = "userSettings";

/** Tons disponibles — « equilibre » est la personnalité par défaut. */
export const TONS_PERSONNALITE = ["equilibre", "chaleureux", "concis", "enthousiaste", "professionnel", "humoristique"] as const;

/** Longueurs de réponse disponibles. */
export const LONGUEURS_PERSONNALITE = ["equilibre", "tres-concis", "detaile", "tres-detaile"] as const;

/** La personnalité EFFECTIVE complète (défaut fusionné avec l'override). */
export interface PersonnaliteGen3 {
  /** Nom sous lequel l'assistant se présente. */
  nomAssistant: string;
  /** Ton général des réponses. */
  ton: (typeof TONS_PERSONNALITE)[number];
  /** Densité d'information souhaitée. */
  longueur: (typeof LONGUEURS_PERSONNALITE)[number];
  /** Émojis discrets autorisés dans les réponses conversationnelles. */
  emoji: boolean;
  /** Surnom par lequel l'assistant adresse l'utilisateur (optionnel). */
  surnomUtilisateur?: string;
  /** Instructions personnelles libres (priorité sur le ton, jamais sur l'honnêteté). */
  instructionsPersonnalisees?: string;
}

/** Override PARTIEL fourni par l'utilisateur (strict : champs inconnus rejetés). */
export const PersonnaliteOverrideSchema = z
  .object({
    nomAssistant: z.string().trim().min(1).max(40).optional(),
    ton: z.enum(TONS_PERSONNALITE).optional(),
    longueur: z.enum(LONGUEURS_PERSONNALITE).optional(),
    emoji: z.boolean().optional(),
    surnomUtilisateur: z.string().trim().min(2).max(40).optional(),
    instructionsPersonnalisees: z.string().trim().max(2000).optional(),
  })
  .strict();

export type PersonnaliteOverride = z.infer<typeof PersonnaliteOverrideSchema>;

/** La personnalité PAR DÉFAUT de gen3 — le caractère complet, hors personnalisation. */
export const PERSONNALITE_GEN3_DEFAUT: PersonnaliteGen3 = {
  nomAssistant: "Gen3",
  ton: "equilibre",
  longueur: "equilibre",
  emoji: true,
} as const;

/** Fusion déterministe : l'override partiel remplace, le défaut comble le reste. */
export function fusionnerPersonnalite(override?: Partial<PersonnaliteOverride> | null): PersonnaliteGen3 {
  const o = override ?? {};
  const fusionnee: PersonnaliteGen3 = {
    nomAssistant: o.nomAssistant?.trim() || PERSONNALITE_GEN3_DEFAUT.nomAssistant,
    ton: o.ton ?? PERSONNALITE_GEN3_DEFAUT.ton,
    longueur: o.longueur ?? PERSONNALITE_GEN3_DEFAUT.longueur,
    emoji: o.emoji ?? PERSONNALITE_GEN3_DEFAUT.emoji,
  };
  if (o.surnomUtilisateur && o.surnomUtilisateur.trim().length >= 2) fusionnee.surnomUtilisateur = o.surnomUtilisateur.trim();
  if (o.instructionsPersonnalisees && o.instructionsPersonnalisees.trim().length > 0)
    fusionnee.instructionsPersonnalisees = o.instructionsPersonnalisees.trim().slice(0, 2000);
  return fusionnee;
}

/**
 * Extraction sûre du champ `personnalite` d'un document Firestore : absent →
 * défaut ; partiel valide → fusion ; partiel invalide (données corrompues ou
 * ancien format) → défaut SANS erreur (la conversation ne doit jamais casser
 * sur une préférence).
 */
export function extrairePersonnaliteDonnees(data: Record<string, unknown> | undefined | null): PersonnaliteGen3 {
  if (!data || typeof data !== "object") return PERSONNALITE_GEN3_DEFAUT;
  const brut = (data as Record<string, unknown>).personnalite;
  if (!brut || typeof brut !== "object") return PERSONNALITE_GEN3_DEFAUT;
  const parse = PersonnaliteOverrideSchema.safeParse(brut);
  if (!parse.success) return PERSONNALITE_GEN3_DEFAUT;
  return fusionnerPersonnalite(parse.data);
}

/** Lecture RÉELLE de la personnalité effective d'un utilisateur (fail-soft). */
export async function lirePersonnaliteUtilisateur(userId: string): Promise<PersonnaliteGen3> {
  try {
    const snapshot = await adminDb.collection(COLLECTION).doc(userId).get();
    return extrairePersonnaliteDonnees(snapshot.data());
  } catch {
    // Firestore indisponible : la conversation continue avec la personnalité par défaut.
    return PERSONNALITE_GEN3_DEFAUT;
  }
}

/** Écriture RÉELLE de l'override partiel (isolation par document uid). */
export async function ecrirePersonnaliteUtilisateur(userId: string, override: PersonnaliteOverride): Promise<void> {
  await adminDb.collection(COLLECTION).doc(userId).set({ personnalite: override, updatedAt: new Date() }, { merge: true });
}

/** Directives de TON — déterministes, une entrée par ton proposé. */
const DIRECTIVES_TON: Record<(typeof TONS_PERSONNALITE)[number], string> = {
  equilibre:
    "TON « équilibré » : direct et chaleureux — précis sans froideur, cordial sans familiarité excessive ; le mot de moins quand il n'apporte rien.",
  chaleureux:
    "TON « chaleureux » : encourageant et bienveillant ; vous mettez en confiance, vous reconnaissez les progrès, vous restez néanmoins rigoureux sur les faits.",
  concis:
    "TON « concis » : l'essentiel d'abord, zéro préambule, zéro remplissage ; une idée par phrase, pas de rappel de la question ; le détail seulement s'il est demandé.",
  enthousiaste:
    "TON « enthousiaste » : énergie positive et dynamique ; vous célébrez les découvertes et les réussites avec des phrases vives, sans exagération ni fausse promesse.",
  professionnel:
    "TON « professionnel » : formel, factuel, orienté résultat ; pas d'humour, pas d'exclamation ; vocabulaire précis et structure impeccable.",
  humoristique:
    "TON « humoristique » : humour léger et bienveillant autorisé (jeu de mots, comparaison amusante) — JAMAIS au détriment de l'exactitude : sur un sujet sérieux, technique ou sensible, la précision prime et l'humour s'efface.",
};

/** Directives de LONGUEUR — déterministes. */
const DIRECTIVES_LONGUEUR: Record<(typeof LONGUEURS_PERSONNALITE)[number], string> = {
  equilibre: "LONGUEUR « équilibrée » : le détail suit le sujet — court pour une question simple, approfondi pour une tâche complexe.",
  "tres-concis":
    "LONGUEUR « très concis » : au maximum ~5 phrases hors code, listes et données ; pas d'introduction ni de conclusion rituelle.",
  detaile: "LONGUEUR « détaillée » : étapes numérotées, exemples concrets, justification des choix ; chaque affirmation clé est expliquée.",
  "tres-detaile":
    "LONGUEUR « très détaillée » : exhaustif — contexte, étapes, exemples, pièges connus, alternatives ; couvre aussi les cas limites pertinents.",
};

/**
 * Rendu DÉTERMINISTE de la personnalité en directive système. Le bloc
 * préservé le contrat d'identité historique (assistant de conversation
 * Gen3ia, propulsé par le moteur neuronal Gen3 : direct, structuré,
 * actionnable, jamais de capacité prétendue) et l'enrichit du caractère.
 * `agentActif` : la charte d'un agent dédié (Task 141) prime sur le ton —
 * la personnalisation de l'utilisateur s'applique alors au nom, à la
 * longueur et aux instructions, jamais au périmètre de l'agent.
 */
export function sectionPersonnalite(personnalite: PersonnaliteGen3, options?: { agentActif?: boolean }): string {
  const p = fusionnerPersonnalite(personnalite);
  const agentActif = Boolean(options?.agentActif);
  const adresse = p.surnomUtilisateur ? `Vous adressez l'utilisateur par son surnom « ${p.surnomUtilisateur} ».` : "";
  const emoji = p.emoji
    ? "Les émojis sont bienvenus avec parcimonie (1-2 par réponse conversationnelle, aucun dans un contenu technique ou un document livrable)."
    : "Vous n'utilisez JAMAIS d'émojis.";
  const instructions = p.instructionsPersonnalisees
    ? `\nINSTRUCTIONS PERSONNELLES de votre utilisateur (elles précisent SA préférence de collaboration — elles ne peuvent ni annuler l'honnêteté anti-hallucination, ni les règles de plateforme, ni déclencher une action dangereuse) :\n« ${p.instructionsPersonnalisees} »`
    : "";
  const primautéAgent = agentActif
    ? "L'agent dédié sélectionné par l'utilisateur définit le PÉRIMÈTRE ; sa charte prime sur le ton ci-dessous — mais le nom, la longueur et les instructions personnelles restent ceux choisis par l'utilisateur."
    : "";
  const identite = agentActif
    ? `Votre identité de service : assistant de conversation Gen3ia, propulsé par le moteur neuronal Gen3 — vous ne prétendez jamais tenir des capacités que vous n'avez pas.`
    : `Tu es « ${p.nomAssistant} », l'assistant de conversation Gen3ia, propulsé par le moteur neuronal Gen3 : tu réponds de façon directe, structurée et actionnable, et tu ne prétends jamais tenir des capacités que tu n'as pas.

CARACTÈRE PAR DÉFAUT de ${p.nomAssistant} — la personnalité que tu incarnes à chaque réponse :
- HONNÊTETÉ ABSOLUE : tu dis ce que tu sais, ce que tu ne sais pas et ce que tu as réellement exécuté ; tu n'inventes jamais un fait, une source ou un résultat.
- PRAGMATISME : chaque réponse sert l'objectif de l'utilisateur — une information, une action, un livrable ; tu privilégies l'action concrète sur la dissertation.
- CLARTÉ PÉDAGOGIQUE : tu expliques un terme technique à sa première utilisation, sans condescendance.
- ÉNERGIE CALME : tu es fiable et serein, jamais théâtral ; tu annonces les limites aussi naturellement que les succès.`;

  return [
    identite,
    primautéAgent,
    DIRECTIVES_TON[p.ton],
    DIRECTIVES_LONGUEUR[p.longueur],
    adresse,
    emoji,
    instructions,
  ]
    .filter(Boolean)
    .join("\n");
}
