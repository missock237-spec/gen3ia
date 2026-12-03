import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Mention bêta — limites connues du service",
  description:
    "Gen3ia est en bêta : capacités réelles, limites mesurées, honnêteté des réponses et état de disponibilité du service.",
};

const SECTIONS: Array<{ title: string; body: string[] }> = [
  {
    title: "1. Ce que signifie « bêta » ici",
    body: [
      "Gen3ia est un service en développement actif, ouvert à un nombre limité d'utilisateurs. Le service peut être indisponible, incomplet ou modifié à tout moment. Nous publions l'état réel du service (page Statut) et les incidents majeurs sont suivis publiquement dans le dépôt du projet.",
      "Utiliser la bêta, c'est accepter des interruptions et des évolutions, en échange d'un accès précoce et d'un influence directe sur le produit.",
    ],
  },
  {
    title: "2. Honnêteté des réponses : ce que le moteur fait et ne fait pas",
    body: [
      "Le moteur Gen3 est un réseau de neurones à impulsions calculé 100 % localement, entraîné sur des corpus internes déclarés. Concrètement : lorsqu'il ne sait pas, il le déclare (refus honnête) au lieu d'inventer une réponse plausible ; lorsqu'il produit un média, il annonce son niveau de réalisme réel (structurel local ou photoréaliste via fournisseur) ; lorsqu'il exécute une mission, chaque action sensible passe par un plan consultable et, selon la configuration, par votre approbation manuelle.",
      "Cela signifie aussi qu'il ne rivalise pas avec les grands modèles généralistes sur l'encyclopédie : son terrain est l'exécution d'agents, la génération de documents réels, et l'analyse de vos contenus — pas la devinette de connaissances générales.",
    ],
  },
  {
    title: "3. Limites multimodales mesurées (décembre 2026)",
    body: [
      "Compréhension d'image : mesures techniques réelles (luminance, contraste, structure) + lecture locale du texte contenu dans l'image (OCR, notamment documents, factures, captures d'écran) + catégorisation locale de la scène (CLIP). Le moteur ne décrit PAS le contenu photographique d'une image de façon exhaustive — il refuse de l'inventer.",
      "Compréhension audio : transcription vocale locale (Whisper) des enregistrements WAV mono + mesures techniques réelles. Génération : images structurelles locales, voix locale anglaise (kokoro) et voix réalistes françaises via fournisseur configuré, vidéo animée locale (SMIL). Chaque sortie porte son niveau de réalisme effectif.",
    ],
  },
  {
    title: "4. Données personnelles pendant la bêta",
    body: [
      "Le traitement de vos données est décrit dans la politique de confidentialité : authentification Firebase, stockage Cloud, moteurs IA 100 % internes, portefeuille FCFA via Chariow. Aucune donnée média envoyée à la compréhension multimodale ne quitte la plateforme (OCR, transcription et catégorisation tournent en local).",
      "Vous pouvez exporter puis supprimer l'ensemble de vos données à tout moment depuis votre compte.",
    ],
  },
  {
    title: "5. Signaler un problème",
    body: [
      "Chaque anomalie (réponse inventée, analyse fausse, indisponibilité, erreur de facturation) est utile : signalez-la depuis l'application ou par email depuis l'adresse de votre compte. Les vulnérabilités de sécurité suivent le canal de divulgation responsable décrit dans le document sécurité du projet (SECURITE.md).",
    ],
  },
];

export default function MentionsBetaPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-5 py-10 md:py-14">
      <p className="g3-eyebrow">Transparence produit</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">
        Mention bêta — limites connues
      </h1>
      <p className="mt-3 text-sm leading-6 text-[var(--g3-muted)]">
        Dernière mise à jour : décembre 2026. Cette page décrit honnêtement
        l&apos;état réel de Gen3ia pendant la phase bêta : ce qui marche, ce
        qui est mesuré, ce qui n&apos;est pas encore là. Elle complète les{" "}
        <Link href="/legal/cgu" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          conditions générales d&apos;utilisation
        </Link>{" "}
        et la{" "}
        <Link href="/privacy" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          politique de confidentialité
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
        L&apos;état du service est publié en continu sur la{" "}
        <Link href="/status" className="font-semibold text-[var(--gen3ia-sky)] underline underline-offset-2">
          page de statut
        </Link>
        .
      </p>
    </div>
  );
}
