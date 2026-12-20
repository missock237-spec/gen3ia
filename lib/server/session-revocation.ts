/* ------------------------------------------------------------------ */
/* RÉVOCATION DE SESSIONS (session 13 — remédiation H4, audit du        */
/* 20/12/2026).                                                         */
/*                                                                     */
/* Le cookie `gen3ia_session` est signé HMAC 30 jours : sans registre de */
/* révocation, un cookie volé (ou un cookie forgé via un secret fui)     */
/* reste valide jusqu'à expiration — logout inclus. Ce registre donne    */
/* au compte un verrou serveur : `revoquerSessionsAvant(uid, maintenant)` */
/* invalide TOUT cookie émis avant `maintenant` (logout, changement de   */
/* mot de passe, suspicion de vol).                                      */
/*                                                                     */
/* Stockage : Firestore `sessionRevocations/{uid}` = { minIat } —        */
/* cohérent multi-instance. Consultation en COURS COURT (cache mémoire   */
/* 60 s par uid) pour ne pas alourdir chaque requête ; en cas de panne   */
/* Firestore la consultation échoue OUVERT (le signé HMAC reste la       */
/* première barrière — la révocation est une deuxième barrière           */
/* best-effort, jamais un point de défaillance de la plateforme).        */
/* ------------------------------------------------------------------ */
import "server-only";

import { adminDb } from "@/lib/firebase/admin";

const COLLECTION = "sessionRevocations";
const TTL_CACHE_MS = 60_000;

interface EntreeCache {
  minIat: number | null;
  expireA: number;
}

const cache = new Map<string, EntreeCache>();

/** Invalide tous les cookies de session de l'utilisateur émis AVANT
 *  `epochSecondes` (typiquement : maintenant). Idempotent. */
export async function revoquerSessionsAvant(uid: string, epochSecondes: number): Promise<void> {
  const ref = adminDb.collection(COLLECTION).doc(uid);
  const snap = await ref.get();
  const actuel = Number(snap.data()?.minIat ?? 0);
  // On ne recule JAMAIS : une révocation plus tardive fait foi.
  const minIat = Math.max(actuel, epochSecondes);
  await ref.set({ minIat, updatedAt: new Date() }, { merge: true });
  cache.set(uid, { minIat, expireA: Date.now() + TTL_CACHE_MS });
}

/** Le cookie (émis à `iat`, secondes epoch) est-il révoqué ? Les cookies
 *  historiques sans `iat` ne sont pas couverts par le registre. */
export async function sessionRevoquee(uid: string, iat: number | undefined): Promise<boolean> {
  if (typeof iat !== "number" || iat <= 0) return false;
  const enCache = cache.get(uid);
  if (enCache && enCache.expireA > Date.now()) {
    return enCache.minIat !== null && iat < enCache.minIat;
  }
  try {
    const snap = await adminDb.collection(COLLECTION).doc(uid).get();
    const minIat = snap.exists ? Number(snap.data()?.minIat ?? 0) : null;
    cache.set(uid, { minIat, expireA: Date.now() + TTL_CACHE_MS });
    return minIat !== null && Number.isFinite(minIat) && minIat > 0 && iat < minIat;
  } catch {
    // Panne Firestore : échec OUVERT assumé (voir en-tête) — l'HMAC reste
    // la première barrière ; le registre revient dès le rétablissement.
    return false;
  }
}
