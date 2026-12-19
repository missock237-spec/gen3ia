import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  CHARIOW_ESPACE_WIDGETS,
  CHARIOW_PLAN_WIDGETS,
  CHARIOW_STORE_DOMAIN,
  CHARIOW_TOPUP_WIDGET,
  WIDGET_SCRIPT_SRC,
  WIDGET_STYLE_HREF,
} from "./chariow-widgets-config";

/**
 * WIDGET DE PAIEMENT DIRECT CHARIOW — conventions du dépôt : vitest tourne en
 * Node SANS jsdom ni @testing-library/react (cf. components/media/). Les
 * données exportées (boutique, 3 produits payants, URLs loader) sont testées
 * par import direct depuis le module PUR chariow-widgets-config.ts ; le
 * mécanisme d'injection (scan one-shot du script Chariow, re-scan au
 * remontage React, dédoublonnage micro-tâche, CSP requise) et l'intégration
 * /billing sont verrouillés structurellement sur les sources.
 */

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

const WIDGET = "components/billing/chariow-widget.tsx";
const CONFIG = "components/billing/chariow-widgets-config.ts";
const MIDDLEWARE = "middleware.ts";
const BILLING_PAGE = "app/billing/page.tsx";

describe("produits de paiement direct (données pures exportées)", () => {
  it("pointe sur la boutique Chariow officielle Gen3ia", () => {
    expect(CHARIOW_STORE_DOMAIN).toBe("xdaagetk.mychariow.shop");
  });

  it("expose exactement les produits payants PUBLIÉS au bon prix (Pro / Atelier Complet)", () => {
    // NOUVEAU SYSTÈME : le widget Entreprise 325 000 F (prd_v76f5kjl) est
    // retiré tant que le nouveau produit 65 000 F n'est pas publié (le
    // checkout facture le prix boutique — jamais l'affichage) ; le produit
    // prd_646qpmge devient l'Atelier Complet (clé en main).
    expect(CHARIOW_PLAN_WIDGETS.map((w) => w.productId)).toEqual([
      "prd_svqonju7",
      "prd_646qpmge",
    ]);
    expect(CHARIOW_PLAN_WIDGETS).toHaveLength(2);
    for (const widget of CHARIOW_PLAN_WIDGETS) {
      expect(widget.label.length).toBeGreaterThan(0);
      expect(widget.note.length).toBeGreaterThan(0);
    }
    expect(CHARIOW_PLAN_WIDGETS.some((w) => w.productId === "prd_v76f5kjl")).toBe(false);
  });

  it("charge le loader officiel depuis js.chariowcdn.com (script + style)", () => {
    expect(WIDGET_SCRIPT_SRC).toBe("https://js.chariowcdn.com/v1/widget.min.js");
    expect(WIDGET_STYLE_HREF).toBe("https://js.chariowcdn.com/v1/widget.min.css");
  });

  it("cohérence avec la grille serveur (lib/billing/plans.ts = source de vérité)", async () => {
    const plans = await import("@/lib/billing/plans");
    const atelier = await import("@/lib/billing/atelier");
    delete process.env.CHARIOW_PLAN_PRO_PRODUCT_ID;
    delete process.env.CHARIOW_PLAN_ENTREPRISE_PRODUCT_ID;
    expect(plans.resolvePlanProductId("pro")).toBe("prd_svqonju7");
    expect(plans.resolvePlanProductId("entreprise")).toBeNull();
    // Le prix complet de l'Atelier (995 000 F) reste le produit prd_646qpmge.
    expect(atelier.resolveAtelierProductId("complet")).toBe("prd_646qpmge");
  });
});

describe("widget de recharge du wallet API (prd_llfosdp1, demande n°4)", () => {
  it("expose le produit de recharge avec le code d'embed officiel", () => {
    expect(CHARIOW_TOPUP_WIDGET.productId).toBe("prd_llfosdp1");
    expect(CHARIOW_TOPUP_WIDGET.label).toBe("Recharge Wallet API");
    expect(CHARIOW_TOPUP_WIDGET.label.length).toBeGreaterThan(0);
    expect(CHARIOW_TOPUP_WIDGET.note).toContain("webhook Chariow");
    // Recharge à MONTANT LIBRE : l'utilisateur choisit le montant sur la page
    // de paiement, le webhook crédite le montant réel de la vente.
    expect(CHARIOW_TOPUP_WIDGET.note).toContain("montant");
    // La recharge n'est PAS un plan : elle reste hors de la liste des 3 offres.
    expect(CHARIOW_PLAN_WIDGETS.map((w) => w.productId)).not.toContain(CHARIOW_TOPUP_WIDGET.productId);
  });

  it("cohérence avec le serveur : prd_llfosdp1 est le défaut de reconnaissance webhook", async () => {
    delete process.env.CHARIOW_TOPUP_PRODUCT_ID;
    const chariow = await import("@/lib/billing/chariow");
    expect(chariow.CHARIOW_TOPUP_PRODUCT_DEFAULT).toBe("prd_llfosdp1");
    expect(chariow.getChariowTopupProductId()).toBe(CHARIOW_TOPUP_WIDGET.productId);
  });

  it("surcharge env : CHARIOW_TOPUP_PRODUCT_ID remplace le défaut boutique", async () => {
    process.env.CHARIOW_TOPUP_PRODUCT_ID = "prd_remplacement";
    const chariow = await import("@/lib/billing/chariow");
    expect(chariow.getChariowTopupProductId()).toBe("prd_remplacement");
    delete process.env.CHARIOW_TOPUP_PRODUCT_ID;
  });
});

describe("widgets d'achat direct d'espace (licences permanentes 100/600 Go)", () => {
  it("expose exactement les deux produits espace publiés avec leurs quantités modifiées", () => {
    expect(CHARIOW_ESPACE_WIDGETS.map((w) => w.productId)).toEqual(["prd_645l06yr", "prd_vkequ0dn"]);
    expect(CHARIOW_ESPACE_WIDGETS.map((w) => w.label)).toEqual([
      "Espace 100 Go — 3 000 FCFA",
      "Espace 600 Go — 6 000 FCFA",
    ]);
    for (const widget of CHARIOW_ESPACE_WIDGETS) {
      expect(widget.note).toContain("PERMANENT");
      expect(widget.note).toContain("webhook Chariow");
      // Le rapprochement par e-mail est CRUCIAL (achat sans session plateforme).
      expect(widget.note).toContain("e-mail de ton compte Gen3ia");
    }
    // Hors grille : ni un plan, ni la recharge wallet.
    expect(CHARIOW_PLAN_WIDGETS.map((w) => w.productId)).not.toContain(CHARIOW_ESPACE_WIDGETS[0].productId);
    expect(CHARIOW_TOPUP_WIDGET.productId).not.toBe(CHARIOW_ESPACE_WIDGETS[0].productId);
  });

  it("cohérence avec le serveur : les 2 produits sont reconnus par lib/storage/licences", async () => {
    delete process.env.CHARIOW_ESPACE_100_PRODUCT_ID;
    delete process.env.CHARIOW_ESPACE_600_PRODUCT_ID;
    const licences = await import("@/lib/storage/licences");
    const [espace100, espace600] = CHARIOW_ESPACE_WIDGETS;
    expect(licences.resolveStorageLicenceForProduct(espace100.productId)?.id).toBe("espace-100");
    expect(licences.resolveStorageLicenceForProduct(espace600.productId)?.id).toBe("espace-600");
    // Quantités affichées = quantités accordées (pas de fausse promesse).
    expect(licences.STORAGE_LICENCES.map((l) => l.extraBytes)).toEqual([100 * 1024 ** 3, 600 * 1024 ** 3]);
  });

  it("la page /storage rend l'achat direct d'espace avec les widgets et l'avertissement e-mail", () => {
    const page = read("app/storage/page.tsx");
    expect(page).toContain("CHARIOW_ESPACE_WIDGETS");
    expect(page).toContain("ChariowWidget productId={widget.productId}");
    expect(page).toContain("Achat direct d&apos;espace — permanent");
    expect(page).toContain("e-mail de ton compte Gen3ia");
    // Le quota effectif affiché inclut les licences d'espace accordées.
    expect(page).toContain("licenceExtraBytes");
  });
});

describe("mécanisme d'injection (verrouillage structurel du composant)", () => {
  const source = read(WIDGET);

  it("rend la div officielle #chariow-widget avec les attributs du code d'embed", () => {
    expect(source).toContain('id="chariow-widget"');
    expect(source).toContain("data-product-id={productId}");
    expect(source).toContain("data-store-domain={storeDomain}");
    expect(source).toContain('data-style="tap"');
    expect(source).toContain('data-locale="fr"');
    expect(source).toContain('data-primary-color="#ffcc00"');
    expect(source).toContain('data-cta-animation="shine"');
  });

  it("injecte le loader après le rendu (useEffect) et délègue l'injection", () => {
    expect(source).toContain("useEffect(() => {");
    expect(source).toContain("programmerInjection()");
    expect(source).toContain("appendChild(script)");
    expect(source).toContain("appendChild(link)");
  });

  it("force le re-scan au remontage (retire le script existant avant réinjection)", () => {
    // Le script Chariow ne scanne qu'une fois : sans ce remove, un remontage
    // React laisserait les nouvelles divs vides.
    expect(source).toContain("getElementById(WIDGET_SCRIPT_ID)?.remove()");
    expect(source).toContain("script.id = WIDGET_SCRIPT_ID");
  });

  it("déduplique les injections par micro-tâche (N widgets → un seul scan)", () => {
    expect(source).toContain("injectionProgrammee");
    expect(source).toContain("setTimeout");
    expect(source).toContain("clearTimeout");
  });

  it("l'injection vit dans le composant client, pas dans le module de données", () => {
    // chariow-widgets-config.ts reste pur (importable en tests Node sans DOM).
    expect(read(CONFIG)).not.toContain("document.createElement");
    expect(read(CONFIG)).not.toContain("useEffect");
  });
});

describe("intégration page /billing + CSP forteresse", () => {
  it("la page billing rend les 3 widgets de paiement direct", () => {
    const page = read(BILLING_PAGE);
    expect(page).toContain("chariow-widget");
    expect(page).toContain("CHARIOW_PLAN_WIDGETS");
    expect(page).toContain("Paiement direct sur la boutique Chariow");
  });

  it("la carte GEN3IA WALLET intègre la recharge rapide du widget prd_llfosdp1", () => {
    const page = read(BILLING_PAGE);
    expect(page).toContain("Recharge rapide du wallet");
    expect(page).toContain("CHARIOW_TOPUP_WIDGET");
    expect(page).toContain("ChariowWidget productId={CHARIOW_TOPUP_WIDGET.productId}");
    // Note courte obligatoire : montant libre (choix utilisateur) + crédit
    // automatique par webhook sur le montant réel de la vente.
    expect(page).toContain("C&apos;est toi qui choisis le montant : saisis-le librement sur la page de paiement — le crédit est ajouté automatiquement à ton solde après paiement (webhook Chariow).");
    // Mention montant libre à côté du flux Mobile Money (checkout API).
    expect(page).toContain("Au montant de ton choix : sur la page de paiement Chariow, saisis librement le montant à recharger.");
    // Le flux de recharge existant (checkout API / Mobile Money) est conservé.
    expect(page).toContain("Recharger avec Chariow");
    // Repli boutique (CHARIOW_TOPUP_STORE_URL via /api/billing/wallet) en lien secondaire.
    expect(page).toContain("storeUrl");
    // DEMANDE PROPRIÉTAIRE (10-2026) : la recharge rapide est VISIBLE EN TOUT
    // TEMPS — plus aucun conditionnement {!free} autour du bloc widget (les
    // entrées d'argent réel restent opérationnelles en mode accès libre).
    expect(page).not.toMatch(/\{!free && \(\s*<div style=\{styles\.widgetsBlock\}/);
  });

  it("la CSP autorise le CDN widget (script + style) sans ouvrir le reste", () => {
    const csp = read(MIDDLEWARE);
    const scriptSrc = csp.match(/"script-src[^"]+"/)?.[0] ?? "";
    const styleSrc = csp.match(/"style-src[^"]+"/)?.[0] ?? "";
    const frameSrc = csp.match(/"frame-src[^"]+"/)?.[0] ?? "";
    const connectSrc = csp.match(/"connect-src[^"]+"/)?.[0] ?? "";
    expect(scriptSrc).toContain("https://js.chariowcdn.com");
    expect(styleSrc).toContain("https://js.chariowcdn.com");
    expect(frameSrc).toContain("js.chariowcdn.com");
    expect(frameSrc).toContain("*.mychariow.shop");
    expect(connectSrc).toContain("js.chariowcdn.com");
    expect(connectSrc).toContain("*.mychariow.shop");
  });
});
