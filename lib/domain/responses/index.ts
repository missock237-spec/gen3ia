/**
 * RESPONSE INTELLIGENCE — orchestrateur
 *
 * Pipeline complet : intention → structure → directive (avant génération,
 * streaming préservé) puis finalisation (markdown + optimisation +
 * validation) sur le texte final. La finalisation ne touche QUE la forme :
 * elle ne peut ni inventer, ni supprimer une information unique, ni modifier
 * un chiffre, une source ou du code.
 */

export { analyserIntention, type CategorieReponse, type IntentionAnalysee, type ProfondeurReponse } from "./intent-analyzer";
export { selectionnerStructure, type StructureReponse } from "./structure-selector";
export { composerDirective, DIRECTIVE_MAX_CARACTERES, type DirectiveComposition } from "./response-composer";
export { normaliserMarkdown, optimiserReponse } from "./markdown-engine";
export { validerStructure, type RapportValidation, type ViolationStructure } from "./structure-validator";

import { composerDirective, type DirectiveComposition } from "./response-composer";
import { normaliserMarkdown, optimiserReponse } from "./markdown-engine";
import { validerStructure, type RapportValidation } from "./structure-validator";

export interface ReponseFinalisee {
  texte: string;
  validation: RapportValidation;
  composition: DirectiveComposition;
}

/**
 * Finalise la réponse : normalisation markdown → déduplication exacte →
 * validation (journalisée, jamais silencieuse côté serveur). `journal`
 * permet de désactiver le console.log dans les tests.
 */
export function finaliserReponse(texte: string, message: string, piecesJointes?: number, journal = true): ReponseFinalisee {
  const composition = composerDirective(message, piecesJointes);
  const normalise = normaliserMarkdown(texte);
  const optimise = optimiserReponse(normalise);
  const validation = validerStructure(optimise, composition.structure);
  if (journal && !validation.conforme) {
    try {
      console.warn(
        JSON.stringify({
          event: "response_intelligence_violation",
          categorie: composition.intention.categorie,
          structure: composition.structure.nom,
          violations: validation.violations.map((v) => v.code),
        }),
      );
    } catch {
      // Le journal ne doit JAMAIS faire échouer la réponse.
    }
  }
  return { texte: optimise, validation, composition };
}

/** Directive prête à injecter dans un system prompt (raccourci). */
export function directivePour(message: string, piecesJointes?: number): string {
  return composerDirective(message, piecesJointes).directive;
}
