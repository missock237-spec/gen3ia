import type { Metadata } from "next";
import Link from "next/link";

import { BetaNotice } from "@/components/legal/beta-notice";

export const metadata: Metadata = {
  title: "Conditions générales d'utilisation",
  description:
    "Conditions générales d'utilisation de la plateforme Gen3ia : compte, agents IA, portefeuille, version bêta, responsabilité et résiliation.",
};

/**
 * CGU — CONDITIONS GÉNÉRALES D'UTILISATION DE GEN3IA.
 *
 * Page publique statique (aucune donnée utilisateur, aucun IO) : le contenu
 * juridique est structuré en sections et rendu côté serveur. Les engagements
 * décrits reflètent le comportement RÉEL de la plateforme documenté dans le
 * code : validation humaine des actions sensibles, portefeuille à l'usage
 * (Chariow), suppression de compte automatisée, moteur IA 100 % interne.
 * La page /privacy (RGPD) est la page sœur pour les données personnelles.
 */

const SECTIONS: Array<{ title: string; body: string[] }> = [
  {
    title: "1. Éditeur du service",
    body: [
      "Le service Gen3ia (« la plateforme ») est édité et exploité par Gen3ia AI Studio (« l'éditeur »), joignable via l'adresse de contact indiquée sur la page de connexion. L'éditeur est seul responsable de l'exploitation technique et commerciale de la plateforme.",
      "Les présentes conditions générales d'utilisation (« CGU ») encadrent l'accès à la plateforme et son utilisation par toute personne physique ou morale (« l'utilisateur » ou « vous »).",
    ],
  },
  {
    title: "2. Objet et acceptation",
    body: [
      "Les CGU ont pour objet de définir les modalités d'accès et d'utilisation de la plateforme : conversation avec l'IA Gen3, création et exécution d'agents autonomes, entraînement du moteur, génération de médias et de documents, connecteurs externes, portefeuille et facturation.",
      "L'utilisation de la plateforme vaut acceptation pleine et entière des présentes CGU. À l'inscription, une case de validation explicite vous demande d'accepter les CGU et la politique de confidentialité avant la création du compte.",
      "Les CGU sont complétées par la politique de confidentialité (protection de vos données personnelles), accessible à tout moment depuis le pied de page et le menu de compte.",
    ],
  },
  {
    title: "3. Version bêta",
    body: [
      "La plateforme est proposée en VERSION BÊTA. Elle est en cours de développement actif : des fonctionnalités peuvent être modifiées, suspendues ou retirées sans préavis, et des interruptions ou anomalies peuvent survenir.",
      "En utilisant la version bêta, vous reconnaissez que le service est fourni « en l'état », sans garantie d'exactitude, d'exhaustivité ou de continuité, et que les résultats produits par les agents (textes, images, documents, exécutions) peuvent être imparfaits. Vous acceptez de vérifier tout résultat avant de l'utiliser dans un contexte professionnel ou juridique.",
      "Ne fournissez à la plateforme aucune donnée dont la perte vous serait préjudiciable sans en conserver une copie. Exportez vos artefacts importants régulièrement.",
    ],
  },
  {
    title: "4. Accès au service et compte",
    body: [
      "La création d'un compte est gratuite et nécessite une adresse e-mail valide (ou un compte Google/GitHub). Vous vous engagez à fournir des informations exactes et à ne pas usurper l'identité d'un tiers.",
      "Vous êtes responsable de la confidentialité de vos identifiants et de toute activité réalisée depuis votre compte. Signalez immédiatement tout accès non autorisé via l'adresse de contact.",
      "L'accès à certaines surfaces avancées (administration, orchestration du système d'agents) est réservé : un compte standard ne dispose que des espaces documentés dans l'interface. Toute tentative de contournement des mécanismes de sécurité (liste blanche d'accès, limitation de débit, isolation des comptes) est interdite.",
    ],
  },
  {
    title: "5. Engagements de l'utilisateur",
    body: [
      "Vous vous engagez à utiliser la plateforme conformément aux lois et règlements applicables, à la dignité humaine et aux droits des tiers. Sont notamment interdits : la génération ou la diffusion de contenus illégaux, haineux, diffamatoires ou portant atteinte à la vie privée ; l'injection de données auxquelles vous n'avez pas de droit ; l'usage du service pour porter atteinte à des systèmes informatiques tiers ; la revente non autorisée de l'accès.",
      "Les actions sensibles des agents (exécution d'outils externes, écritures, publications, dépenses) sont soumises à une validation humaine : vous êtes seul responsable des approbations que vous accordez.",
      "L'éditeur peut suspendre tout compte contrevenant aux présentes CGU, sans préjudice des recours légaux.",
    ],
  },
  {
    title: "6. Agents IA et intelligence artificielle",
    body: [
      "Les capacités d'intelligence artificielle sont exécutées par le moteur neuronal interne Gen3 : vos conversations et vos demandes ne sont transmises à AUCUN fournisseur de modèle externe.",
      "Un agent peut planifier et exécuter des tâches à votre demande, y compris après validation d'un plan. Les actions critiques restent soumises à votre approbation et sont journalisées dans un registre d'audit.",
      "L'IA peut commettre des erreurs ou ne pas savoir : la plateforme est conçue pour assumer franchement ses limites plutôt que d'inventer des réponses. Vous restez responsable de l'interprétation et de l'usage des résultats.",
    ],
  },
  {
    title: "7. Services payants — portefeuille et facturation",
    body: [
      "L'exécution de certaines tâches est facturée à l'usage via un portefeuille intégré (solde en XAF ou EUR). Le rechargement s'effectue exclusivement via notre partenaire de paiement Chariow ; Gen3ia ne stocke jamais vos coordonnées bancaires.",
      "Les consommations sont comptabilisées par exécution et détaillées dans l'espace facturation. Le solde de démonstration offert à l'inscription n'a aucune valeur monétaire.",
      "Les rechargements sont traités par Chariow selon ses propres conditions ; toute demande de remboursement s'adresse à l'éditeur via l'adresse de contact et sera examinée au cas par cas, conformément aux obligations de consommation applicables.",
    ],
  },
  {
    title: "8. Propriété intellectuelle",
    body: [
      "La plateforme (logiciels, interfaces, marques, corpus, modèles et documents associés) est protégée par le droit de la propriété intellectuelle. Aucune licence d'exploitation commerciale du code ou des modèles n'est accordée par les présentes CGU.",
      "Vous conservez l'intégralité des droits sur les contenus que vous déposez et sur les artefacts produits pour votre compte. Vous accordez à l'éditeur la licence technique limitée nécessaire à l'hébergement et à l'exécution de ces contenus dans le cadre du service.",
      "Il vous est interdit d'extraire, de reconstruire ou d'entraîner un modèle concurrent à partir des poids et du corpus du moteur Gen3 sans autorisation écrite de l'éditeur.",
    ],
  },
  {
    title: "9. Données personnelles",
    body: [
      "Le traitement de vos données personnelles est décrit dans la politique de confidentialité (RGPD) : données collectées, bases légales, sous-traitants (Firebase/Google, Chariow), durées de conservation, vos droits et la suppression automatisée du compte.",
      "En cas de contradiction entre les présentes CGU et la politique de confidentialité au sujet des données personnelles, cette dernière prévaut.",
    ],
  },
  {
    title: "10. Disponibilité et support",
    body: [
      "L'éditeur s'efforce d'assurer une disponibilité élevée (état du service mesuré publiquement sur la page « État du service ») et des déploiements rapides. La version bêta n'offre toutefois aucune garantie contractuelle de continuité de service.",
      "Des maintenances peuvent être programmées ou subies (dépendances cloud, opérations de maintenance). Les incidents majeurs sont annoncés sur la page d'état.",
    ],
  },
  {
    title: "11. Limitation de responsabilité",
    body: [
      "Dans les limites autorisées par la loi, l'éditeur n'est pas responsable des dommages indirects : perte de données (hors suppression du fait de l'éditeur), perte d'exploitation, préjudice commercial ou de réputation, conséquences de décisions prises sur la base des sorties des agents.",
      "La responsabilité totale de l'éditeur, toutes causes confondues, est limitée au montant des sommes effectivement payées par l'utilisateur à la plateforme au cours des douze (12) mois précédant le fait générateur.",
      "Rien dans les présentes CGU n'exclut les responsabilités qui ne peuvent être limitées par la loi (notamment en cas de faute lourde ou dolosive, ou de dommage corporel).",
    ],
  },
  {
    title: "12. Suspension et résiliation",
    body: [
      "Vous pouvez cesser d'utiliser la plateforme à tout moment et supprimer votre compte depuis le menu de compte (« Supprimer le compte »). La suppression est définitive et automatisée : profil, portefeuille, agents, exécutions, documents et conversations sont effacés.",
      "L'éditeur peut suspendre ou résilier votre accès en cas de violation manifeste des présentes CGU, de fraude ou de risque pour la sécurité de la plateforme, en vous en informant sauf impossibilité légale ou technique.",
      "Les dispositions qui doivent survivre à la résiliation (propriété intellectuelle, limitation de responsabilité, droit applicable) lui survivent.",
    ],
  },
  {
    title: "13. Modification des CGU",
    body: [
      "L'éditeur peut faire évoluer les présentes CGU pour suivre l'évolution du service ou de la réglementation. La date de dernière mise à jour est indiquée en tête de page.",
      "Les modifications importantes (facturation, garanties, responsabilité) sont signalées dans l'interface avant leur entrée en vigueur. La poursuite de l'utilisation après publication vaut acceptation ; en cas de désaccord, supprimez votre compte.",
    ],
  },
  {
    title: "14. Droit applicable et litiges",
    body: [
      "Les présentes CGU sont soumises au droit camerounais, pays d'établissement de l'éditeur. Pour les utilisateurs établis dans l'Union européenne, les protections impératives du RGPD leur sont reconnues conformément à la politique de confidentialité.",
      "En cas de litige, une solution amiable sera recherchée en priorité via l'adresse de contact. À défaut d'accord amiable, les tribunaux compétents du ressort de l'éditeur seront saisis, sous réserve des règles impératives de compétence protectrices du consommateur.",
    ],
  },
  {
    title: "15. Contact",
    body: [
      "Toute question relative aux présentes CGU peut être adressée à l'éditeur via l'adresse de contact indiquée sur la page de connexion, depuis l'e-mail utilisé pour votre inscription.",
      "Pour toute question portant sur vos données personnelles, consultez la politique de confidentialité : votre demande y est traitée dans un délai maximum de trente (30) jours.",
    ],
  },
];

export default function CguPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-5 py-10 md:py-14">
      <p className="g3-eyebrow">Cadre contractuel</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">
        Conditions générales d&apos;utilisation
      </h1>
      <p className="mt-3 text-sm leading-6 text-[var(--g3-muted)]">
        Dernière mise à jour : décembre 2026. Les présentes CGU encadrent
        l&apos;accès à Gen3ia et son utilisation. Elles se lisent avec la{" "}
        <Link href="/privacy" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          politique de confidentialité
        </Link>
        .
      </p>

      <div className="mt-6">
        <BetaNotice />
      </div>

      <div className="mt-8 space-y-8">
        {SECTIONS.map((section) => (
          <section key={section.title} aria-labelledby={section.title.replace(/[^a-zA-Z0-9]/g, "-")}>
            <h2 id={section.title.replace(/[^a-zA-Z0-9]/g, "-")} className="text-lg font-bold">
              {section.title}
            </h2>
            <div className="mt-2 space-y-3">
              {section.body.map((paragraph, index) => (
                <p key={index} className="text-sm leading-7 text-[var(--g3-muted)]">
                  {paragraph}
                </p>
              ))}
            </div>
          </section>
        ))}
      </div>

      <p className="mt-10 text-sm text-[var(--g3-muted)]">
        Une question sur ces conditions ?{" "}
        <Link href="/faq" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          Consultez la FAQ
        </Link>
        .
      </p>
    </div>
  );
}
