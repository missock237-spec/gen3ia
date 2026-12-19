import AuthButtons from "@/components/auth/AuthButtons";
import EmailAuthForm from "@/components/auth/EmailAuthForm";
import { AuthAuroraAside } from "@/components/auth/auth-aurora-aside";
import Link from "next/link";

/**
 * Route /signup : alias de /login pour les liens "Creer un compte".
 * V2 « Aurora OS » : split-screen premium, panneau aurora à gauche.
 * Le formulaire integre les onglets Se connecter / S'inscrire.
 */
export default function SignupPage() {
  return (
    <div className="grid min-h-full lg:grid-cols-[1.05fr_1fr]">
      <AuthAuroraAside />

      <div className="relative flex items-center justify-center overflow-hidden p-6">
        <div className="aurora opacity-60" aria-hidden="true" />
        <section className="relative w-full max-w-md">
          <div className="mb-8">
            <p className="g3-eyebrow">Gen3ia · Interface V2</p>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-3xl font-bold text-[var(--g3-text)]">
              Créez votre compte
            </h1>
            <p className="mt-2 text-sm text-[var(--g3-muted)]">
              Une minute suffit : toutes les fonctionnalités de la plateforme
              sont immédiatement accessibles après votre inscription.
            </p>
          </div>

          <div className="g3-gradient-border p-6 shadow-[0_30px_90px_-40px_var(--g3-primary)]">
            <EmailAuthForm />

            <div className="my-6 flex items-center gap-3 text-xs text-[var(--g3-muted)]">
              <span className="h-px flex-1 bg-[var(--g3-border)]" />
              ou continuer avec
              <span className="h-px flex-1 bg-[var(--g3-border)]" />
            </div>

            <AuthButtons />
          </div>

          <p className="mt-6 text-center text-xs text-[var(--g3-muted)]">
            Gratuit · Facturation à l&apos;usage (XAF / EUR) · Actions sensibles
            toujours validées par un humain.
          </p>

          <div className="mt-3 space-y-1.5 text-center text-xs text-[var(--g3-faint)]">
            <p>
              Gen3ia est en version bêta : fonctionnalités en évolution
              continue, conservez une copie de vos artefacts importants.
            </p>
            <p>
              En créant votre compte, vous acceptez les{" "}
              <Link href="/cgu" className="underline underline-offset-2 hover:text-[var(--g3-muted)]">conditions d&apos;utilisation</Link>
              {" "}et la{" "}
              <Link href="/privacy" className="underline underline-offset-2 hover:text-[var(--g3-muted)]">politique de confidentialité</Link>
              .
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
