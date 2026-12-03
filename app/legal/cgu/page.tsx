import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Conditions générales d'utilisation",
  description:
    "Conditions générales d'utilisation de Gen3ia : statut bêta, compte, portefeuille FCFA, agents IA, responsabilité et résiliation.",
};

const SECTIONS: Array<{ title: string; body: string[] }> = [
  {
    title: "1. Objet et acceptation",
    body: [
      "Les présentes conditions générales d'utilisation (« CGU ») encadrent l'accès et l'usage de Gen3ia (« la plateforme »), une plateforme d'agents d'intelligence artificielle permettant de créer des agents, de leur confier des missions, et de produire des artefacts (documents, images, interfaces, analyses). L'inscription et l'utilisation de la plateforme emportent acceptation sans réserve des présentes CGU.",
      "Si vous n'acceptez pas ces CGU, vous ne devez pas créer de compte ni utiliser la plateforme. Pour toute question, écrivez depuis l'adresse email de votre compte à l'adresse de contact indiquée sur la page de connexion.",
    ],
  },
  {
    title: "2. Statut bêta — Information préalable essentielle",
    body: [
      "Gen3ia est en phase BÊTA fermée. Cela signifie concrètement : des interruptions de service sont possibles ; des fonctionnalités peuvent évoluer, être suspendues ou supprimées sans préavis ; les capacités du moteur IA sont annoncées avec leurs limites réelles et mesurées (voir la page Vocation et la page Mentions bêta) ; aucune garantie de continuité, de résultat ni de délai n'est fournie pendant cette période.",
      "Le moteur Gen3 répond avec honnêteté : lorsqu'il ne sait pas ou ne peut pas faire, il le déclare plutôt que d'inventer une réponse. Vous reconnaissez que les sorties du moteur (textes, documents, images, sons) doivent être relues et validées par vous avant tout usage professionnel, juridique ou médical.",
    ],
  },
  {
    title: "3. Compte utilisateur",
    body: [
      "L'accès aux fonctions de la plateforme nécessite un compte (email/mot de passe, Google ou GitHub). Vous vous engagez à fournir des informations exactes, à préserver la confidentialité de vos identifiants et à notifier immédiatement tout accès non autorisé.",
      "Vous êtes responsable de l'activité réalisée depuis votre compte, y compris par les agents que vous configurez. La suppression du compte est décrite dans la politique de confidentialité ; elle entraîne la perte définitive de vos contenus.",
    ],
  },
  {
    title: "4. Services fournis",
    body: [
      "La plateforme fournit notamment : des agents IA configurables, des missions d'exécution avec plans et approbations humaines, une bibliothèque d'artefacts (documents bureautiques, images, interfaces, pages web), une compréhension multimodale locale (analyse d'images, lecture de documents, transcription vocale, catégorisation visuelle), et une mémoire par agent.",
      "Les capacités réellement disponibles sont décrites sur la page Capacités et évoluent pendant la bêta. Certaines fonctionnalités avancées (média photoréaliste, voix réaliste) reposent sur des fournisseurs tiers configurables et peuvent être indisponibles ; dans ce cas, les générateurs locaux structurels prennent le relais et le niveau de réalisme effectif vous est toujours affiché honnêtement.",
    ],
  },
  {
    title: "5. Portefeuille, tarifs et paiements",
    body: [
      "La consommation des agents est facturée depuis un portefeuille prépayé en francs CFA (FCFA/XAF). Le rechargement s'effectue via notre partenaire de paiement Chariow ; les coordonnées bancaires sont traitées exclusivement par ce partenaire et ne transitent jamais par Gen3ia.",
      "Les plans d'abonnement (le cas échéant) et les grilles de consommation affichées dans la plateforme s'appliquent aux opérations réalisées. Les réservations de capacité (escrow) sont débitées au lancement d'une mission et ajustées à son résultat : les montants non consommés sont restitués à votre portefeuille. Aucun remboursement n'est automatique pour du travail validé ; une demande de remboursement peut être déposée dans les trente (30) jours suivant un incident de facturation, elle sera traitée au cas par cas pendant la bêta.",
    ],
  },
  {
    title: "6. Utilisation acceptable",
    body: [
      "Il est interdit d'utiliser la plateforme ou ses agents : pour des activités illégales ; pour produire ou diffuser des contenus haineux, violents, discriminatoires, sexuels impliquant des mineurs, ou portant atteinte aux droits de tiers ; pour usurper une identité ou imiter la voix d'une personne sans son consentement explicite ; pour tenter d'extraire, contourner ou détourner les mécanismes de sécurité, de facturation ou de contrôle d'accès ; pour sonder, scanner ou surcharger l'infrastructure (notamment par automatisation excessive des API).",
      "Nous suspendons immédiatement tout compte en cas d'usage interdit constaté. Les actions sensibles des agents (exécution d'outils, navigation, arrêts d'urgence) sont journalisées dans un registre d'audit à des fins de sécurité.",
    ],
  },
  {
    title: "7. Propriété intellectuelle",
    body: [
      "La plateforme, son moteur Gen3, son code, son architecture et sa documentation sont la propriété de l'éditeur et protégés par le droit d'auteur. Aucune licence n'est concédée sur ces éléments au-delà du droit d'usage de la plateforme.",
      "Les contenus que vous importez restent votre propriété. Les artefacts produits par vos agents à votre demande (documents, images, interfaces) vous sont cédés aux fins d'utilisation de votre choix, dans la mesure permise par la loi ; vous restez responsable de leur usage et de leur conformité. Le cerveau Gen3 est entraîné sur des corpus internes déclarés : les artefacts ne reproduisent pas de contenu tiers protégé à votre insu.",
    ],
  },
  {
    title: "8. Disponibilité et support",
    body: [
      "Pendant la bêta, la plateforme est fournie en l'état, sans engagement de temps de disponibilité (pas de SLA). Les incidents majeurs sont tracés publiquement dans le dépôt du projet (issues de surveillance), et l'état du service est consultable sur la page de statut.",
      "Le support est assuré par email pendant la bêta, sans délai contractuel de réponse.",
    ],
  },
  {
    title: "9. Responsabilité",
    body: [
      "La plateforme ne fournit pas de conseils juridiques, médicaux, financiers ou professionnels ; les sorties des agents sont des assistants de travail à valider par vous. L'éditeur ne saurait être tenu responsable des dommages indirects (perte de données non exportées, perte d'exploitation, préjudice commercial) résultant de l'usage de la plateforme.",
      "En tout état de cause, pendant la période bêta et sauf faute lourde, la responsabilité totale de l'éditeur est plafonnée aux montants effectivement payés et non consommés sur votre portefeuille au cours des douze (12) derniers mois.",
    ],
  },
  {
    title: "10. Résiliation",
    body: [
      "Vous pouvez cesser d'utiliser la plateforme et supprimer votre compte à tout moment. L'éditeur peut suspendre ou résilier l'accès d'un compte en cas de violation des présentes CGU, après notification quand cela est possible.",
      "En cas de résiliation, les droits d'accès cessent immédiatement ; les montants restant sur le portefeuille sont restitués sur demande dans un délai de trente (30) jours, déduction faite des consommations validées.",
    ],
  },
  {
    title: "11. Évolution des CGU",
    body: [
      "Les présentes CGU peuvent être modifiées pour refléter l'évolution du service. Les utilisateurs sont notifiés des changements substantiels via la plateforme ; la poursuite de l'utilisation après notification vaut acceptation de la version révisée.",
    ],
  },
  {
    title: "12. Droit applicable",
    body: [
      "Les présentes CGU sont rédigées en français. Elles sont soumises au droit applicable au siège de l'éditeur, sous réserve des dispositions impératives de la loi de protection du consommateur applicable à votre lieu de résidence. En cas de litige, une solution amiable sera recherchée avant toute action judiciaire.",
      "Document fourni pour la phase bêta : l'éditeur reste responsable de sa validation juridique définitive avant l'ouverture commerciale.",
    ],
  },
];

export default function CguPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-5 py-10 md:py-14">
      <p className="g3-eyebrow">Cadre d'utilisation</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">
        Conditions générales d&apos;utilisation
      </h1>
      <p className="mt-3 text-sm leading-6 text-[var(--g3-muted)]">
        Dernière mise à jour : décembre 2026. Ces conditions encadrent
        l&apos;accès et l&apos;usage de Gen3ia pendant la phase bêta. Elles
        complètent la{" "}
        <Link href="/privacy" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          politique de confidentialité
        </Link>{" "}
        et la{" "}
        <Link href="/legal/mentions-beta" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          mention bêta
        </Link>
        .
      </p>

      <div className="mt-8 space-y-8">
        {SECTIONS.map((section) => (
          <section key={section.title} aria-labelledby={section.title.replace(/[^a-zA-Z0-9]/g, "-")}>
            <h2 id={section.title.replace(/[^a-zA-Z0-9]/g, "-")} className="text-lg font-bold">
              {section.title}
            </h2>
            <div className="mt-2 space-y-3">
              {section.body.map((paragraph, index) => (
                <p key={index} className="text-sm leading-7 text-neutral-700">
                  {paragraph}
                </p>
              ))}
            </div>
          </section>
        ))}
      </div>

      <p className="mt-10 text-sm text-[var(--g3-muted)]">
        Une question sur ces conditions ?{" "}
        <Link href="/dashboard" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          Revenir à votre espace
        </Link>
        .
      </p>
    </div>
  );
}
