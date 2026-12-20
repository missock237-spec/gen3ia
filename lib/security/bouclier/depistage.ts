/* -------------------------------------------------------------------- */
/* BOUCLIER GEN3IA — MODULE 2 : DÉPISTAGE D'ATTAQUES                     */
/* (session 14)                                                          */
/*                                                                       */
/* Deux verdicts, pour ne JAMAIS piéger un utilisateur légitime :         */
/*   • BLOQUER (poids 2) : signature d'attaque non ambiguë — traversée de */
/*     chemin (y compris encodée), octet nul, opérateurs NoSQL en clé de  */
/*     requête, CRLF dans les en-têtes (injection de réponse).            */
/*   • SUSPECT (poids 1) : empreinte courante d'exploitation (XSS, SQLi,  */
/*     shell, exfiltration) dans les valeurs de requête — la requête      */
/*     continue son chemin (les gardes existantes répondent normalement)  */
/*     mais accumule des strikes : la RÉPÉTITION conduit au ban (module 1)*/
/*                                                                       */
/* Limites assumées : c'est un triage de PÉRIMÈTRE (URL + en-têtes) — le  */
/* corps des requêtes reste filtré par les gardes applicatives existantes */
/* (validateRequest, chat-content-guard, url-safety, sandbox…). Aucune    */
/* regex ne « comprend » une attaque : ces motifs attrapent les sondes de */
/* masse, pas un attaquant artisanal — c'est le rôle des couches          */
/* d'authentification, d'autorisation et de sandboxing qui restent la     */
/* vraie défense.                                                         */
/* -------------------------------------------------------------------- */

export interface EntreeARespister {
  readonly chemin: string;
  readonly recherche: string;
  readonly enTetes?: Readonly<Record<string, string | undefined>>;
}

export interface VerdictDepistage {
  /** Refuser immédiatement (attaque non ambiguë). */
  readonly bloquer: boolean;
  /** Catégories détectées (journal + strikes). */
  readonly motifs: readonly string[];
  /** Empreintes suspectes (la requête passe, mais strike poids 1). */
  readonly suspects: readonly string[];
}

/* --- Signatures BLOQUANTES (non ambiguës) ---------------------------- */

// Traversée de chemin : brute ET encodée (une seule décodage URL laisse
// passer les doubles encodages — on teste les deux formes).
const MOTIFS_BLOQUANTS: Array<[string, RegExp]> = [
  ["traversee_chemin", /(^|\/|\?|&)(\.\.[\\/])+|\.\.%2f|\.\.%5c|%2e%2e%2f|%2e%2e\/|\.\/\.\/|\.\.;/i],
  ["octet_nul", /%00|\u0000/],
  [
    // Injection NoSQL : opérateurs Mongo en paramètre ($where, $ne, $gt…)
    // — en CLÉ (`param[$ne]=`) ou en valeur directe (`$where=this…`).
    "nosql_operateur",
    /[\?&][^\s=&]*\[\$\w+\]=|[\?&](\$where|\$ne|\$gt|\$gte|\$lt|\$regex|\$or|\$function)\s*=/i,
  ],
  [
    // CRLF dans un en-tête = tentative d'injection de réponse/scission.
    "injection_entete",
    /%0d%0a|[\r\n]/,
  ],
];

/* --- Empreintes SUSPECTES (strike, pas de blocage) ------------------- */

const MOTIFS_SUSPECTS: Array<[string, RegExp]> = [
  ["xss", /<\s*script|javascript\s*:|\bonerror\s*=|\bonload\s*=|document\.cookie|String\.fromCharCode/i],
  ["sql_injection", /union\s+select|or\s+1\s*=\s*1\s*(;|#|--)|';\s*drop\s+table|benchmark\s*\(|sleep\s*\(\d+\)/i],
  ["sonde_shell", /;\s*(cat|wget|curl|nc|bash)\s+|\|+\s*(cat|wget|curl|nc|bash)\s+|\/etc\/passwd|\/etc\/shadow/i],
  ["sonde_secrets", /aws_access_key_id|private_key-----|\bAKIA[0-9A-Z]{16}\b|BEGIN\s+RSA/i],
  ["template_injection", /\{\{\s*\d+\s*\*\s*\d+\s*\}\}|\$\{jndi:/i],
];

/** Décodage sûr : n'échoue jamais (les URLs malformées SONT des suspects). */
function decodages(valeur: string): string[] {
  const formes = [valeur];
  try {
    formes.push(decodeURIComponent(valeur));
  } catch {
    /* séquence invalide : la forme brute suffit */
  }
  return formes;
}

export function depisterEntree(entree: EntreeARespister): VerdictDepistage {
  const motifs: string[] = [];
  const suspects: string[] = [];

  const cibles = [
    ...decodages(entree.chemin),
    ...decodages(entree.recherche),
  ];

  for (const [nom, regex] of MOTIFS_BLOQUANTS) {
    const touche =
      cibles.some((forme) => regex.test(forme)) ||
      (nom === "injection_entete" &&
        Object.values(entree.enTetes ?? {}).some((valeur) => valeur && regex.test(valeur)));
    if (touche) motifs.push(nom);
  }

  if (motifs.length === 0) {
    // Le dépistage « suspect » ne concerne que la RECHERCHE (valeurs
    // utilisateur) : le chemin est structurellement légitime ou hostile.
    for (const [nom, regex] of MOTIFS_SUSPECTS) {
      if (cibles.some((forme) => regex.test(forme))) suspects.push(nom);
    }
  }

  return { bloquer: motifs.length > 0, motifs, suspects };
}
