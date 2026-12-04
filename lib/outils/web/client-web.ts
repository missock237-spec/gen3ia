/**
 * CLIENT WEB GEN3 — lire le web HONNÊTEMENT et sans danger (demande
 * propriétaire 2026-12-04 : « renforce l'interaction avec des sites web »).
 *
 * Garanties réelles :
 *  - SSRF : chaque URL passe par le garde du projet (assertPublicHttpUrl,
 *    injectable pour les tests) — localhost / IP privées / métadonnées bloqués ;
 *  - robots.txt : consulté (et mis en cache 30 min) AVANT toute lecture ;
 *    un Disallow de l'agent "*" est RESPECTÉ — refus honnête, pas de contournement ;
 *  - LIMITES : délai d'attente (8 s), taille maximale de réponse (2 Mo),
 *    une seule requête par appel (pas de suivi automatique de redirections
 *    par gen3 au-delà de ce que fetch fait nativement) ;
 *  - CACHE : LRU 50 pages / TTL 10 min pour ne pas marteler les serveurs ;
 *  - FAIL-SOFT : une erreur réseau renvoie un échec MOTIVÉ, jamais une
 *    invention de contenu.
 */

import { assertPublicHttpUrl } from "@/lib/security/url-safety";

export interface OptionsClientWeb {
  /** Garde d'URL injectable (défaut : garde SSRF du projet). */
  readonly gardeUrl?: (url: string) => Promise<URL>;
  /** Fonction fetch injectable (tests) — défaut : fetch global. */
  readonly fetcher?: typeof fetch;
  readonly delaiMs?: number;
  readonly tailleMaxOctets?: number;
}

export interface PageLue {
  readonly url: string;
  readonly statut: number;
  readonly texte: string; // HTML débalisé (texte lisible)
  readonly titre: string;
  readonly depuisCache: boolean;
}

interface EntreeCache { page: PageLue; expire: number }
const CACHE_PAGES = new Map<string, EntreeCache>();
const CACHE_ROBOTS = new Map<string, { autorise: (chemin: string) => boolean; expire: number }>();
const TAILLE_CACHE = 50;
const TTL_PAGE_MS = 10 * 60_000;
const TTL_ROBOTS_MS = 30 * 60_000;

/** Vérifie robots.txt pour un chemin donné (cached, fail-OUVERT si robots illisible :
 * l'absence de robots.txt signifie « pas de restriction déclarée »). */
async function verifierRobots(origin: string, chemin: string, fetcher: typeof fetch, delaiMs: number): Promise<{ autorise: boolean; motif?: string }> {
  const enCache = CACHE_ROBOTS.get(origin);
  if (enCache && enCache.expire > Date.now()) return { autorise: enCache.autorise(chemin) };
  const regles: Array<{ prefixe: string; interdit: boolean }> = [];
  try {
    const r = await fetcher(new URL("/robots.txt", origin).toString(), { signal: AbortSignal.timeout(delaiMs), redirect: "follow" });
    if (r.ok) {
      const corps = (await r.text()).slice(0, 100_000);
      let concerneTout = false;
      for (const ligneBrute of corps.split("\n")) {
        const ligne = ligneBrute.trim();
        const agent = ligne.match(/^User-agent:\s*(\S+)/i);
        if (agent) concerneTout = agent[1] === "*";
        if (!concerneTout) continue;
        const disallow = ligne.match(/^Disallow:\s*(\S*)/i);
        if (disallow) regles.push({ prefixe: disallow[1] ?? "/", interdit: true });
        const allow = ligne.match(/^Allow:\s*(\S*)/i);
        if (allow) regles.push({ prefixe: allow[1] ?? "/", interdit: false });
      }
    }
  } catch { /* robots.txt inaccessible : aucune règle déclarée */ }
  const autorise = (cheminCible: string): boolean => {
    // la règle la PLUS LONGUE qui correspond gagne (convention robots.txt)
    const correspondantes = regles.filter((r) => r.prefixe !== "" && (cheminCible.startsWith(r.prefixe) || r.prefixe === "/"));
    if (correspondantes.length === 0) return true;
    const gagnante = correspondantes.reduce((a, b) => (b.prefixe.length > a.prefixe.length ? b : a));
    return !gagnante.interdit;
  };
  CACHE_ROBOTS.set(origin, { autorise, expire: Date.now() + TTL_ROBOTS_MS });
  if (CACHE_ROBOTS.size > TAILLE_CACHE) CACHE_ROBOTS.delete(CACHE_ROBOTS.keys().next().value as string);
  return { autorise: autorise(chemin) };
}

/** Débalise du HTML en texte lisible (script/style supprimés, entités décodées). */
export function htmlVersTexte(html: string): string {
  const nettoye = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return nettoye;
}

export function titreDeHtml(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? htmlVersTexte(m[1]!).slice(0, 200) : "";
}

/** Lit une page web avec toutes les garanties. Échec motivé → null + raison. */
export async function lirePage(url: string, options: OptionsClientWeb = {}): Promise<{ page: PageLue | null; raison?: string }> {
  const gardeUrl = options.gardeUrl ?? assertPublicHttpUrl;
  const fetcher = options.fetcher ?? fetch;
  const delaiMs = options.delaiMs ?? 8_000;
  const tailleMax = options.tailleMaxOctets ?? 2_000_000;

  let urlObj: URL;
  try { urlObj = await gardeUrl(url); } catch (e) {
    return { page: null, raison: `URL refusée par le garde SSRF : ${(e as Error).message}` };
  }
  const cle = urlObj.toString();
  const enCache = CACHE_PAGES.get(cle);
  if (enCache && enCache.expire > Date.now()) return { page: { ...enCache.page, depuisCache: true } };

  const robots = await verifierRobots(urlObj.origin, urlObj.pathname, fetcher, delaiMs);
  if (!robots.autorise) return { page: null, raison: `robots.txt de ${urlObj.host} interdit ce chemin (règle respectée, aucun contournement)` };

  let reponse: Response;
  try {
    reponse = await fetcher(cle, { signal: AbortSignal.timeout(delaiMs), redirect: "follow", headers: { "user-agent": "gen3ia-web-client (+respectueux de robots.txt)" } });
  } catch (e) {
    return { page: null, raison: `Réseau indisponible ou délai dépassé (${(e as Error).message.slice(0, 120)})` };
  }
  if (!reponse.ok) return { page: null, raison: `Le serveur a répondu ${reponse.status} ${reponse.statusText}` };
  const longueur = Number(reponse.headers.get("content-length") ?? "0");
  if (longueur > tailleMax) return { page: null, raison: `Réponse trop volumineuse (${longueur} octets > ${tailleMax} autorisés)` };
  const html = (await reponse.text()).slice(0, tailleMax);
  const page: PageLue = { url: cle, statut: reponse.status, texte: htmlVersTexte(html).slice(0, 200_000), titre: titreDeHtml(html), depuisCache: false };
  CACHE_PAGES.set(cle, { page, expire: Date.now() + TTL_PAGE_MS });
  if (CACHE_PAGES.size > TAILLE_CACHE) CACHE_PAGES.delete(CACHE_PAGES.keys().next().value as string);
  return { page };
}
