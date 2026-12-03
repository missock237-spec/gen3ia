/**
 * PROFIL UTILISATEUR — mémoire conversationnelle du prénom (audit Test 1).
 *
 * FAIBLESSE MESURÉE (scénario T1.3) : « Je m'appelle Karim … Quel est mon
 * prénom ? » recevait une composition hors-sujet — aucun organe ne reliait
 * la DÉCLARATION de nom à la QUESTION de rappel. Ce module PUR ajoute :
 *   1. l'extraction du prénom DÉCLARÉ (« je m'appelle X », « moi c'est X »,
 *      « mon prénom est X », « appelle-moi X ») — avec garde anti-faux-positif
 *      (jamais « je suis fatigué ») ;
 *   2. la détection de la QUESTION de rappel (« quel est mon prénom ? »,
 *      « comment je m'appelle ? », « tu connais mon nom ? ») ;
 *   3. la composition HONNÊTE de la réponse (prénom connu → rappel déclaré ;
 *      inconnu → demande explicite, jamais une invention).
 *
 * Le MOTEUR reste pur : le stockage par conversation est câblé dans
 * engine.ts (LRU bornée, clé = cleMemoirePour). Aucune I/O ici.
 */

/** Ouvertures de salutation reconnues (token normalisé, sans accent). */
const OUVERTURES_SALUTATION = new Set([
  "bonjour",
  "salut",
  "bonsoir",
  "hello",
  "hi",
  "coucou",
  "hey",
  "yo",
  "bjr",
  "slt",
  "cc",
]);

/** Salutation insérée, par ouverture (déterministe). */
const SALUTATIONS: Record<string, string> = {
  bonjour: "Bonjour !",
  bjr: "Bonjour !",
  salut: "Salut !",
  slt: "Salut !",
  bonsoir: "Bonsoir !",
  hello: "Hello !",
  hi: "Hello !",
  coucou: "Coucou !",
  hey: "Hey !",
  yo: "Hey !",
  cc: "Coucou !",
};

/** Normalisation légère (minuscules, sans accents) pour les regex ci-dessous. */
function normaliser(texte: string): string {
  return texte
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Mots jamais acceptés comme prénom (verbes/adjectifs d'état courants). */
const NON_PRENOMS = new Set([
  "fatigue",
  "content",
  "heureux",
  "triste",
  "la",
  "le",
  "les",
  "un",
  "une",
  "des",
  "de",
  "du",
  "ici",
  "pres",
  "sur",
  "avec",
  "sans",
  "pour",
  "dans",
  "daccord",
  "desole",
  "pret",
  "gen3",
  "gen3ia",
  "francais",
  "france",
  "vraiment",
]);

/**
 * Extrait le prénom DÉCLARÉ dans le message, ou null.
 * Garde : 2 à 24 lettres (tirets/apostrophes internes admis), n'est pas un
 * mot d'état courant, commence par une lettre. La casse d'origine est
 * conservée (prénom propre « Karim », « Marie-Claire »).
 */
export function extrairePrenom(message: string): string | null {
  const candidats: string[] = [];
  const regexes = [
    /(?:je\s*m['’]appelle|je\s*m['’]appel|moi\s*c['’]est|mon\s*pr[ée]nom\s*est|mon\s*nom\s*est|appelle[-\s]moi\s+|tu\s*peux\s*me\s*nommer\s+)\s*([A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’\- ]{1,23})/gi,
  ];
  for (const regex of regexes) {
    for (const match of message.matchAll(regex)) {
      const brut = match[1]?.trim();
      if (!brut) continue;
      // Le prénom s'arrête à la première ponctuation ou conjonction.
      const coupe = brut.split(/[.,;:!?\n]|(?:\s+(?:et|mais|donc|puis|car)\s+)/i)[0]?.trim();
      if (!coupe) continue;
      candidats.push(coupe);
    }
  }
  for (const candidat of candidats) {
    const normalise = normaliser(candidat)
      .replace(/['’\- ]/g, "")
      .trim();
    if (normalise.length < 2 || normalise.length > 24) continue;
    if (NON_PRENOMS.has(normalise)) continue;
    if (!/^[a-zà-öø-ÿ]+$/i.test(normalise)) continue;
    return candidat
      .split(/\s+/)
      .map((m) => m.charAt(0).toUpperCase() + m.slice(1))
      .join("-");
  }
  return null;
}

/**
 * Le message demande-t-il le RAPPEL du prénom/nom de l'utilisateur ?
 * (question dédiée — pas une déclaration, pas une question philosophique).
 */
export function estQuestionPrenom(message: string): boolean {
  const n = normaliser(message);
  return (
    /quel\s+est\s+mon\s+(prenom|nom)/.test(n) ||
    /quell?e\s+(est|etait)\s+mon\s+(prenom|nom)/.test(n) ||
    /comment\s+je\s*m['’]?appelle/.test(n) ||
    /tu\s+(connais|sais)\s+mon\s+(prenom|nom)/.test(n) ||
    /tu\s+te\s+souviens\s+de\s+mon\s+(prenom|nom)/.test(n) ||
    /mon\s+(prenom|nom)\s*\?\s*$/.test(n.trim()) ||
    /c['’]est\s+quoi\s+mon\s+(prenom|nom)/.test(n) ||
    /retiens[-\s]tu\s+mon\s+(prenom|nom)/.test(n)
  );
}

/** Le message déclare-t-il un prénom (sans nécessairement le demander) ? */
export function estDeclarationPrenom(message: string): boolean {
  return extrairePrenom(message) !== null;
}

/** Le message S'OUVRE-t-il par une salutation (intention d'ouverture) ? */
export function ouvertureSalutation(message: string): string | null {
  const premier = normaliser(message)
    .split(/[^a-z0-9]+/)
    .find((t) => t.length > 0);
  if (!premier) return null;
  return OUVERTURES_SALUTATION.has(premier) ? (SALUTATIONS[premier] ?? null) : null;
}

/** Réponse HONNÊTE à une question de prénom. */
export function composerReponsePrenom(prenom: string | null): string {
  if (prenom) {
    return `Votre prénom est ${prenom} — vous me l'avez déclaré dans notre conversation et j'en ai gardé la mémoire de travail.`;
  }
  return "Vous ne m'avez pas encore dit votre prénom : je préfère vous le dire franchement plutôt que d'inventer. Dites-moi « je m'appelle … » et je le retiendrai pour la suite de notre conversation.";
}
