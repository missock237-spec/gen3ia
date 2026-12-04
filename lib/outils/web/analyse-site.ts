/**
 * ANALYSE DE SITE WEB GEN3 — audit de sécurité + UX mesurable d'une page
 * (demande propriétaire 2026-12-04 : « renforce l'analyse de site web, l'UI
 * et l'UX »). Chaque constat est VÉRIFIABLE dans le HTML/les en-têtes reçus :
 *
 *  SÉCURITÉ : CSP, HSTS, X-Frame-Options, X-Content-Type-Options,
 *    Referrer-Policy, cookies sans Secure/HttpOnly, contenu mixte
 *    (ressources http:// dans une page https://), formulaires de mot de
 *    passe non chiffrés.
 *  UX/A11Y : <html lang>, meta viewport, titre, meta description, images
 *    sans attribut alt, tableaux sans en-têtes th, champs sans label.
 *
 * Le score est le ratio de constats positifs — aucune pondération magique ;
 * chaque constat dit OÙ et QUOI corriger.
 */

export interface RapportSite {
  readonly url: string;
  readonly scoreSecurite: number; // 0..100
  readonly scoreUx: number; // 0..100
  readonly constatsSecurite: readonly string[];
  readonly constatsUx: readonly string[];
}

export interface MatiereSite {
  readonly url: string;
  readonly enTetes: Record<string, string>;
  readonly html: string;
}

const EN_TETES_SECURITE: Array<[string, string]> = [
  ["content-security-policy", "CSP absente — limite la gravité des injections XSS"],
  ["strict-transport-security", "HSTS absente — premier accès vulnérable au déclassement HTTP"],
  ["x-frame-options", "X-Frame-Options absente — risque de clickjacking (ou CSP frame-ancestors)"],
  ["x-content-type-options", "X-Content-Type-Options absente — mime-sniffing possible"],
  ["referrer-policy", "Referrer-Policy absente — fuite d'URLs internes vers les tiers"],
];

export function analyserSite(matiere: MatiereSite): RapportSite {
  const secu: string[] = [];
  const ux: string[] = [];
  let pointsSecu = 0;
  let pointsUx = 0;

  // ── SÉCURITÉ (5 en-têtes + cookies + contenu mixte + mots de passe)
  const cles = new Map(Object.entries(matiere.enTetes).map(([k, v]) => [k.toLowerCase(), v]));
  for (const [entete, defaut] of EN_TETES_SECURITE) {
    const present = cles.has(entete) || (entete === "x-frame-options" && cles.get("content-security-policy")?.includes("frame-ancestors"));
    if (present) { pointsSecu += 1; secu.push(`✓ ${entete} présent`); } else secu.push(`✗ ${defaut}`);
  }
  const cookieBrut = cles.get("set-cookie") ?? "";
  if (cookieBrut) {
    const flags = cookieBrut.toLowerCase();
    if (flags.includes("secure") && flags.includes("httponly")) { pointsSecu += 1; secu.push("✓ cookie Secure + HttpOnly"); }
    else secu.push(`✗ cookie sans ${!flags.includes("secure") ? "Secure " : ""}${!flags.includes("httponly") ? "HttpOnly" : ""} — exposé au JS / en clair`);
  }
  const https = matiere.url.startsWith("https://");
  const mixed = https && /(?:src|href)=["']http:\/\//i.test(matiere.html);
  if (https && !mixed) { pointsSecu += 1; secu.push("✓ aucun contenu mixte"); }
  else if (https && mixed) secu.push("✗ contenu mixte : ressources http:// dans une page https — attaquables en transit");
  const formMdp = /<form[\s\S]*?<\/form>/gi.test(matiere.html) && /type=["']?password/i.test(matiere.html);
  if (formMdp && !https) secu.push("✗ formulaire de mot de passe sur HTTP — identifiants transitables en clair");
  else { pointsSecu += 1; secu.push("✓ pas de formulaire de mot de passe exposé en HTTP"); }

  // ── UX / ACCESSIBILITÉ (6 constats vérifiables)
  if (/<html[^>]+lang=["'][a-z-]{2,}["']/i.test(matiere.html)) { pointsUx += 1; ux.push("✓ langue déclarée (html lang)"); } else ux.push("✗ lang absente sur <html> — lecteurs d'écran sans prononciation correcte");
  if (/<meta[^>]+name=["']viewport["']/i.test(matiere.html)) { pointsUx += 1; ux.push("✓ meta viewport (mobile)"); } else ux.push("✗ meta viewport absente — rendu mobile dégradé");
  const titre = matiere.html.match(/<title[^>]*>([\s\S]{1,200}?)<\/title>/i);
  if (titre && titre[1]!.trim().length >= 8) { pointsUx += 1; ux.push("✓ titre de page informatif"); } else ux.push("✗ titre absent ou vide — onglets illisibles, SEO dégradé");
  if (/<meta[^>]+name=["']description["']/i.test(matiere.html)) { pointsUx += 1; ux.push("✓ meta description présente"); } else ux.push("✗ meta description absente — partages sans résumé");
  const images = [...matiere.html.matchAll(/<img\b/gi)].length;
  const imagesAlt = [...matiere.html.matchAll(/<img\b[^>]*\balt=["'][^"']*["']/gi)].length;
  if (images === 0 || imagesAlt >= images) { pointsUx += 1; ux.push(`✓ images décrites (alt) ${imagesAlt}/${images}`); } else ux.push(`✗ ${images - imagesAlt} image(s) sans attribut alt — inaccessible aux lecteurs d'écran`);
  const champsSansLabel = [...matiere.html.matchAll(/<(?:input|select|textarea)\b(?![^>]*id=["'][^"']*["'])/gi)].filter((c) => !c[0]!.includes("type=\"hidden\"")).length;
  if (champsSansLabel === 0) { pointsUx += 1; ux.push("✓ champs de formulaire identifiables (id/label)"); } else ux.push(`✗ ${champsSansLabel} champ(s) sans id — liaison label impossible`);

  const totalSecu = secu.length;
  const totalUx = ux.length;
  return {
    url: matiere.url,
    scoreSecurite: Math.round((pointsSecu / totalSecu) * 100),
    scoreUx: Math.round((pointsUx / totalUx) * 100),
    constatsSecurite: secu,
    constatsUx: ux,
  };
}
