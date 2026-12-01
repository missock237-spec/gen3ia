import "server-only";

/**
 * G-AKAE — PARTIE VII : PARE-FEU VIE PRIVÉE (privacy).
 *
 * Complète le pare-feu existant (scrubbing Sentry, permissions outils,
 * HITL — cf. lib/security/autonomy-guard.ts) pour la boucle G-AKAE :
 * les données PRIVÉES des utilisateurs ne deviennent JAMAIS des données
 * d'entraînement globales. Séparation technique stricte entre mémoires.
 */

/** Portées de données — jamais mélangées dans un même flux d'apprentissage. */
export type PorteeDonnees = "globale_gen3ia" | "personnelle" | "projet" | "experimentation" | "synthetique" | "publique_autorisee";

/** Marqueurs de contenu privé (identifiants, secrets, données personnelles). */
const MARQUEURS_PRIVES = [
  /uid[:= ]?[a-zA-Z0-9]{16,}/i,
  /Bearer\s+[A-Za-z0-9\-_.]{20,}/,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/, // email
  /token|secret|api[-_]?key|password/i,
  /client\d{6,}|user\d{8,}/i,
];

export interface VerdictPareFeu {
  /** true = peut entrer dans la boucle d'acquisition globale. */
  readonly autorise: boolean;
  readonly porteeDetectee: PorteeDonnees;
  readonly motif: string;
  /** Contenu assaini (marqueurs masqués) — utilisé si autorisé. */
  readonly contenuAssaini: string;
}

/** Classeifie et filtre un contenu candidat à l'acquisition de connaissances. */
export function filtrerContenu(contenu: string, porteeDeclaree: PorteeDonnees = "globale_gen3ia"): VerdictPareFeu {
  const marqueurs = MARQUEURS_PRIVES.filter((r) => r.test(contenu));
  const assaini = marqueurs.reduce((texte, r) => texte.replace(new RegExp(r.source, "gi"), "[REDACTÉ]"), contenu);
  if (porteeDeclaree === "personnelle" || porteeDeclaree === "projet") {
    return { autorise: false, porteeDetectee: porteeDeclaree, motif: `portée ${porteeDeclaree} : n'entre JAMAIS dans la mémoire globale (pare-feu vie privée)`, contenuAssaini: assaini };
  }
  if (marqueurs.length > 0) {
    return { autorise: false, porteeDetectee: "personnelle", motif: `${marqueurs.length} marqueur(s) de données privées détecté(s) — refusé pour l'acquisition globale`, contenuAssaini: assaini };
  }
  return { autorise: true, porteeDetectee: porteeDeclaree, motif: "aucun marqueur privé, portée compatible", contenuAssaini: assaini };
}

/** Garde pour les expériences de code : tout code expérimental passe par la sandbox existante. */
export function exigerSandboxPourCode(code: string): { autorise: boolean; motif: string } {
  const dangereux = [/rm\s+-rf/, /curl[^|]*\|\s*(ba)?sh/, /eval\(/, /process\.env/, /require\(['"]fs['"]\)/];
  const touches = dangereux.filter((r) => r.test(code));
  return {
    autorise: true, // le code s'exécute TOUJOURS, mais uniquement en sandbox
    motif: touches.length > 0 ? `motif sensible (${touches.length}) → exécution FORCÉE en sandbox (lib/sandbox), jamais hors sandbox` : "exécution en sandbox standard",
  };
}
