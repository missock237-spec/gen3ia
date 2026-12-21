/**
 * COMPARTIMENT SCIENCES CHAT — session 20 (demande propriétaire)
 *
 * Branche le solveur d'inédits et les règles d'étude de la session 19 sur le
 * CHEMIN DE CHAT de gen3 : l'orchestrateur de raisonnement consulte ce
 * compartiment pour CHAQUE question utilisateur non-exécution (après math et
 * monde, en repli automatique). Il ne sert une réponse que s'il peut
 * L'ÉTABLIR — loi vérifiée dérivée (score 0,85) ou encadrement étiqueté
 * « estimation » (score 0,25) quand la question a une substance scientifique ;
 * pour une question de conversation pure il s'efface (null) et le chemin de
 * connaissances historique répond comme avant. Règle produit : gen3 ne dit
 * jamais « je ne sais pas » face à une question scientifique — il dérive,
 * encadre, et montre sa dérivation.
 *
 * L'utilisateur peut aussi APPRENDRE des règles d'étude au chat
 * (apprendreRegle : refusées si leur cas de vérification échoue) et lancer
 * simulations de produits / recherches haute fréquence.
 */
import { creerSolveurScience, type ConstructeurScience, type EtapeDerivation } from "./solveur-inedit";
import { normaliserTexte, similitude } from "./comprehension";
import {
  enregistrerRegleUtilisateur, listerRegles, regleParId, rechercherHautFrequence, simulerProduit,
  type HypotheseRecherche, type RegleEtudeBrute, type ResultatRecherche, type DemandeProduit, type AnalyseProduit,
} from "./regles-etude";

export interface ResultatSciences {
  readonly texte: string;
  /** 0,85 : dérivé d'une loi vérifiée — 0,25 : encadrement étiqueté estimation. */
  readonly score: number;
  /** true : valeur exacte au sens du modèle ; false : estimation étiquetée. */
  readonly derive: boolean;
  /** La dérivation pas à pas (gen3 montre son raisonnement). */
  readonly derivation: readonly EtapeDerivation[];
}

/** Une question a une substance scientifique si elle parle science ET porte
 * un nombre — sinon l'estimation générique ne sert pas (conversation pure). */
const SUBSTANCE_SCIENTIFIQUE =
  /loi|formule|calcul|combien|vitesse|masse|[ée]nergie|puissance|temp[ée]rature|rendement|force|distance|dur[ée]e|chaleur|courant|pression|acc[ée]l[ée]ration|hauteur|poids|volume/i;

export class CompartimentSciencesGen3 {
  private readonly solveur: ConstructeurScience;

  constructor(solveur: ConstructeurScience = creerSolveurScience()) {
    this.solveur = solveur;
  }

  /** Le repli automatique : dérive la réponse ou s'efface (null) — JAMAIS de
   * refus verbal. Consulté par l'orchestrateur pour chaque question. Les
   * règles d'étude apprises de l'utilisateur sont essayées D'ABORD. */
  repondre(question: string): ResultatSciences | null {
    const requetePropre = question.trim();
    if (requetePropre.length === 0 || requetePropre.length > 2000) return null;
    const viaRegleUtilisateur = this.essayerReglesUtilisateur(requetePropre);
    if (viaRegleUtilisateur) return viaRegleUtilisateur;
    let resolution;
    try {
      resolution = this.solveur.resoudre({ question: requetePropre });
    } catch {
      return null; // un compartiment en échec ne casse jamais la conversation
    }
    if (!resolution.estimee) {
      // Transparence : si la dérivation VIENT du monde virtuel (le solveur
      // l'a consulté en premier), sciences s'efface — le compartiment monde
      // servira directement avec sa propre source et sa propre confiance.
      const vientDuMonde = resolution.derivation.some((e) => e.etape.includes("Simulation du monde virtuel"));
      if (vientDuMonde) return null;
      return { texte: resolution.reponse, score: 0.85, derive: true, derivation: resolution.derivation };
    }
    if (/\d/.test(requetePropre) && SUBSTANCE_SCIENTIFIQUE.test(requetePropre)) {
      return { texte: resolution.reponse, score: 0.25, derive: false, derivation: resolution.derivation };
    }
    return null; // conversation pure : le savoir appris répond, comme avant
  }

  /** ROUTAGE DYNAMIQUE des règles d'étude apprises de l'utilisateur : si les
   * mots de la règle (tolérance de faute incluse, session 21) apparaissent
   * dans la question et que la question porte assez de nombres, la règle de
   * l'utilisateur calcule — son savoir devient directement utilisable dans le
   * chat (jamais recopié, toujours dérivé). */
  private essayerReglesUtilisateur(question: string): ResultatSciences | null {
    const jetons = normaliserTexte(question).split(" ");
    const nombres = (question.match(/\d+(?:[.,]\d+)?/g) ?? []).map((s) => Number(s.replace(",", ".")));
    for (const regle of listerRegles()) {
      if (regle.source !== "utilisateur") continue;
      if (nombres.length < regle.entrees.length) continue;
      const motsCles = normaliserTexte(regle.nom).split(" ").filter((m) => m.length >= 4 && !/^\d/.test(m));
      const reconnu = motsCles.some((mot) =>
        jetons.includes(mot) ||
        jetons.some((j) => j.length >= 4 && similitude(j, mot) >= 0.75),
      );
      if (!reconnu) continue;
      const env: Record<string, number> = {};
      regle.entrees.forEach((variable, i) => { env[variable] = nombres[i]; });
      let valeur: number;
      try {
        valeur = regle.evaluer(env);
      } catch {
        continue; // paramètres hors domaine de la règle : on passe, sans deviner
      }
      if (!Number.isFinite(valeur)) continue;
      return {
        texte: `Réponse dérivée par VOTRE règle d'étude « ${regle.nom} » : ${regle.sortie} = ${Math.round(valeur * 1e6) / 1e6} ${regle.unite} (avec ${regle.entrees.map((v, i) => `${v} = ${nombres[i]}`).join(", ")}) — calcul rejouable pas à pas.`,
        score: 0.85,
        derive: true,
        derivation: [
          { etape: "1. Savoir de l'utilisateur", detail: `La question correspond à la règle d'étude « ${regle.nom} » que vous avez apprise à gen3 (formule « ${regle.formule} », vérifiée à l'apprentissage sur ${regle.verifications.length} cas).` },
          { etape: "2. Paramètres extraits", detail: regle.entrees.map((v, i) => `${v} = ${nombres[i]}`).join(", ") },
          { etape: "3. Calcul dérivé", detail: `${regle.formule} → ${Math.round(valeur * 1e6) / 1e6} ${regle.unite}` },
        ],
      };
    }
    return null;
  }

  /** Règle d'étude FOURNIE PAR L'UTILISATEUR pendant le chat : acceptée
   * seulement si ses cas de vérification passent (anti-hallucination). */
  apprendreRegle(brute: RegleEtudeBrute): { acceptee: boolean; motif: string } {
    return enregistrerRegleUtilisateur(brute);
  }

  /** Simulation de produit demandée dans le chat (efficacité calculée). */
  simulerProduit(demande: DemandeProduit): AnalyseProduit {
    return simulerProduit(demande);
  }

  /** Recherche scientifique à haute fréquence demandée dans le chat. */
  rechercher(hypothese: HypotheseRecherche): ResultatRecherche {
    return rechercherHautFrequence(hypothese);
  }

  /** État du registre : lois intégrées + règles d'étude apprises. */
  listerRegles(): ReturnType<typeof listerRegles> {
    return listerRegles();
  }

  regleParId(id: string): ReturnType<typeof regleParId> {
    return regleParId(id);
  }
}
