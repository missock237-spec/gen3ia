import "server-only";

import * as cheerio from "cheerio";

import { assertPublicHttpUrl } from "@/lib/security/url-safety";
import { extrairePageHtml } from "@/lib/recherche-web/extraction/extraction-page";
import { rendreHtmlAvecChromium } from "@/lib/recherche-web/extraction/navigation-playwright";

/* ------------------------------------------------------------------ */
/* MOTEUR DU NAVIGATEUR WEB GEN3                                        */
/* ------------------------------------------------------------------ */
/* Demande propriétaire 2026-12-17 : « ajoute un navigateur web à gen3 »  */
/* — UN moteur réel, partagé :                                           */
/*   · GEN3 (serveur) l'utilise pour ouvrir/lire une page quand c'est     */
/*     nécessaire (lecture des liens, vérification des sources) ;        */
/*   · les UTILISATEURS l'utilisent via la page /navigateur, ouverte      */
/*     quand gen3 envoie un lien : le clic ouvre la page DANS gen3        */
/*     (vue lecture + liens de la page navigables dans le navigateur).   */
/*                                                                       */
/* RÉEL : fetch HTTP(S) authentique, redirections suivies (chaque saut    */
/* revalidé), extraction structurée réelle (Cheerio, même extracteur que */
/* la recherche web), liens de la page résolus, repli Chromium réel       */
/* pour les pages à rendu JavaScript. Aucune simulation.                  */
/*                                                                       */
/* SÉCURITÉ : la garde SSRF du dépôt (assertPublicHttpUrl : hôtes        */
/* privés/loopback/metadata interdits, DNS réel vérifié) s'applique à    */
/* l'URL demandée ET à chaque redirection ; ports web uniquement ;        */
/* taille et durée plafonnées.                                            */

/** Codes d'erreur canoniques du navigateur (mappés en HTTP par la route). */
export type CodeErreurNavigateur =
  | "URL_INVALIDE"
  | "HOTE_PRIVE"
  | "PORT_REFUSE"
  | "REDIRECTIONS_EXCESSIVES"
  | "DUREE_DEPASSEE"
  | "RESEAU";

export class ErreurNavigateur extends Error {
  constructor(
    public readonly code: CodeErreurNavigateur,
    message: string,
  ) {
    super(message);
    this.name = "ErreurNavigateur";
  }
}

/** Un lien extrait de la page visitée. */
export interface LienPage {
  /** URL absolue résolue (http/https uniquement). */
  href: string;
  /** Texte de l'ancre (nettoyé, tronqué à 120 caractères). */
  texte: string;
  /** true si le lien quitte le site visité (autre origine). */
  externe: boolean;
}

/** Une page réellement visitée par le navigateur gen3. */
export interface PageNaviguee {
  /** URL demandée au départ. */
  urlDemandee: string;
  /** URL finale après redirections suivies. */
  urlFinale: string;
  /** Statut HTTP de la réponse finale. */
  statutHttp: number;
  /** statutHttp en 2xx/3xx (page atteinte). */
  ok: boolean;
  /** Chemin de rendu réellement utilisé. */
  methode: "http" | "chromium";
  contentType: string;
  titre?: string;
  description?: string;
  auteur?: string;
  datePublication?: string;
  /** Texte lisible de la page (plafonné à `maxCaracteres`). */
  texte: string;
  /** Liens de la page (plafonnés à `maxLiens`) — navigation interne du navigateur. */
  liens: LienPage[];
  /** true si le contenu a été coupé (taille/temps plafonnés). */
  tronque: boolean;
  /** Note explicite (contenu non textuel, page maigre…) — honnêteté. */
  note?: string;
  dureeMs: number;
}

export interface OptionsVisite {
  /** Délai total par requête HTTP (défaut 25 000 ms). */
  timeoutMs?: number;
  /** Octets de réponse max (défaut 2 Mo) — au-delà, tronqué et signalé. */
  maxOctets?: number;
  /** Caractères de texte max (défaut 20 000). */
  maxCaracteres?: number;
  /** Liens max extraits (défaut 200). */
  maxLiens?: number;
  /** Tenter le rendu Chromium si la page HTTP est maigre (défaut true). */
  renduChromium?: boolean;
  /** Réservé aux TESTS : autoriser loopback/privés (serveur local de fixture). */
  autoriserLocalhost?: boolean;
}

const USER_AGENT =
  "gen3ia-Navigateur/1.0 (+https://gen3ia.online ; navigateur intégré gen3)";
const SAUTS_REDIRECTION_MAX = 5;
/** Ports web autorisés (absent, 80, 443) — le navigateur ne pilote pas
 *  des services internes exotiques. */
function portAutorise(url: URL): boolean {
  return url.port === "" || url.port === "80" || url.port === "443";
}

/** Valide une URL de saut (schéma, garde SSRF, port web). */
async function validerSaut(url: string, autoriserLocalhost: boolean): Promise<URL> {
  let urlParsee: URL;
  try {
    urlParsee = new URL(url);
  } catch {
    throw new ErreurNavigateur("URL_INVALIDE", "URL malformée ou illisible.");
  }
  if (urlParsee.protocol !== "http:" && urlParsee.protocol !== "https:") {
    throw new ErreurNavigateur("URL_INVALIDE", "Seuls les schémas http et https sont autorisés.");
  }
  // Mode TESTS uniquement : serveur de fixture sur loopback (port éphémère)
  // — la garde SSRF complète est ignorée, y compris la restriction de port.
  if (autoriserLocalhost) return urlParsee;
  if (!portAutorise(urlParsee)) {
    throw new ErreurNavigateur("PORT_REFUSE", "Port non autorisé : le navigateur ne visite que les ports web (80, 443).");
  }
  try {
    return await assertPublicHttpUrl(urlParsee.toString());
  } catch (error) {
    const motif = error instanceof Error ? error.message : "hôte refusé";
    throw new ErreurNavigateur(
      "HOTE_PRIVE",
      `Hôte non autorisé (privé, local ou irrésoluble) : ${motif}`,
    );
  }
}

/** Décodage du corps selon le charset annoncé (réel : latin1 soutenu). */
function decoderCorps(octets: Uint8Array, contentType: string): string {
  const match = /charset=([\w-]+)/i.exec(contentType);
  const etiquettes = match ? [match[1], "utf-8"] : ["utf-8"];
  for (const etiquette of etiquettes) {
    try {
      return new TextDecoder(etiquette, { fatal: true }).decode(octets);
    } catch {
      /* charset annoncé mensonger : essai suivant */
    }
  }
  return new TextDecoder("utf-8").decode(octets);
}

/** Lecture PLAFONNÉE du corps : la lecture s'arrête réellement à maxOctets
 *  (au lieu de télécharger un fichier de 3 Gio pour rien). */
async function lireCorpsLimite(
  reponse: Response,
  maxOctets: number,
): Promise<{ octets: Uint8Array; tronque: boolean }> {
  if (!reponse.body) return { octets: new Uint8Array(), tronque: false };
  const lecteur = reponse.body.getReader();
  const morceaux: Uint8Array[] = [];
  let total = 0;
  let tronque = false;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    if (value) {
      const restant = maxOctets - total;
      if (value.byteLength > restant) {
        morceaux.push(value.slice(0, restant));
        total += restant;
        tronque = true;
        await lecteur.cancel().catch(() => {});
        break;
      }
      morceaux.push(value);
      total += value.byteLength;
    }
  }
  const fusion = new Uint8Array(total);
  let curseur = 0;
  for (const morceau of morceaux) {
    fusion.set(morceau, curseur);
    curseur += morceau.byteLength;
  }
  return { octets: fusion, tronque };
}

/** Extraction RÉELLE des liens d'un document HTML (Cheerio) : résolus en
 *  absolu, http(s) uniquement, dédupliqués, plafonnés. */
export function extraireLiensPage(html: string, urlBase: string, maxLiens = 200): LienPage[] {
  const $ = cheerio.load(html);
  const base = new URL(urlBase);
  const vus = new Set<string>();
  const liens: LienPage[] = [];
  $("a[href]").each((_, el) => {
    if (liens.length >= maxLiens) return false;
    const brut = ($(el).attr("href") ?? "").trim();
    if (!brut || brut.startsWith("#") || /^(javascript|mailto|data|tel):/i.test(brut)) return;
    let absolu: URL;
    try {
      absolu = new URL(brut, base);
    } catch {
      return;
    }
    if (absolu.protocol !== "http:" && absolu.protocol !== "https:") return;
    absolu.hash = ""; // les ancres ne sont pas des pages distinctes
    const href = absolu.toString();
    if (vus.has(href)) return;
    vus.add(href);
    const texte = $(el).text().replace(/\s+/g, " ").trim().slice(0, 120);
    liens.push({ href, texte, externe: absolu.origin !== base.origin });
  });
  return liens;
}

/** La page HTTP est un coquillage JS (texte maigre + scripts abondants) →
 *  le rendu Chromium vaut la peine d'être tenté. */
function pageMaigre(html: string, texte: string): boolean {
  const scripts = (html.match(/<script/gi) ?? []).length;
  return texte.length < 400 && scripts >= 3;
}

/**
 * VISITE RÉELLE d'une page web par le navigateur gen3.
 * Redirections suivies et revalidées (SSRF à chaque saut), corps plafonné,
 * extraction structurée + liens, repli Chromium réel si besoin.
 */
export async function visiterUrl(urlDemandee: string, options: OptionsVisite = {}): Promise<PageNaviguee> {
  const debut = Date.now();
  const {
    timeoutMs = 25_000,
    maxOctets = 2_000_000,
    maxCaracteres = 20_000,
    maxLiens = 200,
    renduChromium = true,
    autoriserLocalhost = false,
  } = options;

  const nettoye = urlDemandee.trim();
  if (nettoye.length > 2048) {
    throw new ErreurNavigateur("URL_INVALIDE", "URL trop longue (max 2048 caractères).");
  }
  let urlCourante = await validerSaut(nettoye, autoriserLocalhost);

  let reponse: Response | null = null;
  let sauts = 0;
  for (;;) {
    const controleur = new AbortController();
    const minuteur = setTimeout(() => controleur.abort(), timeoutMs);
    let reponseLocale: Response;
    try {
      reponseLocale = await fetch(urlCourante.toString(), {
        redirect: "manual",
        signal: controleur.signal,
        headers: {
          "User-Agent": USER_AGENT,
          "Accept-Language": "fr,fr-FR;q=0.9,en;q=0.5",
          Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
        },
      });
    } catch (error) {
      clearTimeout(minuteur);
      if (error instanceof Error && error.name === "AbortError") {
        throw new ErreurNavigateur("DUREE_DEPASSEE", `Page inaccessible : délai de ${timeoutMs} ms dépassé.`);
      }
      throw new ErreurNavigateur(
        "RESEAU",
        `Page inaccessible : ${error instanceof Error ? error.message : "erreur réseau"}`,
      );
    }
    clearTimeout(minuteur);

    // Redirection : chaque saut est revalidé (anti-rebond vers l'intranet).
    if ([301, 302, 303, 307, 308].includes(reponseLocale.status)) {
      const location = reponseLocale.headers.get("location");
      if (!location) {
        reponse = reponseLocale;
        break;
      }
      sauts += 1;
      if (sauts > SAUTS_REDIRECTION_MAX) {
        throw new ErreurNavigateur("REDIRECTIONS_EXCESSIVES", `Plus de ${SAUTS_REDIRECTION_MAX} redirections suivies.`);
      }
      let cible: URL;
      try {
        cible = new URL(location, urlCourante);
      } catch {
        throw new ErreurNavigateur("RESEAU", "Redirection illisible (en-tête Location invalide).");
      }
      await reponseLocale.body?.cancel().catch(() => {});
      urlCourante = await validerSaut(cible.toString(), autoriserLocalhost);
      continue;
    }

    reponse = reponseLocale;
    break;
  }
  if (!reponse) throw new ErreurNavigateur("RESEAU", "Aucune réponse obtenue.");

  const contentType = (reponse.headers.get("content-type") ?? "application/octet-stream").toLowerCase();
  const { octets, tronque: tronqueOctets } = await lireCorpsLimite(reponse, maxOctets);
  const corps = decoderCorps(octets, contentType);
  const statutHttp = reponse.status;
  const urlFinale = urlCourante.toString();
  const ok = statutHttp >= 200 && statutHttp < 400;

  const base: PageNaviguee = {
    urlDemandee: nettoye,
    urlFinale,
    statutHttp,
    ok,
    methode: "http",
    contentType,
    titre: undefined,
    description: undefined,
    auteur: undefined,
    datePublication: undefined,
    texte: "",
    liens: [],
    tronque: tronqueOctets,
    dureeMs: 0,
  };

  const estHtml = contentType.includes("text/html") || contentType.includes("xhtml");

  if (estHtml) {
    const extraite = extrairePageHtml(corps, nettoye, urlFinale);
    base.titre = extraite.titre;
    base.description = extraite.description;
    base.auteur = extraite.auteur;
    base.datePublication = extraite.datePublication;
    base.texte = extraite.texte.slice(0, maxCaracteres);
    base.tronque = base.tronque || extraite.texte.length > maxCaracteres;
    base.liens = extraireLiensPage(corps, urlFinale, maxLiens);

    // Repli Chromium RÉEL pour les pages à rendu JavaScript : la page HTTP
    // maigre (coquillage de scripts) est re-rendue par Chromium si dispo.
    if (renduChromium && pageMaigre(corps, base.texte)) {
      try {
        const htmlRendu = await rendreHtmlAvecChromium(urlFinale, 20_000);
        const extraiteRendue = extrairePageHtml(htmlRendu, nettoye, urlFinale);
        if (extraiteRendue.texte.length > base.texte.length) {
          base.methode = "chromium";
          base.titre = extraiteRendue.titre ?? base.titre;
          base.description = extraiteRendue.description ?? base.description;
          base.auteur = extraiteRendue.auteur ?? base.auteur;
          base.datePublication = extraiteRendue.datePublication ?? base.datePublication;
          base.texte = extraiteRendue.texte.slice(0, maxCaracteres);
          base.tronque = base.tronque || extraiteRendue.texte.length > maxCaracteres;
          base.liens = extraireLiensPage(htmlRendu, urlFinale, maxLiens);
        }
      } catch {
        // Chromium indisponible ou en échec : la page HTTP reste la vérité.
        base.note = "Rendu JavaScript indisponible : contenu HTTP brut servi.";
      }
    }
  } else if (/^(text\/|application\/(json|xml|\+json|\+xml))/.test(contentType)) {
    base.texte = corps.slice(0, maxCaracteres);
    base.tronque = base.tronque || corps.length > maxCaracteres;
    base.titre = base.titre || urlFinale.split("/").pop()?.slice(0, 120) || urlFinale;
  } else {
    base.note =
      "Contenu non textuel (image, PDF, vidéo ou binaire) : la vue lecture du navigateur ne peut pas l'afficher.";
  }

  base.dureeMs = Date.now() - debut;
  return base;
}
