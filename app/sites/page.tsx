import type { Metadata } from "next";
import Link from "next/link";

import SitesGenerateur from "@/components/neural/sites-generateur";

/**
 * /sites — GEN3 GÉNÉRATION DE SITES WEB ET D'APPS (it.169 — dataset
 * sites_web : 336 exemples d'entraînement, 14 archétypes × 8 industries).
 *
 * Page PUBLIQUE (aucune donnée utilisateur, aucun secret) : gen3 compose
 * directement dans le navigateur un site web AUTONOME (un seul fichier HTML
 * responsive, accessible, SEO, dark mode) et le module TSX équivalent —
 * déterministe, sans évaluation, zéro requête serveur par exemple.
 */

export const metadata: Metadata = {
  title: "gen3 génération de sites web et d'apps | Gen3ia",
  description:
    "Décrivez votre projet : gen3 génère un site complet et autonome (HTML responsive, accessible, SEO, dark mode) ou un module TSX — directement dans votre navigateur, déterministe, sans service IA externe.",
};

export default function PageSites() {
  return (
    <div className="min-h-full bg-[var(--g3-bg)] text-[var(--g3-text)]">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
        {/* En-tête */}
        <header className="space-y-2">
          <p className="text-xs uppercase tracking-widest text-[var(--g3-accent, #6c7bff)]">
            Génération de sites — it.169
          </p>
          <h1 className="text-2xl font-semibold sm:text-3xl">
            gen3 génère votre site web ou votre app
          </h1>
          <p className="text-sm leading-relaxed text-[var(--g3-muted, #8b8b9e)]">
            Entraîné sur le dataset <code>sites_web</code> (14 archétypes × 8 industries, tokens de
            design par secteur) : gen3 compose un site complet — un seul fichier HTML autonome à
            publier tel quel — et le module React/TSX équivalent. Tout s&apos;exécute localement dans
            votre navigateur : aucune donnée envoyée, aucun service IA externe.
          </p>
          <p className="text-sm">
            Vous cherchez du code composant par composant ? Rendez-vous sur{" "}
            <Link href="/code" className="underline">
              gen3 développement web
            </Link>
            .
          </p>
        </header>

        {/* Générateur */}
        <SitesGenerateur />
      </div>
    </div>
  );
}
