/* -------------------------------------------------------------------- */
/* BOUCLIER GEN3IA — MODULE 1 : INTERDCTIONS DYNAMIQUES                  */
/* (session 14, demande « protection contre les attaques extérieures »)  */
/*                                                                       */
/* Principe : la première attaque est TOUJOURS traitée normalement       */
/* (refusée par les couches existantes) ; c'est la RÉPÉTITION qui déclenche*/
/* l'exclusion. Chaque infraction détectée (dépistage, refus 401 en série,*/
/* brute-force) accumule des « strikes » contre l'empreinte de la source. */
/* Au seuil : bannissement TEMPORAIRE progressif (15 min, puis 30, 1 h…)  */
/* — assez court pour ne jamais piéger un vrai utilisateur derrière une   */
/* IP partagée longtemps, assez long pour rendre le martèlement inutile.  */
/*                                                                       */
/* Décisions d'ingénierie honnêtes :                                     */
/*   • registre EN MÉMOIRE par instance : un attaquant multi-instance     */
/*     affronte le registre de CHAQUE instance (la latence et le quota     */
/*     s'additionnent quand même) ; la version durable Firestore est une   */
/*     ligne d'action future.                                             */
/*   • les clés sont des EMPREINTES (forteresse.empreinteIp, sel tournant */
/*     quotidien) : jamais d'IP brute en mémoire ni en journal.           */
/*   • bornes dures : le registre est plafonné (LRU) — impossible à        */
/*     gonfler par une inondation d'identités forgées.                    */
/* -------------------------------------------------------------------- */

const SEUIL_BAN = 5;
const DUREE_STRIKE_MS = 30 * 60_000;
const DUREE_BAN_BASE_MS = 15 * 60_000;
const DUREE_BAN_MAX_MS = 24 * 60 * 60_000;
const MAX_ENTREES = 10_000;

interface Entree {
  strikes: number;
  dernierStrike: number;
  bannieJusqua: number;
  bans: number;
}

const registre = new Map<string, Entree>();

function purge(maintenant: number): void {
  // Plafond LRU : au-delà de MAX_ENTREES, on évacue les entrées les plus
  // anciennes (Map conserve l'ordre d'insertion ; réactivation = refresh).
  while (registre.size > MAX_ENTREES) {
    const plusAncienne = registre.keys().next().value;
    if (plusAncienne === undefined) break;
    registre.delete(plusAncienne);
  }
  // Expirements naturels : strikes périmés et bans échus ne coûtent rien.
  for (const [cle, entree] of registre) {
    if (entree.bannieJusqua <= maintenant && entree.dernierStrike + DUREE_STRIKE_MS <= maintenant) {
      registre.delete(cle);
    }
  }
}

/** Enregistre une infraction. `poids` : 1 = suspect, 2 = attaque avérée.
 *  Retourne l'état résultant (bannie = l'appelant DOIT refuser 403). */
export function noterInfraction(
  cle: string,
  poids = 1,
  maintenant = Date.now(),
): { bannie: boolean; strikes: number; bannieJusqua: number; dureeBanMs: number } {
  purge(maintenant);
  const entree = registre.get(cle) ?? { strikes: 0, dernierStrike: 0, bannieJusqua: 0, bans: 0 };
  entree.strikes += poids;
  entree.dernierStrike = maintenant;

  let dureeBanMs = 0;
  if (entree.bannieJusqua > maintenant) {
    // Déjà en cours de ban : prolongation au récidive (escalade).
    dureeBanMs = Math.min(DUREE_BAN_BASE_MS * 2 ** Math.min(entree.bans, 10), DUREE_BAN_MAX_MS);
    entree.bannieJusqua = Math.max(entree.bannieJusqua, maintenant + dureeBanMs);
  } else if (entree.strikes >= SEUIL_BAN) {
    entree.bans += 1;
    dureeBanMs = Math.min(DUREE_BAN_BASE_MS * 2 ** Math.min(entree.bans - 1, 10), DUREE_BAN_MAX_MS);
    entree.bannieJusqua = maintenant + dureeBanMs;
    // Les strikes se remettent à zéro au moment du ban : la prochaine
    // escalade part du nouveau comportement post-ban.
    entree.strikes = 0;
  }
  registre.delete(cle); // refresh LRU
  registre.set(cle, entree);
  return { bannie: entree.bannieJusqua > maintenant, strikes: entree.strikes, bannieJusqua: entree.bannieJusqua, dureeBanMs };
}

/** L'émetteur est-il actuellement banni ? (O(1), hot path middleware.) */
export function estInterdit(cle: string, maintenant = Date.now()): boolean {
  const entree = registre.get(cle);
  if (!entree) return false;
  if (entree.bannieJusqua > maintenant) return true;
  return false;
}

/** Retrait manuel (contrôle opérateur / faux positif avéré). */
export function leverInterdiction(cle: string): void {
  registre.delete(cle);
}

/** Instantané opérationnel (aucune donnée brute : clés déjà hachées). */
export function instantaneInterdictions(maintenant = Date.now()): {
  taille: number;
  bannies: number;
  totalStrikes: number;
} {
  purge(maintenant);
  let bannies = 0;
  let totalStrikes = 0;
  for (const entree of registre.values()) {
    if (entree.bannieJusqua > maintenant) bannies += 1;
    totalStrikes += entree.strikes;
  }
  return { taille: registre.size, bannies, totalStrikes };
}

/** Tests uniquement : remise à zéro complète. */
export function reinitialiserInterdictions(): void {
  registre.clear();
}
