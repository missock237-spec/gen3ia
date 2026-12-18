import type { Metadata } from "next";

import { StudioEntrainementIA } from "@/components/entrainement-ia/studio";

export const metadata: Metadata = {
  title: "Entraînement de votre IA par Gen3",
  description:
    "Envoyez votre IA dans l'environnement Gen3 : entraînement en 4 étapes mesurées selon votre abonnement — injection de datasets de qualité, supervision conversationnelle, examen réel inédit, verdict utilisateur — avec historique et reprise au palier atteint.",
};

export default function PageEntrainementIA() {
  return <StudioEntrainementIA />;
}
