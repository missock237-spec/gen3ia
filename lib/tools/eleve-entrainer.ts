import { z } from "zod";
import type { ToolDefinition } from "@/lib/tools/types";
import {
  entraînerEleve,
  type RapportEntraînementEleve,
} from "@/lib/neural/eleve/entraineur-eleve";

/**
 * Outil eleve.entrainer — ENTRAÎNER UNE AUTRE IA AVEC LA BASE DE
 * CONNAISSANCES DE GEN3 (demande utilisateur 2026-12-10).
 *
 * gen3 réunit SA base de connaissances réelle (corpus d'amorçage général +
 * multidomaine it.153 + interrogation it.86 + paires enseignées par les
 * utilisateurs), crée une IA ÉLÈVE VIERGE (même architecture de cerveau
 * langagier, zéro connaissance), l'entraîne sur 80 % de la base, puis fait
 * passer l'ÉPREUVE sur les 20 % TENUS À L'ÉCART — avant et après.
 *
 * Le verdict est MESURÉ, jamais déclaré : l'entraînement n'est « certifié »
 * que si l'élève était vierge (avant ≤ 0,10), connaît réellement (après
 * ≥ 0,60 sur des questions jamais montrées) et que le gain est imputable
 * (≥ 0,40). Sinon : REFUS motivé — jamais de fausse promesse d'entraînement
 * (charte anti-hallucination it.154).
 */

const EleveInput = z.object({
  /** Graine du partage déterministe train/témoin (reproductibilité). */
  graine: z.number().int().min(1).max(2_147_483_647).optional(),
  /**
   * Recherche autonome (défaut : ACTIVÉE — demande utilisateur 2026-12-10 :
   * les cinq projets open source portés natifs servent à entraîner l'élève
   * dès que le système d'entraînement s'active). Désactivable explicitement.
   */
  avecRecherche: z.boolean().optional(),
});

export const eleveEntrainerTool: ToolDefinition<
  z.infer<typeof EleveInput>,
  RapportEntraînementEleve
> = {
  id: "eleve.entrainer",
  name: "eleve.entrainer",
  description:
    "Entraîne une AUTRE IA (un élève vierge) avec ta propre base de connaissances, puis " +
    "certifie l'entraînement par une épreuve avant/après sur des questions tenues à l'écart. " +
    "Le rapport est honnête et mesuré : taux avant, taux après, gain, verdict certifié/refusé.",
  category: "system",
  risk: "low",
  inputSchema: EleveInput,
  async execute(input, context): Promise<RapportEntraînementEleve> {
    void context;
    // Le système d'entraînement s'active → les chercheurs autonomes (patrons
    // des cinq projets open source) contribuent RÉELLEMENT au curriculum.
    return entraînerEleve({ graine: input.graine, avecRecherche: input.avecRecherche ?? true });
  },
};
