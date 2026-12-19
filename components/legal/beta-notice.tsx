import Link from "next/link";

/**
 * MENTION BÊTA — bandeau de transparence réutilisable.
 *
 * Le service est en version bêta : la mention est affichée sur les surfaces
 * publiques qui présentent le produit (vitrine, CGU) et à l'inscription.
 * Elle remplit deux rôles :
 *  1. transparence commerciale honnête (aucune promesse de continuité
 *     contractuelle en bêta — cf. CGU §3 et §10) ;
 *  2. expectation management : invite à garder une copie des artefacts
 *     importants.
 *
 * Composant serveur (aucun état) : rend un bandeau discret « warning » du
 * thème Aurora (variables --g3-warning-*), compatible clair/sombre.
 */
export function BetaNotice({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--g3-warning-soft)] bg-[var(--g3-warning-soft)] px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-[var(--g3-warning-strong)]"
        title="Gen3ia est en version bêta : fonctionnalités en évolution continue."
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        </svg>
        Bêta
      </span>
    );
  }

  return (
    <aside
      role="note"
      aria-label="Version bêta"
      className="rounded-2xl border border-[var(--g3-warning-soft)] bg-[var(--g3-warning-soft)] px-5 py-4 text-sm leading-6 text-[var(--g3-warning-strong)]"
    >
      <p className="font-bold">Gen3ia est en version bêta.</p>
      <p className="mt-1 text-[var(--g3-muted)]">
        La plateforme évolue en continu : des fonctionnalités peuvent changer
        sans préavis et les résultats des agents sont à vérifier avant usage
        professionnel. Conservez une copie de vos artefacts importants —{" "}
        <Link href="/cgu" className="font-semibold underline underline-offset-2">
          voir les conditions d&apos;utilisation
        </Link>
        .
      </p>
    </aside>
  );
}
