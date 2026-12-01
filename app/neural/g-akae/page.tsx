import type { Metadata } from "next";

import { SupervisionGakae } from "@/components/neural/supervision-gakae";

export const metadata: Metadata = {
  title: "Supervision G-AKAE — Cerveau IA Gen3",
  description:
    "Supervision du moteur d'acquisition autonome de connaissances : objectifs, lacunes, hypothèses, expériences, simulations, découvertes validées, ressources réelles et historique des cycles.",
};

export default function GakaePage() {
  return (
    <div className="min-h-full bg-[var(--g3-bg)] text-[var(--g3-text)]">
      <SupervisionGakae />
    </div>
  );
}
