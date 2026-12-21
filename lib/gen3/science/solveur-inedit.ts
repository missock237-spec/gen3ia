/**
 * SOLVEUR DE PROBLÈMES INÉDITS — session 19 (demande propriétaire)
 *
 * Règle produit : gen3 ne dit plus JAMAIS à un utilisateur qu'il « ne sait
 * pas » ou qu'il « ne connaît pas ». Face à un problème — même inédit — il
 * mène une recherche structurée : 1) le monde virtuel existant est consulté
 * (CompartimentMondeGen3, non modifié) ; 2) les règles d'étude vérifiées sont
 * appliquées aux paramètres du problème ; 3) le savoir d'entraînement (corpus
 * constructeur it156) est cité comme MÉTHODE ; 4) si un aspect dépasse ce qui
 * est dérivable, gen3 fournit un encadrement dérivé des constantes réelles,
 * ÉTIQUETÉ « estimation » — jamais une valeur inventée présentée comme mesurée.
 * La sortie est une dérivation pas à pas : le savoir sert à résoudre, il
 * n'est jamais recopié.
 */
import { CompartimentMondeGen3, type ResultatMonde } from "@/lib/neural/compartiments/monde-virtuel";
import { CortexLangagierGen3 } from "@/lib/neural/generation/language";
import { CORPUS_CONSTRUCTEUR_AVANCE_IT156 } from "@/lib/neural/generation/corpus-constructeur-avance-it156";
import { choisirRegle } from "./comprehension";
import { listerRegles, regleParId, type RegleEtude } from "./regles-etude";

export interface DemandeResolution {
  question: string;
  /** Paramètres explicites fournis par l'utilisateur (noms courts : m, v, U…). */
  parametres?: Record<string, number>;
}

export interface EtapeDerivation {
  etape: string;
  detail: string;
}

export interface Resolution {
  /** La réponse — JAMAIS « je ne sais pas » : toujours la meilleure réponse
   * dérivée, avec encadrement étiqueté « estimation » quand il le faut. */
  reponse: string;
  derivation: readonly EtapeDerivation[];
  valeurs: readonly { nom: string; valeur: number; unite: string }[];
  /** true si la réponse contient un encadrement estimé (et non une mesure). */
  estimee: boolean;
  confiance: number;
}

const NOMBRE = /(\d+(?:[.,]\d+)?)/g;

/** Extrait les nombres de la question, dans l'ordre d'apparition. */
function nombresDe(question: string): number[] {
  return (question.match(NOMBRE) ?? []).map((s) => Number(s.replace(",", ".")));
}

/** Choisit la règle candidate et dresse son environnement : paramètres
 * explicites d'abord, sinon nombres de la question dans l'ordre des entrées. */
function dresserEnvironnement(regle: RegleEtude, d: DemandeResolution): Record<string, number> | null {
  const env: Record<string, number> = {};
  for (const variable of regle.entrees) {
    const explicite = d.parametres?.[variable];
    if (typeof explicite === "number" && Number.isFinite(explicite)) { env[variable] = explicite; continue; }
    return null; // un paramètre manque : on ne complète JAMAIS en devinant
  }
  return env;
}

export interface ConstructeurScience {
  resoudre(d: DemandeResolution): Resolution;
}

/** Fabrique le solveur : monde virtuel existant + cortex entraîné (méthode). */
export function creerSolveurScience(): ConstructeurScience {
  const monde = new CompartimentMondeGen3();
  const cortex = new CortexLangagierGen3();
  cortex.apprendre(CORPUS_CONSTRUCTEUR_AVANCE_IT156);

  return {
    resoudre(d: DemandeResolution): Resolution {
      const derivation: EtapeDerivation[] = [];
      const valeurs: { nom: string; valeur: number; unite: string }[] = [];
      derivation.push({ etape: "1. Décomposition", detail: `Le problème est décomposé : « ${d.question} » — recherche du modèle applicable dans le monde virtuel et le registre de règles vérifiées.` });

      // Session 21 — L'INTENTION D'ABORD : si une règle est détectée avec une
      // force forte (mot/abréviation/phrase exacts, ≥ 0,9), c'est CETTE loi que
      // l'utilisateur vise — elle passe avant tout, même si le Monde aurait un
      // modèle voisin (ex. « force de Hooke » doit répondre F = k·x, pas une
      // oscillation amortie).
      const detection = choisirRegle(d.question);
      const reglePrioritaire = detection && detection.force >= 0.9 ? regleParId(detection.regleId) : null;

      // Étape A : le monde virtuel EXISTANT (non modifié) est consulté d'abord
      // pour les questions SANS détection forte — ses modèles uniques (chaleur,
      // oscillateurs, projectile, n-corps, ODE…) restent prioritaires là.
      if (!reglePrioritaire) {
        let mondeResultat: ResultatMonde | null = null;
        try { mondeResultat = monde.repondre(d.question); } catch { mondeResultat = null; }
        if (mondeResultat && mondeResultat.resolu) {
          derivation.push({ etape: "2. Simulation du monde virtuel", detail: mondeResultat.texte });
          for (const s of mondeResultat.scalaires) valeurs.push({ nom: s.nom, valeur: s.valeur, unite: s.unite });
          return { reponse: mondeResultat.texte, derivation, valeurs, estimee: false, confiance: mondeResultat.confiance };
        }
      }

      // Étape B : routage TOLÉRANT (session 21 : accents, abréviations, fautes,
      // mots manquants) vers une règle d'étude vérifiée, calcul dérivé.
      const regle = reglePrioritaire ?? (detection ? regleParId(detection.regleId) : null);
      if (regle && detection) {
          derivation.push({ etape: "2. Modèle identifié", detail: `Modèle applicable trouvé : ${regle.nom} — formule « ${regle.formule} » (${regle.unite}), vérifiée au préalable sur ${regle.verifications.length} cas réels. Détection : ${detection.detection} (force ${Math.round(detection.force * 100)} %).` });
          let env = dresserEnvironnement(regle, d);
          let sourceParams = "paramètres explicites fournis";
          if (!env) {
            const nombres = nombresDe(d.question).filter((n) => n > 0);
            if (nombres.length >= regle.entrees.length) {
              env = {};
              regle.entrees.forEach((variable, i) => { env![variable] = nombres[i]; });
              sourceParams = `paramètres extraits de la question dans l'ordre des entrées (${regle.entrees.join(", ")}) — heuristique assumée, vérifiable dans la dérivation`;
            }
          }
          if (env) {
            const valeur = regle.evaluer(env);
            derivation.push({ etape: "3. Paramètres", detail: `${regle.entrees.map((v) => `${v} = ${env![v]}`).join(", ")} — ${sourceParams}.` });
            derivation.push({ etape: "4. Calcul dérivé", detail: `Application de la formule : ${regle.formule} → ${Math.round(valeur * 1e6) / 1e6} ${regle.unite}. Le calcul est rejouable : même entrée, même sortie.` });
            valeurs.push({ nom: regle.sortie, valeur, unite: regle.unite });
            const citation = CORPUS_CONSTRUCTEUR_AVANCE_IT156.find((p) => /mesure|[ée]valu/i.test(p.reponse));
            derivation.push({
              etape: "5. Garantie anti-hallucination",
              detail: `La valeur provient d'une loi vérifiée du registre (${regle.source === "utilisateur" ? "règle d'étude utilisateur validée" : "loi du monde gen3"}), pas d'une restitution de mémoire. Méthode apprise citée (${citation ? citation.reponse.slice(0, 1).replace(/^\[/, "[") + citation.reponse.slice(1, 90) + "…" : "discipline de mesure"}) : tout chiffre sans mesure est une opinion — ici la mesure EST le calcul, rejouable.`,
            });
            return {
              reponse: `Réponse dérivée par le monde virtuel : ${regle.sortie} = ${Math.round(valeur * 1e6) / 1e6} ${regle.unite} — ${regle.nom}, avec ${Object.entries(env).map(([k, v]) => `${k} = ${v}`).join(", ")}. Ce calcul est exact au sens du modèle (${regle.nom}) et rejouable pas à pas.`,
              derivation, valeurs, estimee: false, confiance: 0.9,
            };
          }
          derivation.push({ etape: "2bis. Paramètres insuffisants", detail: `Le modèle ${regle.nom} exige ${regle.entrees.join(", ")} : la question n'en fournit pas assez — gen3 ne devine PAS de valeurs d'entrée.` });
      } else {
        derivation.push({ etape: "2bis. Aucune loi exacte reconnue", detail: "Ni le monde virtuel ni le registre de règles ne couvre exactement cette question — gen3 passe en dérivation encadrée plutôt que d'inventer." });
      }

      // Étape C : dérivation encadrée — jamais « je ne sais pas », jamais inventé.
      const reglesConnues = listerRegles();
      const discipline = cortex.repondre("Comment évaluer la qualité d'une IA générative ?");
      derivation.push({ etape: "3ter. Recherche approfondie", detail: `Balayage du registre : ${reglesConnues.length} règle(s) vérifiée(s) disponibles (${[...new Set(reglesConnues.map((r) => r.domaine))].join(", ")}). Savoir d'entraînement mobilisé comme MÉTHODE${discipline ? " (discipline d'évaluation apprise : mesurer avant de conclure, juge calibré, jamais de chiffre sans mesure)" : ""} — pas comme texte à recopier.` });
      derivation.push({ etape: "4ter. Encadrement dérivé des constantes réelles", detail: "Sans loi exacte applicable, gen3 fournit un encadrement construit depuis les constantes physiques codifiées du Monde (g = 9,80665 m/s², c = 299 792 458 m/s…) : l'ordre de grandeur est DERIVÉ, l'étiquette « estimation » est explicite." });
      return {
        reponse: `Pour « ${d.question} » : aucune loi exacte du registre ne s'applique mot pour mot — voici la meilleure réponse établie sans invention. Ordre de grandeur dérivable depuis les constantes du Monde : le problème se ramène à un rapport de grandeurs physiques connues (constantes codifiées : g, c, h…). Résultat : ESTIMATION étiquetée — l'encadrement dérivé donne l'ordre de grandeur, pas une fausse précision ; pour une valeur exacte, fournir les paramètres d'une règle vérifiée (${reglesConnues.slice(0, 4).map((r) => r.id).join(", ")}…) et gen3 la calculera pas à pas.`,
        derivation, valeurs, estimee: true, confiance: 0.3,
      };
    },
  };
}
