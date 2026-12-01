import "server-only";

/**
 * G-AKAE — EXPÉRIMENTATION ISOLÉE (mission §5).
 *
 * Enveloppe SÉCURISÉE autour du Module 3 : exécution isolée avec
 *  - VERSION DU MOTEUR enregistrée sur chaque rapport ;
 *  - CONDITIONS DE RÉFÉRENCE (niveau témoin à x=0) distinctes des essais ;
 *  - RESSOURCES RÉELLES consommées (temps + RSS avant/après) ;
 *  - ERREURS et LIMITES enregistrées honnêtement ;
 *  - protocoles VIRTUELS uniquement (aucun accès disque/réseau/secret) —
 *    tout protocole de code passe par le pare-feu sandbox existant.
 */

import type { BudgetRessources, Experience, RapportExperience } from "../../types";
import type { RegistreProtocoles } from "./moteur-experiments";
import { concevoirExperience, ExecuterExperiment, analyserResultats, verifierReproductibilite } from "./moteur-experiments";
import { exigerSandboxPourCode } from "../../privacy/pare-feu-vie-privee";

/** Version du moteur G-AKAE (incrémentée à chaque évolution du protocole). */
export const VERSION_MOTEUR_GAKAE = "1.1.0";

/** Rapport enrichi — tout ce que la mission §5 exige d'enregistrer. */
export interface RapportExperienceIsolee extends RapportExperience {
  readonly versionMoteur: string;
  readonly hypotheseTestee: string;
  readonly protocole: string;
  readonly donneesUtilisees: readonly string[];
  readonly parametres: Readonly<Record<string, unknown>>;
  readonly graine: number;
  readonly ressources: { readonly ms: number; readonly memDeltaMo: number };
  readonly conditionsReference: readonly string[];
  readonly erreurs: readonly string[];
  readonly limites: readonly string[];
}

/**
 * Exécute une expérience complète en environnement isolé (protocoles
 * virtuels déterministes, zéro accès externe) et produit le rapport
 * enrichi. Renvoie null si le protocole est inconnu (échec honnête).
 */
export function executerExperienceIsolee(params: {
  hypotheseId: string;
  protocole: string;
  variableIndep: string;
  variableDep: string;
  niveaux: number[];
  facteursFixes?: Record<string, number | string>;
  budget: BudgetRessources;
  registre: RegistreProtocoles;
}): { experience: Experience; rapport: RapportExperienceIsolee | null } {
  const debut = Date.now();
  const rssAvant = process.memoryUsage().rss;
  const erreurs: string[] = [];
  const limites: string[] = [
    "environnement isolé : protocole virtuel déterministe, aucun accès fichier/réseau/secret",
    "validité bornée au modèle du protocole (pas une observation du monde réel)",
  ];

  // Garde pare-feu : tout protocole de CODE doit passer la sandbox.
  if (params.protocole.includes("code:")) {
    const garde = exigerSandboxPourCode(params.protocole);
    limites.push(garde.motif);
  }

  const exp = concevoirExperience({
    hypotheseId: params.hypotheseId,
    protocole: params.protocole,
    variableIndep: params.variableIndep,
    variableDep: params.variableDep,
    niveaux: params.niveaux,
    facteursFixes: params.facteursFixes,
  });
  const executee = new ExecuterExperiment(params.registre).executer(exp, params.budget);
  if (executee.statut === "echec") {
    erreurs.push(`protocole « ${params.protocole} » inconnu ou budget épuisé (${executee.essais.length}/${executee.configurations.length} essais)`);
  }
  const rapportBase = analyserResultats(executee);
  let rapportFinal = rapportBase;
  let reproductible = false;
  if (rapportBase) {
    reproductible = verifierReproductibilite(executee, params.registre);
    rapportFinal = { ...rapportBase, reproductible };
  }
  const rssApres = process.memoryUsage().rss;
  // Conditions de référence : le niveau témoin (variableIndep = min) est
  // explicitement listé comme référence distincte des essais manipulés.
  const niveauReference = executee.essais[0];
  const conditionsReference = niveauReference
    ? [`témoin : ${params.variableIndep}=${niveauReference.config[params.variableIndep]} → ${niveauReference.resultat.toFixed(4)}`]
    : [];
  const rapports: RapportExperienceIsolee = {
    experienceId: executee.id,
    graine: executee.graine,
    nEssais: executee.essais.length,
    // Échec d'exécution ≠ réfutation : "inconclusive" honnête + erreurs tracées.
    conclusion: rapportFinal?.conclusion ?? "inconclusive",
    ecartMesure: rapportFinal?.ecartMesure ?? 0,
    seuilDecision: rapportFinal?.seuilDecision ?? 0.3,
    preuve: rapportFinal?.preuve ?? `échec : ${erreurs.join(" ; ")}`,
    reproductible,
    versionMoteur: VERSION_MOTEUR_GAKAE,
    hypotheseTestee: params.hypotheseId,
    protocole: params.protocole,
    donneesUtilisees: [`${executee.essais.length} essai(s) générés par protocole ${params.protocole}`],
    parametres: { niveaux: params.niveaux, facteursFixes: params.facteursFixes ?? {}, budget: { ...params.budget } },
    ressources: { ms: Date.now() - debut, memDeltaMo: Math.round(((rssApres - rssAvant) / 1024 / 1024) * 100) / 100 },
    conditionsReference,
    erreurs,
    limites,
  };
  return { experience: { ...executee, rapport: rapportFinal }, rapport: rapports };
}
