/**
 * GARDE 48ᵉ (it.80 — demande propriétaire, trace 1a198553ec1dce61 : « via le
 * navigateur, si un utilisateur demande de créer un site ou une app, gen3
 * doit lui générer du code ») — ÉTENDUE it.169 (dataset sites_web : 14
 * familles + export HTML autonome) — LE GÉNÉRATEUR SUR DEMANDE EST
 * DÉTERMINISTE, SÛR ET HONNÊTE.
 *
 * Cette garde verrouille :
 *  1. la DÉTERMINISME : même demande → code octet-pour-octet identique
 *     (TSX ET export HTML) ;
 *  2. la COUVERTURE : les 14 familles annoncées produisent toutes un module
 *     exporté complet (et l'index des familles affiché à l'utilisateur y
 *     correspond exactement) ;
 *  3. la SÉCURITÉ : aucun identifieur/texte utilisateur ne peut casser le
 *     code ni le HTML généré (sanitisation mesurée : accents, injection de
 *     guillemets/balises, échappement HTML complet, repli « App ») ;
 *  4. les OPTIONS : accessibilité (aria/labels) et sauvegarde locale
 *     (localStorage) n'apparaissent QUE si demandées, et localStorage n'est
 *     proposé QUE pour les familles à état persistable ;
 *  5. l'HONNÊTETÉ : le code généré ne contient NI eval NI new Function
 *     (CSP sans unsafe-eval), les notes déclarent le cadre appri et le
 *     repli explicite quand le nom n'est pas exploitable ;
 *  6. l'EXPORT HTML (it.169) : viewport + clamp() + lang fr + dark mode
 *     présents, script inline sans eval, tokens de design appliqués.
 */

import { describe, expect, it } from "vitest";

import {
  TYPES_PROJET,
  echapperHtml,
  famillesCouvertes,
  genererCodeSite,
  genererSiteHtmlComplet,
  identifieurNom,
  nomAffiche,
  tokensIndustrie,
  type OptionsProjet,
  type TypeProjet,
} from "./generateur-sites";

const LES_FAMILLES = Object.keys(TYPES_PROJET) as TypeProjet[];

function options(type: TypeProjet, partiel: Partial<OptionsProjet> = {}): OptionsProjet {
  return { type, nom: "Café Goma", contexte: "next", accessibilite: true, stockageLocal: true, ...partiel };
}

describe("GARDE 48ᵉ — déterminisme et couverture des 14 familles", () => {
  it("la même demande produit un code OCTET-POUR-OCTET identique (déterminisme)", () => {
    for (const type of LES_FAMILLES) {
      const a = genererCodeSite(options(type, { nom: "Clinique Nkolo" }));
      const b = genererCodeSite(options(type, { nom: "Clinique Nkolo" }));
      expect(b.code).toBe(a.code);
      expect(b.instruction).toBe(a.instruction);
    }
  });

  it("chaque famille produit un module exporté complet et cohérent avec son contexte", () => {
    for (const type of LES_FAMILLES) {
      const next = genererCodeSite(options(type, { contexte: "next" }));
      const react = genererCodeSite(options(type, { contexte: "react" }));
      expect(next.code).toContain("export default function");
      expect(react.code).toContain("export default function");
      expect(next.code.length).toBeGreaterThan(600);
      expect(next.fichier.startsWith("app/")).toBe(true);
      expect(react.fichier.startsWith("components/")).toBe(true);
      // l'identifieur du composant est dérivé du nom (PascalCase, accents retirés)
      expect(next.code).toContain("CafeGoma");
    }
  });

  it("l'index des familles affiché à l'utilisateur correspond EXACTEMENT aux types couverts", () => {
    expect(famillesCouvertes()).toEqual(LES_FAMILLES.map((t) => TYPES_PROJET[t].label));
    expect(LES_FAMILLES).toHaveLength(14);
  });
});

describe("GARDE 48ᵉ — sécurité : aucune entrée utilisateur ne casse le code généré", () => {
  it("les accents et signes sont retirés de l'identifieur (mesuré)", () => {
    expect(identifieurNom("Café Goma")).toBe("CafeGoma");
    expect(identifieurNom("clinique nkolo")).toBe("CliniqueNkolo");
    expect(identifieurNom("!!!")).toBe("App"); // repli honnête
    expect(identifieurNom("")).toBe("App");
    expect(identifieurNom("3 ateliers")).toBe("Ateliers"); // chiffres en tête retirés
  });

  it("les guillemets, antislashs, chevrons et esperluettes sont NEUTRALISÉS dans le nom affiché", () => {
    const nom = nomAffiche('Cafe" \\ ` Goma</h1><script>alert(1)</script>&co\'');
    expect(nom).not.toContain('"');
    expect(nom).not.toContain("\\");
    expect(nom).not.toContain("`");
    expect(nom).not.toContain("<");
    expect(nom).not.toContain(">");
    expect(nom).not.toContain("&");
    expect(nom).not.toContain("'");
    const resultat = genererCodeSite(options("site-vitrine", { nom: 'x"y`z<w>&\'' }));
    // le code généré ne contient aucun guillemet double parasite issu du nom
    expect(resultat.code).not.toContain('x"y');
  });

  it("le nom affiché est borné (48 caractères) et le repli « Mon site » s'applique", () => {
    expect(nomAffiche("A".repeat(200)).length).toBeLessThanOrEqual(48);
    expect(nomAffiche("   ")).toBe("Mon site");
  });

  it("le code généré ne contient NI eval NI new Function (CSP sans unsafe-eval)", () => {
    for (const type of LES_FAMILLES) {
      const r = genererCodeSite(options(type));
      expect(r.code).not.toContain("eval(");
      expect(r.code).not.toContain("new Function");
      expect(r.code).not.toContain("${"); // aucun gabarit évalué dans le code livré
    }
  });
});

describe("GARDE 48ᵉ — options : accessibilité et sauvegarde locale mesurées", () => {
  it("l'option accessibilité ajoute aria/labels — et leur absence les retire", () => {
    const avec = genererCodeSite(options("formulaire-contact", { accessibilite: true }));
    const sans = genererCodeSite(options("formulaire-contact", { accessibilite: false }));
    expect(avec.code).toContain("aria-describedby");
    expect(sans.code).not.toContain("aria-describedby");
    expect(avec.instruction).not.toBe(sans.instruction);
  });

  it("localStorage n'apparaît QUE si demandé ET pour une famille à état persistable", () => {
    for (const type of LES_FAMILLES) {
      const fiche = TYPES_PROJET[type];
      const avec = genererCodeSite(options(type, { stockageLocal: true }));
      const sans = genererCodeSite(options(type, { stockageLocal: false }));
      if (fiche.avecEtatPersistable) {
        expect(avec.code).toContain("localStorage");
        expect(sans.code).not.toContain("localStorage");
      } else {
        // famille sans état : l'option n'introduit JAMAIS de localStorage
        expect(avec.code).not.toContain("localStorage");
        expect(sans.code).not.toContain("localStorage");
      }
    }
  });

  it("les notes déclarent honnêtement le cadre appri et le repli « App »", () => {
    const r = genererCodeSite(options("site-vitrine", { nom: "!!!", contexte: "next" }));
    const jointes = r.notes.join("\n");
    expect(jointes).toContain("cadre appri");
    expect(jointes).toContain("App");
    // et le code utilise bien le repli
    expect(r.code).toContain("App");
  });
});

describe("GARDE 48ᵉ étendue it.169 — export HTML autonome (site livrable)", () => {
  it("le HTML est déterministe octet-pour-octet", () => {
    for (const type of LES_FAMILLES) {
      const a = genererSiteHtmlComplet({ type, nom: "Clinique Nkolo", industrie: "sante" });
      const b = genererSiteHtmlComplet({ type, nom: "Clinique Nkolo", industrie: "sante" });
      expect(b.html).toBe(a.html);
    }
  });

  it("le document est complet : doctype, viewport, lang fr, description SEO, dark mode", () => {
    const r = genererSiteHtmlComplet({
      type: "site-vitrine",
      nom: "Café Goma",
      industrie: "restauration",
      description: "Le meilleur café de la ville.",
    });
    expect(r.html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(r.html).toContain('<html lang="fr">');
    expect(r.html).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    expect(r.html).toContain("clamp(");
    expect(r.html).toContain("prefers-color-scheme: dark");
    expect(r.html).toContain('name="description" content="Le meilleur café de la ville."');
    expect(r.html).toContain("#c2410c"); // accent restauration du dataset
    expect(r.fichier.endsWith(".html")).toBe(true);
    expect(r.html).toContain("Aller au contenu"); // lien d'évitement a11y
  });

  it("aucun script généré n'utilise eval, new Function ni gestionnaire d'attribut", () => {
    for (const type of LES_FAMILLES) {
      const r = genererSiteHtmlComplet({ type, nom: "Café Goma" });
      expect(r.html).not.toContain("eval(");
      expect(r.html).not.toContain("new Function");
      expect(r.html).not.toContain("onclick=");
      expect(r.html).not.toContain("onsubmit=");
    }
  });

  it("la description utilisateur est ÉCHAPPÉE (aucune injection de balise possible)", () => {
    const r = genererSiteHtmlComplet({
      type: "site-vitrine",
      nom: "Café Goma",
      description: '"><script>alert(1)</script><meta name="x" content="',
    });
    expect(r.html).not.toContain('<script>alert(1)</script>');
    expect(r.html).toContain("&lt;script&gt;");
  });

  it("les tokens de design changent avec l'industrie (dataset sites_web mesuré)", () => {
    const sante = genererSiteHtmlComplet({ type: "clinique", nom: "Clinique Nkolo", industrie: "sante" });
    const tech = genererSiteHtmlComplet({ type: "clinique", nom: "Clinique Nkolo", industrie: "tech" });
    expect(sante.html).toContain("#0d9488");
    expect(tech.html).toContain("#6c7bff");
    expect(tokensIndustrie("sante").style).toBe("serein");
    expect(tokensIndustrie("inconnue").style).toBe("moderne"); // repli tech honnête
  });

  it("echapperHtml neutralise les cinq caractères dangereux (mesuré)", () => {
    const e = echapperHtml(`&<>"'`);
    expect(e).toBe("&amp;&lt;&gt;&quot;&#39;");
  });
});
