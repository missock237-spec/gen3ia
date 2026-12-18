/* ------------------------------------------------------------------ */
/* LIENS DU NAVIGATEUR GEN3 — helpers purs (client + serveur)           */
/* ------------------------------------------------------------------ */
/* Demande propriétaire 2026-12-17 : « ajoute un navigateur web à gen3   */
/* d'où gen3 pourra l'utiliser et aussi les utilisateurs, mais ils       */
/* doivent l'utiliser lorsque gen3 envoie un lien — si l'utilisateur     */
/* clique sur le lien, la page s'ouvre directement via le navigateur. »  */
/*                                                                       */
/* TOUT lien externe (http/https) envoyé par gen3 dans la conversation   */
/* est réécrit vers la page du navigateur intégré /navigateur : le       */
/* clic ouvre la page À L'INTÉRIEUR de gen3 (vue lecture, liens de la    */
/* page navigables dans le même navigateur), jamais en sortant de gen3.  */

/** Chemin de la page du navigateur intégré gen3. */
export const CHEMIN_NAVIGATEUR = "/navigateur";

/** Un lien est-il une adresse web externe (http/https absolue) ? */
export function estLienExterne(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/**
 * Réécrit un lien pour qu'il s'ouvre VIA LE NAVIGATEUR GEN3 :
 *  - lien externe http(s) → `/navigateur?url=<encodé>` ;
 *  - chemin interne (/api/…, /billing…) → inchangé (déjà dans gen3).
 * Le paramètre est encodé une seule fois — la page /navigateur le lit
 * avec searchParams.get() (décodage automatique côté Next).
 */
export function urlNavigateur(url: string): string {
  const lien = url.trim();
  if (!estLienExterne(lien)) return lien;
  return `${CHEMIN_NAVIGATEUR}?url=${encodeURIComponent(lien)}`;
}

/** URLs détectées au maximum par message (même budget que web-context). */
export const URLS_MESSAGE_MAX = 2;

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;

/**
 * Extrait les URLs externes d'un message (utilisateur ou gen3) : nettoyées
 * (ponctuation finale exclue), dédupliquées, plafonnées à URLS_MESSAGE_MAX.
 * Pur et client-safe : alimente les boutons « Ouvrir dans le navigateur
 * gen3 » d'un clic (demande 2026-12-17 : quand l'utilisateur envoie un lien
 * à gen3 et veut l'ouvrir, le navigateur s'active en un clic).
 */
export function extraireUrlsMessage(texte: string): string[] {
  const matches = texte.match(URL_RE) ?? [];
  const urls: string[] = [];
  for (const match of matches) {
    const url = match.replace(/[.,;:!?)\]}'"»”]+$/u, "");
    if (url.length < 12) continue; // trop court pour être un vrai lien
    if (!urls.includes(url)) urls.push(url);
    if (urls.length >= URLS_MESSAGE_MAX) break;
  }
  return urls;
}
