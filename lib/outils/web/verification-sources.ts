/**
 * VÉRIFICATION DES SOURCES GEN3 — fiabilité mesurable d'une source citée
 * (demande propriétaire 2026-12-04 : « améliore la vérification des sources »).
 *
 * HONNÊTETÉ : tout est local et déterministe — aucun score magique. Le
 * score agrège des critères VÉRIFIABLES (HTTPS, domaine réputé, fraîcheur,
 * propriétés de l'URL, redondance entre sources). Une source inconnue n'est
 * PAS fausse : son verdict est « à vérifier » avec les motifs explicites.
 */

export interface SourceCitee {
  readonly url: string;
  /** Date de publication/révision ISO si connue (facultatif). */
  readonly date?: string;
  /** Titre annoncé (utilisée pour repérer les titres biaisés/clickbait). */
  readonly titre?: string;
}

export interface VerdictSource {
  readonly score: number; // 0..1
  readonly verdict: "fiable" | "acceptable" | "à vérifier" | "douteuse";
  readonly motifs: readonly string[];
  readonly urlPropre: string;
  readonly domaine: string;
}

/** Domaines réputés (références documentaires reconnues) — liste fermée et citable. */
const DOMAINES_REPUTES = new Set([
  "wikipedia.org", "www.wikipedia.org", "fr.wikipedia.org", "en.wikipedia.org",
  "developer.mozilla.org", "mdn.dev", "w3.org", "whatwg.org", "ietf.org", "rfc-editor.org",
  "arxiv.org", "doi.org", "ieee.org", "acm.org", "nature.com", "science.org",
  "nist.gov", "cve.org", "cve.mitre.org", "github.com", "docs.github.com",
  "owasp.org", "krebsonsecurity.com",
]);
const TLD_ADMINISTRATIFS = [".gov", ".edu", ".gouv.fr", ".europa.eu", ".int"];

/** Nettoie une URL : retire les paramètres de suivi (utm_*, fbclid, gclid…). */
export function purifierUrl(brut: string): string {
  try {
    const u = new URL(brut);
    for (const cle of [...u.searchParams.keys()]) {
      if (cle.toLowerCase().startsWith("utm_") || ["fbclid", "gclid", "mc_cid", "mc_eid", "ref_src"].includes(cle.toLowerCase())) {
        u.searchParams.delete(cle);
      }
    }
    return u.toString();
  } catch {
    return brut;
  }
}

/** Évalue la fiabilité d'une source citée (0 = douteuse, 1 = exemplaire). */
export function evaluerSource(source: SourceCitee): VerdictSource {
  const motifs: string[] = [];
  let score = 0.4; // base neutre : inconnu mais pas accusé
  let urlPropre = source.url;
  let domaine = "";
  let https = false;

  try {
    const u = new URL(source.url);
    urlPropre = purifierUrl(source.url);
    domaine = u.hostname;
    https = u.protocol === "https:";
    if (https) { score += 0.15; motifs.push("HTTPS présent"); }
    else { score -= 0.2; motifs.push("⚠️ HTTP non chiffré — contenu altérable en transit"); }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(domaine)) { score -= 0.25; motifs.push("⚠️ Hôte en IP brute (pas de nom de domaine vérifiable)"); }
    const reputee = DOMAINES_REPUTES.has(domaine) || TLD_ADMINISTRATIFS.some((t) => domaine.endsWith(t));
    if (reputee) { score += 0.25; motifs.push("Domaine réputé (référence documentaire)"); }
    else motifs.push("Domaine non catalogué — vérification humaine recommandée");
    if (u.searchParams.size > 6) { score -= 0.05; motifs.push("Nombre anormal de paramètres d'URL"); }
    if (["bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly"].includes(domaine)) {
      score -= 0.1; motifs.push("Raccourcisseur d'URL — destination à étendre avant vérification");
    }
  } catch {
    return { score: 0, verdict: "douteuse", motifs: ["URL malformée ou absente — source inutilisable"], urlPropre: source.url, domaine: "" };
  }

  if (source.date) {
    const t = Date.parse(source.date);
    if (!Number.isNaN(t)) {
      const ans = (Date.now() - t) / 31_557_600_000;
      if (ans < 0) { motifs.push("⚠️ Date dans le futur — incohérence"); score -= 0.2; }
      else if (ans <= 2) { score += 0.15; motifs.push(`Source récente (${Math.round(ans * 12)} mois)`); }
      else { motifs.push(`Source ancienne (${Math.round(ans)} ans) — vérifier l'actualité`); score -= Math.min(0.15, (ans - 2) * 0.03); }
    } else motifs.push("Date illisible — fraîcheur inconnue");
  } else motifs.push("Aucune date — fraîcheur inconnue");

  if (source.titre) {
    if (/!\s|vous ne (croirez|crois)|choqué|incroyable|wow/i.test(source.titre)) {
      score -= 0.15; motifs.push("Titre à tendance clickbait — prudence sur le contenu");
    }
  }

  score = Math.max(0, Math.min(1, score));
  const verdict: VerdictSource["verdict"] = score >= 0.75 ? "fiable" : score >= 0.55 ? "acceptable" : score >= 0.35 ? "à vérifier" : "douteuse";
  return { score: Math.round(score * 100) / 100, verdict, motifs, urlPropre, domaine };
}

/** Croisement : plusieurs sources indépendantes sur le même sujet renforcent la confiance. */
export function croiserSources(sources: readonly SourceCitee[]): {
  domaines: number; redondance: boolean; verdict: "confirmé" | "mono-source" | "insuffisant"; detail: VerdictSource[];
} {
  const detail = sources.map(evaluerSource);
  const domaines = new Set(detail.map((d) => d.domaine).filter(Boolean));
  const moyenne = detail.length ? detail.reduce((a, d) => a + d.score, 0) / detail.length : 0;
  const verdict = detail.length === 0 ? "insuffisant" : domaines.size >= 2 && moyenne >= 0.5 ? "confirmé" : domaines.size === 1 ? "mono-source" : "insuffisant";
  return { domaines: domaines.size, redondance: domaines.size >= 2, verdict, detail };
}
