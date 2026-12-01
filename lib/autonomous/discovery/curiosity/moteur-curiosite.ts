import "server-only";

/**
 * G-AKAE — MODULE 1 : AUTONOMOUS CURIOSITY ENGINE.
 *
 * Analyse les connaissances réellement disponibles (MemoireConnaissances),
 * détecte les LACUNES (domaines vides ou maigres), les CONTRADICTIONS
 * (contenus contradictoires dans un même domaine — signal du validateur),
 * les SUJETS PEU MAÎTRISÉS (états de maîtrise de entrainement-auto), et
 * produit des OBJECTIFS d'apprentissage dotés d'un score adaptatif à six
 * critères (incertitude, nouveauté, valeur informative, potentiel de
 * généralisation, coût de calcul, risque). Les objectifs sont poussés au
 * planificateur (FileTachesGakae) — jamais exécutés ici.
 */

import { randomUUID } from "node:crypto";
import type { Connaissance, ObjectifApprentissage, BudgetRessources, ModuleAgent, RapportModule } from "../../types";
import type { MemoireConnaissances } from "../../knowledge/memoire-connaissances";
import type { FileTachesGakae } from "../../pipeline/queue";

/** État de maîtrise d'un domaine — branché sur entrainement-auto si dispo. */
export interface EtatMaitriseDomaine {
  readonly domaine: string;
  /** [0,1] — 0 = inconnu, 1 = maîtrisé (mesuré, pas déclaré). */
  readonly maitrise: number;
  /** Taille du corpus de validation réel disponible. */
  readonly nValidations: number;
}

/** Une contradiction détectée entre deux connaissances. */
export interface ContradictionDetectee {
  readonly idA: string;
  readonly idB: string;
  readonly domaine: string;
  readonly extraitA: string;
  readonly extraitB: string;
  /** Similitude lexicale élevée + polarité opposée (heuristique honnête). */
  readonly motif: string;
}

/**
 * Score adaptatif (mission Module 1). Tous les critères dans [0,1] ;
 * le total pondère la valeur et pénalise le coût et le risque :
 * total = 0.28·incertitude + 0.22·nouveauté + 0.2·valeur
 *       + 0.15·généralisation + 0.1·(1−coût) + 0.05·(1−risque)
 */
export function scorerObjectif(params: {
  incertitude: number;
  nouveaute: number;
  valeurInformative: number;
  potentialGeneralisation: number;
  coutCalcul: number;
  risque: number;
}): ObjectifApprentissage["score"] {
  const borne = (x: number) => Math.min(1, Math.max(0, x));
  const incertitude = borne(params.incertitude);
  const nouveaute = borne(params.nouveaute);
  const valeurInformative = borne(params.valeurInformative);
  const potentialGeneralisation = borne(params.potentialGeneralisation);
  const coutCalcul = borne(params.coutCalcul);
  const risque = borne(params.risque);
  const total =
    0.28 * incertitude +
    0.22 * nouveaute +
    0.2 * valeurInformative +
    0.15 * potentialGeneralisation +
    0.1 * (1 - coutCalcul) +
    0.05 * (1 - risque);
  return { incertitude, nouveaute, valeurInformative, potentialGeneralisation, coutCalcul, risque, total: Math.round(total * 1000) / 1000 };
}

/** Détecte les lacunes : domaines connus mais sans connaissances confirmées. */
export function detecterLacunes(connaissances: readonly Connaissance[], domainesCibles: readonly string[]): string[] {
  const parDomaine = new Map<string, { n: number; confirmees: number }>();
  for (const domaine of domainesCibles) parDomaine.set(domaine, { n: 0, confirmees: 0 });
  for (const c of connaissances) {
    const s = parDomaine.get(c.domaine) ?? { n: 0, confirmees: 0 };
    s.n++;
    if (c.categorie === "CONFIRMED" || c.categorie === "MATHEMATICAL") s.confirmees++;
    parDomaine.set(c.domaine, s);
  }
  const lacunes: string[] = [];
  for (const [domaine, s] of parDomaine) {
    if (s.n === 0 || s.confirmees === 0) lacunes.push(domaine);
  }
  return lacunes;
}

/**
 * Détecte les contradictions par heuristique lexicale honnête : deux
 * connaissances du même domaine partageant un sujet (mot-clé commun non
 * trivial) mais affirmant des prédicats opposés (négation : ne/n'/pas/
 * aucun/faux). Ce sont des SIGNAUX à investiguer, pas des verdicts.
 */
export function detecterContradictions(connaissances: readonly Connaissance[]): ContradictionDetectee[] {
  const NEG = /\b(ne\s|n'|pas |aucun |jamais |faux|erron)/i;
  const contradictions: ContradictionDetectee[] = [];
  const eligibles = connaissances.filter(
    (c) => c.categorie !== "REJECTED" && c.categorie !== "SUPERSEDED",
  );
  for (let i = 0; i < eligibles.length; i++) {
    for (let j = i + 1; j < eligibles.length; j++) {
      const a = eligibles[i];
      const b = eligibles[j];
      if (a.domaine !== b.domaine) continue;
      const motsA = new Set(a.contenu.toLowerCase().match(/[a-zà-ÿ]{5,}/g) ?? []);
      const motsB = b.contenu.toLowerCase().match(/[a-zà-ÿ]{5,}/g) ?? [];
      const commun = motsB.filter((m) => motsA.has(m));
      if (commun.length < 2) continue; // sujet partagé insuffisant
      const polariteA = NEG.test(a.contenu);
      const polariteB = NEG.test(b.contenu);
      if (polariteA !== polariteB) {
        contradictions.push({
          idA: a.id,
          idB: b.id,
          domaine: a.domaine,
          extraitA: a.contenu.slice(0, 120),
          extraitB: b.contenu.slice(0, 120),
          motif: `sujet commun [${commun.slice(0, 4).join(", ")}] + polarités opposées`,
        });
      }
    }
  }
  return contradictions;
}

/** Le moteur de curiosité — ModuleAgent exécutable par l'orchestrateur. */
export class MoteurCuriosite implements ModuleAgent {
  readonly id = "curiosite";
  readonly nom = "Autonomous Curiosity Engine";
  private cycles = 0;

  constructor(
    private readonly memoire: MemoireConnaissances,
    private readonly file: FileTachesGakae,
    private readonly etatsMaitrise: readonly EtatMaitriseDomaine[] = [],
    private readonly domainesCibles: readonly string[] = ["mathematiques", "physique", "logique", "langage", "systemes"],
  ) {}

  /** Génère les objectifs du cycle courant (pur, testable). */
  produireObjectifs(): ObjectifApprentissage[] {
    const connaissances = this.memoire.lister({ inclureRejetees: false });
    const objectifs: ObjectifApprentissage[] = [];
    const maintenant = new Date().toISOString();

    // 1) Lacunes : domaines sans rien de confirmé → incertitude maximale.
    for (const domaine of detecterLacunes(connaissances, this.domainesCibles)) {
      objectifs.push({
        id: `obj${randomUUID().slice(0, 10)}`,
        titre: `Combler la lacune « ${domaine} »`,
        question: `Que savons-nous réellement de « ${domaine} » ? Quelles hypothèses testables produire ?`,
        domaine,
        score: scorerObjectif({ incertitude: 0.9, nouveaute: 0.7, valeurInformative: 0.8, potentialGeneralisation: 0.6, coutCalcul: 0.3, risque: 0.1 }),
        statut: "nouveau",
        creeLe: maintenant,
      });
    }

    // 2) Contradictions → objectifs d'arbitrage par expérience.
    for (const contra of detecterContradictions(connaissances).slice(0, 5)) {
      objectifs.push({
        id: `obj${randomUUID().slice(0, 10)}`,
        titre: `Arbitrer la contradiction ${contra.idA} ↔ ${contra.idB}`,
        question: `Laquelle des deux affirmations du domaine ${contra.domaine} résiste à l'expérience ? (${contra.motif})`,
        domaine: contra.domaine,
        score: scorerObjectif({ incertitude: 1, nouveaute: 0.4, valeurInformative: 0.9, potentialGeneralisation: 0.4, coutCalcul: 0.4, risque: 0.2 }),
        statut: "nouveau",
        creeLe: maintenant,
      });
    }

    // 3) Sujets peu maîtrisés (états de maîtrise mesurés fournis).
    for (const etat of this.etatsMaitrise) {
      if (etat.maitrise < 0.5) {
        objectifs.push({
          id: `obj${randomUUID().slice(0, 10)}`,
          titre: `Renforcer « ${etat.domaine} » (maîtrise mesurée ${(etat.maitrise * 100).toFixed(0)} %)`,
          question: `Quels exercices/validations font progresser la maîtrise mesurée de « ${etat.domaine} » au-delà de 50 % ?`,
          domaine: etat.domaine,
          score: scorerObjectif({
            incertitude: 1 - etat.maitrise,
            nouveaute: 0.3,
            valeurInformative: 0.6,
            potentialGeneralisation: etat.nValidations > 0 ? 0.5 : 0.7,
            coutCalcul: 0.5,
            risque: 0.1,
          }),
          statut: "nouveau",
          creeLe: maintenant,
        });
      }
    }

    // 4) Améliorables : connaissances à confiance moyenne (0.3–0.7).
    for (const c of connaissances.filter((x) => x.confiance >= 0.3 && x.confiance < 0.7).slice(0, 4)) {
      objectifs.push({
        id: `obj${randomUUID().slice(0, 10)}`,
        titre: `Consolider « ${c.contenu.slice(0, 60)}… » (confiance ${c.confiance})`,
        question: `Quelle expérience ou démonstration porte la confiance de cette connaissance au-delà de 0.7 ?`,
        domaine: c.domaine,
        score: scorerObjectif({ incertitude: 0.6, nouveaute: 0.2, valeurInformative: 0.7, potentialGeneralisation: 0.5, coutCalcul: 0.4, risque: 0.15 }),
        statut: "nouveau",
        creeLe: maintenant,
      });
    }

    return objectifs.sort((a, b) => b.score.total - a.score.total);
  }

  async executerCycle(budget: BudgetRessources): Promise<RapportModule> {
    const debut = Date.now();
    this.cycles++;
    const actions: string[] = [];
    const produites: string[] = [];
    const erreurs: string[] = [];
    try {
      const objectifs = this.produireObjectifs();
      const retenus = objectifs.slice(0, Math.max(1, Math.min(budget.operations, 6)));
      for (const objectif of retenus) {
        this.file.ajouter({ type: "objectif", charge: { objectifId: objectif.id, question: objectif.question, domaine: objectif.domaine }, priorite: objectif.score.total * 100 });
        produites.push(objectif.id);
      }
      await this.file.enregistrer();
      actions.push(`${retenus.length} objectif(s) poussé(s) au planificateur sur ${objectifs.length} détecté(s)`);
    } catch (err) {
      erreurs.push(String(err));
    }
    return { moduleId: this.id, cycle: this.cycles, actions, produites, erreurs, dureeMs: Date.now() - debut };
  }
}
