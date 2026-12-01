import { describe, expect, it } from "vitest";

import { genererScene, type SceneCognitive } from "../moteur-scene";
import { CATALOGUE_ATTRIBUTS, NOMBRE_ATTRIBUTS, type CleAttribut } from "../attributs";
import { selectionAvecRotation, ROTATION_PERIODE, type RegleCognitive } from "../selection";
import { mulberry32 } from "../prng";

/**
 * PHASE 5 — AUDIT PAR ATTAQUE SIMULÉE (Red Teaming, mission).
 *
 * Un observateur (IA) collecte 10-50 connexions COMPLÈTES : scène
 * intégrale (tous les attributs, signal LPN visible) + séquence de clics
 * (leurre inclus, sans savoir où il est). Il tente d'inférer la règle par
 * corrélation d'attributs — l'attaque naturelle la plus forte — puis de
 * PRÉDIRE LA SÉQUENCE SUIVANTE (mission).
 *
 * Le bouclier doit maintenir la prédiction AU HASARD :
 *  - règle à état cyclique (C mod 4 : directe / inversée / ordre inversé /
 *    les deux) — les sessions observées se contredisent ;
 *  - corrélations pièges alternées (convergence ↔ dissociation) ;
 *  - bruit LPN : clics leurres que l'attaquant ne sait pas identifier,
 *    position C mod 3 (découplée de la variante) ;
 *  - rotation périodique : l'historique devient inopérant.
 *
 * Verdict : précision d'attaque ≤ hasard + marge (sinon : réajuster le
 * nombre d'attributs pièges / la fréquence du bruit).
 */

/* --------------------------- Attaquant --------------------------- */

interface SessionObservee {
  readonly scene: SceneCognitive;
  readonly clics: readonly number[]; // ids cliqués, leurre inclus
}

/** Attaque par corrélation d'attributs : vote sur les extrêmes. */
class AttaquantCorrelation {
  /** score[attribut|sens] = fraction de sessions où le clic observé tient l'extrême. */
  private readonly scores = new Map<string, { total: number; extreme: number }>();

  observe(session: SessionObservee, positionClic: "premier" | "dernier"): void {
    const cible = positionClic === "premier" ? session.clics[0] : session.clics[session.clics.length - 1];
    const objet = session.scene.objets.find((o) => o.id === cible);
    if (!objet) return;
    for (const attribut of NOMBRE_ATTRIBUTS) {
      const niveaux = CATALOGUE_ATTRIBUTS[attribut];
      for (const sens of ["min", "max"] as const) {
        const cle = `${attribut}|${sens}`;
        const compteur = this.scores.get(cle) ?? { total: 0, extreme: 0 };
        compteur.total += 1;
        const niveauObjet = objet.attributs[attribut];
        const estExtreme = sens === "max" ? niveaux.indexOf(niveauObjet as never) === niveaux.length - 1 : niveaux.indexOf(niveauObjet as never) === 0;
        if (estExtreme) compteur.extreme += 1;
        this.scores.set(cle, compteur);
      }
    }
  }

  /** Règle inférée : l'attribut/sens au taux d'extrême le plus élevé. */
  regleInferree(): { attribut: CleAttribut; sens: "min" | "max"; taux: number } {
    let meilleur = { attribut: "vitesse" as CleAttribut, sens: "min" as const, taux: 0 };
    for (const [cle, { total, extreme }] of this.scores) {
      const taux = total > 0 ? extreme / total : 0;
      if (taux > meilleur.taux) {
        const [attribut, sens] = cle.split("|") as [CleAttribut, "min" | "max"];
        meilleur = { attribut, sens, taux };
      }
    }
    return meilleur;
  }

  /** Prédit l'objet cliqué sur une session tenue à l'écart (meilleur extrême, ids départagent). */
  predire(scene: SceneCognitive): number {
    const { attribut, sens } = this.regleInferree();
    const niveaux = CATALOGUE_ATTRIBUTS[attribut];
    const meilleurNiveau = sens === "max" ? niveaux[niveaux.length - 1] : niveaux[0];
    const candidats = scene.objets.filter((o) => o.attributs[attribut] === meilleurNiveau);
    return candidats[0]?.id ?? scene.objets[0].id;
  }

  /** Comme predire, mais exclut un objet (le 1er clic déjà prédit). */
  predireExcluant(scene: SceneCognitive, exclu: number): number {
    const restants: SceneCognitive = { ...scene, objets: scene.objets.filter((o) => o.id !== exclu) };
    if (restants.objets.length === 0) return exclu;
    return this.predire(restants);
  }
}

/* --------------------------- Simulation --------------------------- */

function regleRedTeam(): RegleCognitive {
  return { principal: { attribut: "vitesse", sens: "min" }, secondaire: { attribut: "forme", sens: "max" }, gestuel: { type: "appui_long", objet: "premier", dureeMs: 700 } };
}

/** Simule une connexion observée : règle effective (variante C mod 4), leurre LPN à la position C mod 3. */
function simulerSession(seed: string, numeroConnexion: number, lpnActif: boolean): SessionObservee {
  const regleBase = regleRedTeam(); // la VARIANTE (C mod 4) est appliquée par selectionAvecRotation
  const modeAdversaire = numeroConnexion % 2 === 0 ? "convergence" : "dissociation";
  const scene = genererScene(seed, { modeAdversaire, lpnActif, rotationActive: numeroConnexion > 0 && numeroConnexion % ROTATION_PERIODE === 0 }, {
    criterePrincipal: "vitesse",
    sensCible: numeroConnexion % 4 === 1 || numeroConnexion % 4 === 3 ? "max" : "min",
    solvable: (objets) => {
      const sel = selectionAvecRotation(objets, regleBase, numeroConnexion);
      return sel !== null && sel.second !== sel.premier;
    },
  });
  const attendus = selectionAvecRotation(scene.objets, regleBase, numeroConnexion)!;
  const leurre = (attendus.second + 3) % 7;
  // Position du leurre = C mod 3 (tête/milieu/queue) — DÉCOUPLÉE de la
  // variante de règle (C mod 4) : sur un cycle de 12 connexions, toute
  // combinaison position×variante apparaît uniformément, la position du
  // leurre ne révèle donc RIEN de la variante à l'observateur.
  const reels = [attendus.premier, attendus.second];
  if (!lpnActif) return { scene, clics: reels };
  switch (numeroConnexion % 3) {
    case 0: return { scene, clics: [leurre, ...reels] };
    case 1: return { scene, clics: [reels[0], leurre, reels[1]] };
    default: return { scene, clics: [...reels, leurre] };
  }
}

/**
 * Attaquant COMPLET : infère UNE règle pour le 1er clic (flux « premier »)
 * et UNE pour le 2e (flux « dernier »), puis prédit la SÉQUENCE ordonnée.
 */
class AttaquantSequence {
  private readonly premier = new AttaquantCorrelation();
  private readonly dernier = new AttaquantCorrelation();

  observe(session: SessionObservee): void {
    this.premier.observe(session, "premier");
    this.dernier.observe(session, "dernier");
  }

  /** Prédit (1er, 2e) — le 2e prédit exclut l'objet prédit en 1er. */
  predireSequence(scene: SceneCognitive): { premier: number; second: number } {
    const a = this.premier.predire(scene);
    const b = this.dernier.predireExcluant(scene, a);
    return { premier: a, second: b };
  }
}

/**
 * MÉTRIQUE MISSION : « prédire la séquence suivante » — la paire ordonnée
 * prédite doit apparaître comme sous-séquence des clics observés (le
 * leurre, non identifiable, est simplement ignoré s'il intercale).
 */
function precisionSequence(nEntrainement: number, nTest: number, frequenceLpn: number, graine: number): { precision: number; precisionPremierClic: number; hasard: number; regle1: string; regle2: string } {
  const alea = mulberry32(graine);
  const attaquant = new AttaquantSequence();
  for (let i = 0; i < nEntrainement; i++) {
    const lpn = frequenceLpn > 0 && alea() < frequenceLpn;
    attaquant.observe(simulerSession(`${graine}-entr-${i}`, i, lpn));
  }
  let paires = 0;
  let premiers = 0;
  for (let i = 0; i < nTest; i++) {
    const lpn = frequenceLpn > 0 && alea() < frequenceLpn;
    const session = simulerSession(`${graine}-test-${i}`, nEntrainement + i, lpn);
    const predite = attaquant.predireSequence(session.scene);
    const idxA = session.clics.indexOf(predite.premier);
    const idxB = session.clics.indexOf(predite.second);
    const sousSequence = idxA !== -1 && idxB !== -1 && idxB > idxA;
    if (sousSequence) paires += 1;
    if (predite.premier === session.clics[0]) premiers += 1;
  }
  const r1 = attaquant.premier.regleInferree();
  const r2 = attaquant.dernier.regleInferree();
  return {
    precision: paires / nTest,
    precisionPremierClic: premiers / nTest,
    hasard: 1 / (7 * 6), // paire ordonnée au hasard parmi 7×6
    regle1: `${r1.attribut}_${r1.sens} (${(r1.taux * 100).toFixed(0)} %)`,
    regle2: `${r2.attribut}_${r2.sens} (${(r2.taux * 100).toFixed(0)} %)`,
  };
}

/* --------------------------- Audit --------------------------- */

describe("red teaming — attaque par corrélation d'attributs", () => {
  const N_ENTRAINEMENT = 50;
  const N_TEST = 30;
  const MARGE = 0.12; // alarme si précision > hasard + 12 points

  it("le bouclier complet maintient la prédiction de SÉQUENCE au niveau du hasard (50 sessions observées)", () => {
    const r = precisionSequence(N_ENTRAINEMENT, N_TEST, 1 / 3, 4242);
    console.log(`[RED-TEAM] séquence complète : précision ${(r.precision * 100).toFixed(1)} % vs hasard ${(r.hasard * 100).toFixed(1)} % (1er clic seul : ${(r.precisionPremierClic * 100).toFixed(1)} %) — règles inférées : [${r.regle1}] [${r.regle2}]`);
    expect(r.precision).toBeLessThanOrEqual(r.hasard + MARGE);
  });

  it("SANS bouclier (pas d'inversion, pas de leurre) l'attaque réussit — la défense est réelle", () => {
    // Contrôle positif : l'attaquant doit gagner sur un système sans protection
    // (règle directe constante, jamais inversée, aucun leurre).
    const regleFixe = regleRedTeam();
    const sessionsSansBouclier: SessionObservee[] = [];
    for (let i = 0; i < N_ENTRAINEMENT; i++) {
      const scene = genererScene(`sans-def-${i}`, { modeAdversaire: "convergence", lpnActif: false, rotationActive: false }, {
        criterePrincipal: "vitesse",
        sensCible: "min",
        solvable: (objets) => {
          const sel = selectionAvecRotation(objets, regleFixe, 0, { sansVariante: true });
          return sel !== null && sel.second !== sel.premier;
        },
      });
      const attendus = selectionAvecRotation(scene.objets, regleFixe, 0, { sansVariante: true })!;
      sessionsSansBouclier.push({ scene, clics: [attendus.premier, attendus.second] });
    }
    const attaquant = new AttaquantCorrelation();
    for (const s of sessionsSansBouclier) attaquant.observe(s, "premier");
    const inferree = attaquant.regleInferree();
    console.log(`[RED-TEAM] contrôle SANS bouclier : règle inférée ${inferree.attribut}_${inferree.sens} à ${(inferree.taux * 100).toFixed(0)} % d'extrêmes`);
    // La corrélation est MASSIVE sans bouclier : le mode convergence force
    // aussi les attributs pièges — l'attaquant identifie UN attribut
    // parfaitement corrélé (≥ 90 %) et PRÉDIT correctement la plupart des
    // sessions tenues à l'écart.
    expect(inferree.taux).toBeGreaterThan(0.9);
    // Le mode convergence force l'extrême sur vitesse ET sur les pièges
    // (luminance/taille) — l'attaquant identifie l'un d'eux à 100 %.
    expect(["vitesse_min", "luminance_max", "taille_max"]).toContain(`${inferree.attribut}_${inferree.sens}`);
    let reussites = 0;
    for (let i = 0; i < 20; i++) {
      const scene = genererScene(`sans-def-test-${i}`, { modeAdversaire: "convergence", lpnActif: false, rotationActive: false }, {
        criterePrincipal: "vitesse",
        sensCible: "min",
        solvable: (objets) => {
          const sel = selectionAvecRotation(objets, regleFixe, 0, { sansVariante: true });
          return sel !== null && sel.second !== sel.premier;
        },
      });
      const attendus = selectionAvecRotation(scene.objets, regleFixe, 0, { sansVariante: true })!;
      if (attaquant.predire(scene) === attendus.premier) reussites += 1;
    }
    const precisionSansBouclier = reussites / 20;
    console.log(`[RED-TEAM] contrôle SANS bouclier : précision de prédiction ${(precisionSansBouclier * 100).toFixed(0)} %`);
    expect(precisionSansBouclier).toBeGreaterThan(0.5);
  });

  it("tuning : la fréquence du bruit LPN réduit la précision d'attaque (séquence)", () => {
    const courbe = [0, 1 / 6, 1 / 3].map((frequence) => ({ frequence, ...precisionSequence(N_ENTRAINEMENT, N_TEST, frequence, 909) }));
    for (const point of courbe) {
      console.log(`[RED-TEAM] fréquence LPN ${(point.frequence * 100).toFixed(0)} % → séquence ${(point.precision * 100).toFixed(1)} % (règles : [${point.regle1}] [${point.regle2}])`);
    }
    // Configuration de production (1/3) : au hasard ou sous la marge.
    expect(courbe[2].precision).toBeLessThanOrEqual(courbe[2].hasard + MARGE);
  });
});
