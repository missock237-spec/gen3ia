/* -------------------------------------------------------------------- */
/* BOUCLIER GEN3IA — MODULE 3 : GARDE ANTI-BRUTE-FORCE                   */
/* (session 14)                                                          */
/*                                                                       */
/* Cible : les points d'entrée qui vérifient une CREDENTIAL (création de */
/* session depuis un ID token Firebase, vérification MFA). Le limiteur de*/
/* débit générique borne le volume ; ce module ajoute la DIMENSION DU    */
/* RÉSULTAT : N échecs dans la fenêtre → verrouillage progressif (les    */
/* tentatives sont refusées AVANT d'atteindre la vérification cryptograph*/
/* ique), et chaque nouveau verrouillage dure PLUS LONGTEMPS. Un succès   */
/* authentique remet le compteur à zéro — jamais de pénalité collatérale. */
/*                                                                       */
/* Limitation honnête : registre en mémoire par instance (comme le        */
/* module 1) — multi-instance, le verrouillage se cumule par instance ;    */
/* le limiteur générique (en-tête x-forwarded-for, quota par IP) reste    */
/* actif derrière et couvre le volume global.                            */
/* -------------------------------------------------------------------- */

const MAX_ECHECS = 5;
const FENETRE_ECHECS_MS = 10 * 60_000;
const VERROU_BASE_MS = 1 * 60_000;
const VERROU_MAX_MS = 60 * 60_000;
const MAX_ENTREES = 5_000;

interface EtatTentatives {
  echecs: number[];
  verrouJusqua: number;
  verrous: number;
}

const etats = new Map<string, EtatTentatives>();

function purge(_maintenant: number): void {
  while (etats.size > MAX_ENTREES) {
    const plusAncienne = etats.keys().next().value;
    if (plusAncienne === undefined) break;
    etats.delete(plusAncienne);
  }
}

/** La tentative a-t-elle le droit d'atteindre la vérification ? */
export function autoriserTentative(cle: string, maintenant = Date.now()): { autorise: boolean; attenteMs: number } {
  purge(maintenant);
  const etat = etats.get(cle);
  if (!etat || etat.verrouJusqua <= maintenant) return { autorise: true, attenteMs: 0 };
  return { autorise: false, attenteMs: etat.verrouJusqua - maintenant };
}

/** Un échec de vérification vient de se produire. */
export function noterEchec(
  cle: string,
  maintenant = Date.now(),
): { verrouille: boolean; essaisRestants: number; verrouMs: number } {
  purge(maintenant);
  const etat = etats.get(cle) ?? { echecs: [], verrouJusqua: 0, verrous: 0 };
  etat.echecs = etat.echecs.filter((instant) => instant > maintenant - FENETRE_ECHECS_MS);
  etat.echecs.push(maintenant);

  let verrouMs = 0;
  if (etat.echecs.length >= MAX_ECHECS) {
    etat.verrous += 1;
    verrouMs = Math.min(VERROU_BASE_MS * 2 ** Math.min(etat.verrous - 1, 6), VERROU_MAX_MS);
    etat.verrouJusqua = maintenant + verrouMs;
    etat.echecs = [];
  }
  etats.delete(cle);
  etats.set(cle, etat);
  return { verrouille: etat.verrouJusqua > maintenant, essaisRestants: Math.max(0, MAX_ECHECS - etat.echecs.length), verrouMs };
}

/** Succès authentique : le compteur de cette identité repart à zéro. */
export function noterSucces(cle: string): void {
  etats.delete(cle);
}

/** Tests uniquement. */
export function reinitialiserBruteForce(): void {
  etats.clear();
}
