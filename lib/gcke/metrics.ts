import { performance } from "node:perf_hooks";

/**
 * MÉTRIQUES GCKE (Partie 10 — performance).
 *
 * Mesures réelles : RSS, heap, CPU utilisateur/système, latences des
 * opérations cognitives. Borné en mémoire (anneau de N mesures).
 */

export interface MesureRamCpu {
  horodatage: string;
  rssMo: number;
  heapMo: number;
  cpuUtilisateurMs: number;
  cpuSystemeMs: number;
}

export interface MesureLatence {
  opération: string;
  ms: number;
  horodatage: string;
}

const TAILLE_ANNEAU = 200;

export class MétriquesGcke {
  private readonly mesures: MesureRamCpu[] = [];
  private readonly latences: MesureLatence[] = [];

  échantillonner(): MesureRamCpu {
    const cpu = process.cpuUsage();
    const m: MesureRamCpu = {
      horodatage: new Date().toISOString(),
      rssMo: Math.round(process.memoryUsage().rss / 1024 / 1024),
      heapMo: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      cpuUtilisateurMs: Math.round(cpu.user / 1000),
      cpuSystemeMs: Math.round(cpu.system / 1000),
    };
    this.mesures.push(m);
    if (this.mesures.length > TAILLE_ANNEAU) this.mesures.shift();
    return m;
  }

  /** Chronomètre une opération async et enregistre sa latence. */
  async chronométrer<T>(opération: string, fn: () => Promise<T>): Promise<T> {
    const début = performance.now();
    try {
      return await fn();
    } finally {
      this.latences.push({ opération, ms: Math.round((performance.now() - début) * 10) / 10, horodatage: new Date().toISOString() });
      if (this.latences.length > TAILLE_ANNEAU) this.latences.shift();
    }
  }

  résumé() {
    const moyenne = (arr: number[]) => (arr.length > 0 ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);
    return {
      dernièreRam: this.mesures[this.mesures.length - 1] ?? this.échantillonner(),
      latencesMoyennesMs: Object.fromEntries(
        [...new Set(this.latences.map((l) => l.opération))].map((op) => [
          op,
          moyenne(this.latences.filter((l) => l.opération === op).map((l) => l.ms)),
        ]),
      ),
      nbMesures: this.mesures.length,
    };
  }
}

export const métriques = new MétriquesGcke();
