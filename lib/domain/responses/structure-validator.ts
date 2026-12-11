/**
 * RESPONSE INTELLIGENCE — ⑤ Structure Validator
 *
 * Vérifie le texte final contre la structure attendue. Le validateur
 * SIGNALE (journal + retour d'API) — il ne réécrit JAMAIS le contenu :
 * aucune altération silencieuse des chiffres, des sources, du code ou du
 * sens. Les violations alimentent l'observabilité et les benchmarks.
 */

import type { StructureReponse } from "./structure-selector";

export type CodeViolation =
  | "titre_vide"
  | "section_instantanee"
  | "sources_manquantes"
  | "code_non_balise"
  | "tableau_mal_forme"
  | "trop_de_sections"
  | "fence_non_ferme";

export interface ViolationStructure {
  code: CodeViolation;
  message: string;
}

export interface RapportValidation {
  conforme: boolean;
  violations: ViolationStructure[];
}

/** Compte les blocs de code fermés et détecte les fences orphelins. */
function fences(texte: string): number {
  return (texte.match(/```/g) ?? []).length;
}

/** Valide la structure du texte final. */
export function validerStructure(texte: string, structure: StructureReponse): RapportValidation {
  const violations: ViolationStructure[] = [];
  const t = texte ?? "";

  if (fences(t) % 2 === 1) {
    violations.push({ code: "fence_non_ferme", message: "Bloc de code non fermé (``` orphelin)." });
  }

  const titres = [...t.matchAll(/^(#{1,6})\s*(.*)$/gm)];
  for (const titre of titres) {
    if (!titre[2]?.trim()) {
      violations.push({ code: "titre_vide", message: `Titre vide : « ${titre[1]} ».` });
    }
  }

  // Titre suivi immédiatement d'un autre titre (section instantanée, vide).
  const lignes = t.split("\n");
  for (let i = 0; i < lignes.length - 1; i++) {
    if (/^#{1,6} .+/.test(lignes[i]) && /^#{1,6} /.test(lignes[i + 1])) {
      violations.push({
        code: "section_instantanee",
        message: `Section sans contenu : « ${lignes[i].trim()} » est immédiatement suivie d'un autre titre.`,
      });
      break;
    }
  }

  if (structure.maxSections === 0 && titres.length > 0) {
    violations.push({
      code: "trop_de_sections",
      message: "Sections présentes alors que la catégorie attend une réponse directe sans titre.",
    });
  }
  if (structure.maxSections > 0 && titres.filter((x) => x[1] === "##").length > structure.maxSections) {
    violations.push({
      code: "trop_de_sections",
      message: `Plus de ${structure.maxSections} sections ## (cible : ${structure.nom}).`,
    });
  }

  if (structure.nom === "Réponse fondée sur sources" && !/^#{1,6} .*source/im.test(t)) {
    violations.push({ code: "sources_manquantes", message: "Section « Sources » attendue pour une réponse fondée sur sources." });
  }

  if (structure.nom === "Explication + code complet" && !/```[\w-]*\n/.test(t)) {
    violations.push({ code: "code_non_balise", message: "Bloc de code balisé attendu pour une réponse de programmation." });
  }

  // Tableau : une ligne de tableau sans ligne séparatrice juste après.
  for (let i = 0; i < lignes.length - 1; i++) {
    if (/^\|.*\|/.test(lignes[i]) && /^\|.*\|/.test(lignes[i + 1]) && !/^\|[\s:|-]+\|$/.test(lignes[i + 1])) {
      violations.push({
        code: "tableau_mal_forme",
        message: "Tableau sans ligne de séparation (| --- |) après l'en-tête.",
      });
      break;
    }
  }

  return { conforme: violations.length === 0, violations };
}
