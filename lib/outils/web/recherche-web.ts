/**
 * RECHERCHE WEB GEN3 — trouver des sources, jamais inventer des résultats
 * (demande propriétaire 2026-12-04 : « renforce la recherche web »).
 *
 * Chaîne honnête : requête → moteur (DuckDuckGo HTML) → chaque URL passe le
 * garde SSRF → DÉDUPLICATION par domaine → fiabilité calculée par
 * verification-sources → résultats RANGÉS par fiabilité. Échec réseau → liste
 * vide MOTIVÉE (fail-soft) : gen3 ne fabrique JAMAIS un résultat.
 */

import { assertPublicHttpUrl } from "@/lib/security/url-safety";
import { htmlVersTexte } from "./client-web";
import { evaluerSource, type VerdictSource } from "./verification-sources";

export interface ResultatRecherche {
  readonly titre: string;
  readonly url: string;
  readonly resume: string;
  readonly fiabilite: VerdictSource;
}

export interface SortieRecherche {
  readonly resultats: readonly ResultatRecherche[];
  readonly motifEchec?: string;
}

const LIMITE_RESULTATS = 8;

/** Parse une page de résultats DuckDuckGo HTML (structure stable : liens .result__a). */
export function parseResultatsDuckDuckGo(html: string): Array<{ titre: string; url: string; resume: string }> {
  const sortis: Array<{ titre: string; url: string; resume: string }> = [];
  const liens = [...html.matchAll(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  for (const lien of liens) {
    let href = lien[1]!;
    // DuckDuckGo encapsule les destinations : //duckduckgo.com/l/?uddg=<url encodée>
    const encapsule = href.match(/[?&]uddg=([^&]+)/);
    if (encapsule) { try { href = decodeURIComponent(encapsule[1]!); } catch { continue; } }
    if (href.startsWith("//")) href = `https:${href}`;
    const titre = htmlVersTexte(lien[2]!);
    if (!titre || !href.startsWith("http")) continue;
    sortis.push({ titre, url: href, resume: "" });
  }
  // résumés par ordre d'apparition (result__snippet)
  const resumes = [...html.matchAll(/<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => htmlVersTexte(m[1]!));
  return sortis.map((r, i) => ({ ...r, resume: resumes[i] ?? "" }));
}

/** Recherche web réelle (injectable pour les tests). Ne renvoie que du VÉRIFIABLE. */
export async function rechercherSurLeWeb(
  requete: string,
  options: { fetcher?: typeof fetch; gardeUrl?: (url: string) => Promise<URL>; limite?: number; delaiMs?: number } = {},
): Promise<SortieRecherche> {
  const propre = requete.trim();
  if (propre.length < 2) return { resultats: [], motifEchec: "Requête trop courte (2 caractères minimum)." };
  if (propre.length > 300) return { resultats: [], motifEchec: "Requête trop longue (300 caractères maximum)." };

  const gardeUrl = options.gardeUrl ?? assertPublicHttpUrl;
  const fetcher = options.fetcher ?? fetch;
  const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(propre)}`;
  let reponse: Response;
  try {
    await gardeUrl(endpoint); // le moteur lui-même doit passer le garde SSRF
    reponse = await fetcher(endpoint, { signal: AbortSignal.timeout(options.delaiMs ?? 10_000), method: "GET", headers: { "user-agent": "gen3ia-recherche" } });
  } catch (e) {
    return { resultats: [], motifEchec: `Recherche indisponible (${(e as Error).message.slice(0, 120)}) — aucune fabrication de résultat` };
  }
  if (!reponse.ok) return { resultats: [], motifEchec: `Moteur a répondu ${reponse.status} — aucune fabrication de résultat` };
  const html = (await reponse.text()).slice(0, 1_500_000);
  const bruts = parseResultatsDuckDuckGo(html).slice(0, options.limite ?? LIMITE_RESULTATS * 2);

  // garde SSRF sur CHAQUE URL candidate + déduplication par domaine
  const vus = new Set<string>();
  const resultats: ResultatRecherche[] = [];
  for (const brut of bruts) {
    try { await gardeUrl(brut.url); } catch { continue; } // cible privée → écartée silencieusement (sécurité)
    let domaine: string;
    try { domaine = new URL(brut.url).hostname; } catch { continue; }
    if (vus.has(domaine)) continue; // UNE source par domaine : diversité réelle
    vus.add(domaine);
    const fiabilite = evaluerSource({ url: brut.url, titre: brut.titre });
    resultats.push({ titre: brut.titre, url: brut.url, resume: brut.resume.slice(0, 400), fiabilite });
    if (resultats.length >= (options.limite ?? LIMITE_RESULTATS)) break;
  }
  return { resultats };
}
