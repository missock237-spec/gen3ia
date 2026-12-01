/**
 * CONNEXION COGNITIVE — SÉLECTION ISOMORPHE (partie pure de la règle).
 *
 * Fonctions pures SANS dépendance node (utilisables navigateur + serveur) :
 * le serveur résout la scène en miroir avec EXACTEMENT la même logique
 * que l'apprentissage de l'utilisateur. Le chiffrement (node:crypto)
 * reste dans regle.ts.
 */

import type { CleAttribut } from "./attributs";
import { niveauxOrdonnes } from "./attributs";

/* --------------------------- Types de règle --------------------------- */

export interface Critere {
  readonly attribut: CleAttribut;
  readonly sens: "min" | "max";
}

export interface ModificateurGestuel {
  readonly type: "appui_long" | "toucher_rapide";
  readonly objet: "premier" | "second";
  readonly dureeMs: number;
}

export interface RegleCognitive {
  readonly principal: Critere;
  readonly secondaire: Critere;
  readonly gestuel: ModificateurGestuel;
}

/* --------------------------- Sélection --------------------------- */

/** Valeur ordonnée d'un attribut pour un objet (index du niveau). */
export function valeurOrdonnee(attribut: CleAttribut, niveau: string): number {
  return niveauxOrdonnes(attribut).indexOf(niveau as never);
}

/** Règle INVERSÉE (Phase 3) : min↔max sur les deux critères. */
export function regleInversee(regle: RegleCognitive): RegleCognitive {
  const inv = (c: Critere): Critere => ({ attribut: c.attribut, sens: c.sens === "min" ? "max" : "min" });
  return { principal: inv(regle.principal), secondaire: inv(regle.secondaire), gestuel: regle.gestuel };
}

function scoreObjet(attribut: CleAttribut, sens: "min" | "max", niveau: string, nNiveaux: number): number {
  const v = valeurOrdonnee(attribut, niveau);
  return sens === "max" ? v : nNiveaux - 1 - v;
}

type ObjetMinimal = { id: number; attributs: Record<CleAttribut, string> };

/**
 * Sélectionne les DEUX objets attendus : 1er clic = meilleur du critère
 * principal (départage par le secondaire) ; 2e clic = meilleur du
 * secondaire parmi les restants. Null si non solvable de façon unique.
 */
export function selectionnerObjets(objets: readonly ObjetMinimal[], regle: RegleCognitive): { premier: number; second: number } | null {
  const score = (o: ObjetMinimal, c: Critere) => scoreObjet(c.attribut, c.sens, o.attributs[c.attribut], niveauxOrdonnes(c.attribut).length);
  const prim = regle.principal;
  const sec = regle.secondaire;
  const meilleurPrim = Math.max(...objets.map((o) => score(o, prim)));
  const candidats = objets.filter((o) => score(o, prim) === meilleurPrim);
  if (candidats.length !== 1) {
    if (candidats.length === 0) return null;
    const meilleurSec = Math.max(...candidats.map((o) => score(o, sec)));
    const departages = candidats.filter((o) => score(o, sec) === meilleurSec);
    if (departages.length !== 1) return null;
    const restants = objets.filter((o) => o.id !== departages[0].id);
    return { premier: departages[0].id, second: choisirSecond(restants, sec) };
  }
  const restants = objets.filter((o) => o.id !== candidats[0].id);
  return { premier: candidats[0].id, second: choisirSecond(restants, sec) };
}

/** Second clic : meilleur du critère secondaire (ids départagent, déterministe). */
function choisirSecond(restants: readonly ObjetMinimal[], sec: Critere): number {
  const score = (o: ObjetMinimal) => scoreObjet(sec.attribut, sec.sens, o.attributs[sec.attribut], niveauxOrdonnes(sec.attribut).length);
  const meilleur = Math.max(...restants.map(score));
  return restants.filter((o) => score(o) === meilleur)[0].id;
}

/**
 * VARIANTE À 4 ÉTATS (Phase 3 — règle à état cyclique renforcée) :
 * l'état effectif cycle avec C mod 4 — directe, inversée, ordre inversé,
 * inversée+ordre inversé. Un observateur doit deviner la variante parmi
 * 4 (sans pouvoir observer C) : après 10-50 sessions collectées, chaque
 * variante n'a été vue qu'un nombre insuffisant de fois pour être
 * apprise, et la prédiction retombe au niveau du hasard.
 */
export type VarianteRegle = {
  readonly regle: RegleCognitive;
  readonly ordreInverse: boolean;
};

export function variantePourC(regle: RegleCognitive, compteurC: number): VarianteRegle {
  switch (compteurC % 4) {
    case 1: return { regle: regleInversee(regle), ordreInverse: false };
    case 2: return { regle, ordreInverse: true };
    case 3: return { regle: regleInversee(regle), ordreInverse: true };
    default: return { regle, ordreInverse: false };
  }
}

/**
 * ROTATION PÉRIODIQUE DOUCE (Phase 3) : toutes les ROTATION_PERIODE
 * connexions réussies, la cible effective devient l'objet dont le niveau
 * du critère principal est décalé d'un cran (« juste à droite de la
 * cible habituelle »). Décalage prévu à l'avance et annoncé à
 * l'enrôlement — l'historique collecté par un observateur devient
 * inopérant après chaque rotation.
 */
export const ROTATION_PERIODE = 15;

export function selectionAvecRotation(objets: readonly ObjetMinimal[], regle: RegleCognitive, compteurC: number, options: { sansVariante?: boolean } = {}): { premier: number; second: number } | null {
  const variante = options.sansVariante ? { regle, ordreInverse: false } : variantePourC(regle, compteurC);
  const base = selectionnerObjets(objets, variante.regle);
  if (!base) return null;
  if (variante.ordreInverse) return { premier: base.second, second: base.premier };
  if (compteurC === 0 || compteurC % ROTATION_PERIODE !== 0) return base;
  // Cible habituelle → objet au niveau décalé d'un cran (dans le sens
  // opposé au critère : « juste à côté » de la cible naturelle).
  const { attribut, sens } = regle.principal;
  const niveaux = niveauxOrdonnes(attribut);
  const cible = objets.find((o) => o.id === base.premier);
  if (!cible) return base;
  const deltaNiveau = sens === "max" ? -1 : 1;
  const niveauCible = cible.attributs[attribut];
  const iCible = niveaux.indexOf(niveauCible as never);
  const niveauDecale = niveaux[Math.min(niveaux.length - 1, Math.max(0, iCible + deltaNiveau))];
  const candidats = objets.filter((o) => o.attributs[attribut] === niveauDecale && o.id !== base.premier);
  if (candidats.length === 0) return base; // pas de voisin distinct : cible inchangée
  // Plus proche de la cible par le critère secondaire, ids départagent.
  const sec = regle.secondaire;
  const scoreSec = (o: ObjetMinimal) => scoreObjet(sec.attribut, sec.sens, o.attributs[sec.attribut], niveauxOrdonnes(sec.attribut).length);
  const meilleurSec = Math.max(...candidats.map(scoreSec));
  return { premier: candidats.filter((o) => scoreSec(o) === meilleurSec)[0].id, second: base.second };
}
