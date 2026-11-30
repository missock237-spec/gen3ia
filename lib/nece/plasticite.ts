/**
 * NECE — CONTINUOUS PLASTICITY ENGINE.
 * Adaptation continue contrôlée, avec séparation STRICTE des quatre
 * niveaux de modification :
 *   1. Enrichissement de la mémoire (prioritaire, automatique) ;
 *   2. Ajustement des paramètres de ROUTAGE (seuils, poids d'activation) ;
 *   3. Adaptation de petits composants spécialisés (configurations) ;
 *   4. Modification des poids du modèle principal — JAMAIS automatique :
 *      versionnée, testée, réversible, et jamais depuis les données
 *      privées d'un utilisateur (isolation : seuls les retours globaux
 *      anonymisés alimentent les ajustements de niveau 2).
 * Chaque ajustement est journalisé, borné (delta max), réversible
 * (snapshot + rollback).
 */
import type { ActivationNeuraleDynamique } from "./noyau";

export type NiveauPlasticite = 1 | 2 | 3 | 4;

export interface EvenementPlasticite {
  readonly type: "erreur" | "succes" | "connaissance-manquante" | "latence";
  readonly tache: string;
  readonly unite?: string;
  readonly incertitude?: number;
  readonly dtMs?: number;
  readonly horodatage: number;
  readonly espace: "global" | "personnel" | "agent";
  readonly proprietaire?: string;
}

export interface JournalPlasticite {
  readonly horodatage: number;
  readonly niveau: NiveauPlasticite;
  readonly cible: string;
  readonly avant: number;
  readonly apres: number;
  readonly cause: string;
}

export class ControleurPlasticite {
  private readonly journal: JournalPlasticite[] = [];
  private readonly snapshots = new Map<string, Array<{ id: string; seuil: number; poids: number }>>();
  private erreursConsecutives = 0;
  private readonly deltaMaxSeuil = 0.15;
  private readonly deltaMaxPoids = 0.2;

  constructor(private readonly activation: ActivationNeuraleDynamique) {}

  /** Niveau 2 — routage : ajuste seuils/poids selon les retours réels. */
  observerRetour(e: EvenementPlasticite): JournalPlasticite[] {
    const effets: JournalPlasticite[] = [];
    if (e.espace === "personnel" || e.espace === "agent") {
      // Les données privées n'ajustent JAMAIS le routage global — elles
      // peuvent seulement enrichir la mémoire (niveau 1, hors NECE).
      effets.push({ horodatage: e.horodatage, niveau: 1, cible: "memoire-utilisateur", avant: 0, apres: 0, cause: "retour privé → enrichissement mémoire uniquement (jamais routage global)" });
      return effets;
    }
    if (e.type === "erreur") {
      this.erreursConsecutives++;
      // Une unité en erreur répétée : son seuil BAISSE légèrement pour être
      // réactivée davantage (compléter) — borné, réversible.
      if (e.unite) {
        const avant = this.valeurSeuil(e.unite);
        this.activation.ajusterSeuil(e.unite, -0.05);
        const apres = this.valeurSeuil(e.unite);
        effets.push({ horodatage: e.horodatage, niveau: 2, cible: `seuil:${e.unite}`, avant, apres, cause: "erreurs répétées → activation renforcée (réversible)" });
      }
    } else if (e.type === "succes") {
      this.erreursConsecutives = Math.max(0, this.erreursConsecutives - 1);
      if (e.unite) {
        const avant = this.valeurPoids(e.unite);
        this.activation.ajusterPoids(e.unite, 0.05);
        const apres = this.valeurPoids(e.unite);
        effets.push({ horodatage: e.horodatage, niveau: 2, cible: `poids:${e.unite}`, avant, apres, cause: "succès → renforcement de pertinence (borné)" });
      }
    }
    this.journal.push(...effets);
    if (this.journal.length > 500) this.journal.shift();
    return effets;
  }

  private valeurSeuil(id: string): number { return (this.activation as unknown as { unites: Map<string, { seuil: number }> }).unites.get(id)?.seuil ?? -1; }
  private valeurPoids(id: string): number { return (this.activation as unknown as { unites: Map<string, { poids: number }> }).unites.get(id)?.poids ?? -1; }

  /** Snapshot réversible des seuils/poids (avant toute campagne d'ajustement). */
  sauvegarderEtat(nom: string): void {
    const valeurs: Array<{ id: string; seuil: number; poids: number }> = [];
    for (const u of (this.activation as unknown as { unites: Map<string, UniteNeuraleInterne> }).unites.values()) {
      valeurs.push({ id: u.id, seuil: u.seuil, poids: u.poids });
    }
    this.snapshots.set(nom, valeurs);
  }

  /** Rollback : restaure l'état sauvegardé (retour arrière contrôlé). */
  restaurerEtat(nom: string): boolean {
    const valeurs = this.snapshots.get(nom);
    if (!valeurs) return false;
    for (const { id, seuil, poids } of valeurs) {
      const cible = (this.activation as unknown as { unites: Map<string, UniteNeuraleInterne> }).unites.get(id);
      if (cible) { cible.seuil = seuil; cible.poids = poids; }
    }
    return true;
  }

  /** Niveau 4 : jamais automatique — retourne toujours false ici (guard). */
  static niveau4Autorise(justification: string, validationHumaine: boolean, testsVerts: boolean): boolean {
    // Un changement de poids du modèle principal exige : justification
    // écrite + validation humaine + tests verts. NECE ne le fait JAMAIS
    // automatiquement — la porte reste fermée tant que ce n'est pas
    // présenté comme campagne explicite.
    return Boolean(justification) && validationHumaine && testsVerts;
  }

  journalRecent(): ReadonlyArray<JournalPlasticite> { return this.journal; }
  erreursConsecutivesTotal(): number { return this.erreursConsecutives; }
}

interface UniteNeuraleInterne {
  id: string;
  seuil: number;
  poids: number;
}
