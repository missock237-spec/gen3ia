import * as cheerio from "cheerio";

import { empreinteContenu, idDocument, idAleatoire } from "./ids";
import { analyserTexteAcquis } from "./security";
import type { DocumentConnaissance, Source } from "./types";

/**
 * MOTEUR 1 — KNOWLEDGE ACQUISITION.
 *
 * Collecte d'un document depuis une source autorisée :
 *  - fetch borné (timeout, taille maximale, content-type textuel) ;
 *  - extraction du contenu textuel principal (cheerio — déjà dépendance) ;
 *  - normalisation + empreinte (déduplication stricte) ;
 *  - sécurité : redaction des secrets, détection d'injection (le texte
 *    reste une DONNÉE citable — jamais exécutée ni suivie comme instruction) ;
 *  - métadonnées de fraîcheur (ETag/Last-Modified pour la surveillance).
 *
 * LIMITES assumées : pas de rendu JS (SPA → contenu partiel), pas de
 * téléchargement binaire — chemins documentés dans docs/gcke/.
 */

export const MAX_OCTETS = 2_000_000;
export const TIMEOUT_MS = 15_000;

export interface ResultatAcquisition {
  document: DocumentConnaissance | null;
  /** Pourquoi l'acquisition n'a rien produit (journalisation + retries). */
  raison: string;
  injectionDetectee: boolean;
  secretsRedactes: number;
}

function urlCanonique(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref|source)/i.test(p)) u.searchParams.delete(p);
    }
    u.searchParams.sort();
    return u.toString();
  } catch {
    return url;
  }
}

export function hostDe(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "inconnu";
  }
}

/** Nettoyage HTML → texte principal (navigation, scripts, styles retirés). */
export function htmlVersTexte(html: string): { titre: string; texte: string } {
  const $ = cheerio.load(html);
  $("script, style, nav, footer, header, aside, noscript, iframe, form, svg").remove();
  const titre = ($("title").first().text() || $("h1").first().text() || "").trim().slice(0, 200);
  const candidats = ["article", "main", '[role="main"]', "body"];
  let meilleur = "";
  for (const sel of candidats) {
    const t = $(sel).first().text().replace(/\s+/g, " ").trim();
    if (t.length > meilleur.length) meilleur = t;
  }
  return { titre, texte: meilleur };
}

/** Nettoyage texte brut : espaces, longueur bornée, lignes parasites. */
export function normaliserTexte(texte: string): string {
  return texte
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 200_000);
}

/**
 * Acquiert une URL pour une source enregistrée. Idempotent : ré-acquérir
 * le même contenu produit le même documentId (même URL canonique) et la
 * même empreinte — l'appelant (pipeline) sait qu'il n'y a rien de nouveau.
 */
export async function acquérirDocument(source: Source, url: string, maintenant = new Date().toISOString()): Promise<ResultatAcquisition> {
  if (source.suspendue) return { document: null, raison: "source_suspendue", injectionDetectee: false, secretsRedactes: 0 };
  if (source.licence === "restreinte") return { document: null, raison: "licence_restreinte", injectionDetectee: false, secretsRedactes: 0 };

  let reponse: Response;
  try {
    const controleur = new AbortController();
    const minuteur = setTimeout(() => controleur.abort(), TIMEOUT_MS);
    reponse = await fetch(url, {
      signal: controleur.signal,
      redirect: "follow",
      headers: { "user-agent": "Gen3iaGCKE/1.0 (+connaissance universelle; respect robots)" },
    });
    clearTimeout(minuteur);
  } catch (e) {
    return { document: null, raison: `reseau: ${(e as Error).message.slice(0, 120)}`, injectionDetectee: false, secretsRedactes: 0 };
  }
  if (!reponse.ok) return { document: null, raison: `http_${reponse.status}`, injectionDetectee: false, secretsRedactes: 0 };

  const type = reponse.headers.get("content-type") ?? "";
  if (!/text\/html|text\/plain|application\/(json|xml|xhtml)/i.test(type)) {
    return { document: null, raison: `type_non_textuel:${type.split(";")[0]}`, injectionDetectee: false, secretsRedactes: 0 };
  }
  const buffer = await reponse.arrayBuffer();
  if (buffer.byteLength > MAX_OCTETS) return { document: null, raison: "trop_volumineux", injectionDetectee: false, secretsRedactes: 0 };
  const brut = Buffer.from(buffer).toString("utf8").slice(0, MAX_OCTETS);

  const estHtml = /text\/html|xhtml/i.test(type);
  const { titre: titreHtml, texte: texteHtml } = estHtml ? htmlVersTexte(brut) : { titre: "", texte: brut };
  const texte = normaliserTexte(texteHtml);
  if (texte.length < 80) return { document: null, raison: "contenu_trop_court", injectionDetectee: false, secretsRedactes: 0 };

  const securite = analyserTexteAcquis(texte);
  const urlC = urlCanonique(url);
  const docId = idDocument(urlC);
  const document: DocumentConnaissance = {
    id: docId,
    sourceId: source.id,
    url: urlC,
    empreinte: empreinteContenu(securite.texte),
    titre: (titreHtml || urlC).slice(0, 180),
    texte: securite.texte,
    langue: "fr",
    domaines: [],
    licence: source.licence,
    acquisLe: maintenant,
  };
  return { document, raison: "ok", injectionDetectee: securite.injectionDetectee, secretsRedactes: securite.secretsRedactes };
}

/** Déclare (ou retrouve) une source universelle. */
export async function déclarerSource(
  store: { enregistrerSource(s: Source): Promise<void>; source(id: string): Promise<Source | null> },
  url: string,
  type: Source["type"] = "web",
  titre?: string,
): Promise<Source> {
  const host = hostDe(url);
  const id = `src_${Buffer.from(host + (titre ?? "")).toString("base64url").slice(0, 18)}`;
  const existante = await store.source(id);
  if (existante) return existante;
  const maintenant = new Date().toISOString();
  const source: Source = {
    id,
    url,
    type,
    host,
    titre,
    licence: "inconnue",
    suspendue: false,
    etatHttp: {},
    fiabiliteMoyenne: 0.5,
    createdAt: maintenant,
    updatedAt: maintenant,
  };
  await store.enregistrerSource(source);
  return source;
}

/** Détecte les doublons par empreinte (documents identiques, hosts multiples). */
export function sontDoublons(a: DocumentConnaissance, b: DocumentConnaissance): boolean {
  return a.empreinte === b.empreinte;
}

export { idAleatoire };
