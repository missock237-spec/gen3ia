/**
 * CLIENT DE PERSISTANCE — stockage local distribué (Tâche 4).
 *
 * Sur IndexedDB (navigateur) ou Map (tests/devices virtuels) via
 * `StockageLocal`. Fonctions :
 *   · écriture d'une colonne : poids float32 → QUANTIFICATION 2-bit
 *     (lib/neural/compression/quantification — le même packer que le banc
 *     INT4/2-bit) → enregistrement versionné avec traceId ;
 *   · lecture : décompression vers Float32Array EXACTE en float32 — la
 *     quantification ne porte que sur le STOCKAGE, jamais sur le calcul
 *     (garde-fou du plan) ;
 *   · chiffrement AES-GCM (crypto.subtle, clé dérivée PBKDF2-SHA256,
 *     IV aléatoire par enregistrement) pour les données sensibles.
 */
import { dequantifier, quantifier } from "@/lib/neural/compression/quantification";
import { STORES, type ColonnePersistee, type StockageLocal } from "./schema";

/** Stockage en mémoire (tests + devices virtuels du simulateur). */
export function stockageMemoire(): StockageLocal & { dump(): Map<string, Map<string, unknown>> } {
  const bases = new Map<string, Map<string, unknown>>();
  const base = (store: string): Map<string, unknown> => {
    let m = bases.get(store);
    if (!m) { m = new Map(); bases.set(store, m); }
    return m;
  };
  return {
    async put(store, cle, valeur) { base(store).set(cle, valeur); },
    async get(store, cle) { return base(store).get(cle) ?? null; },
    async delete(store, cle) { base(store).delete(cle); },
    async listerCles(store) { return [...base(store).keys()].sort(); },
    async listerValeurs<T>(store: string): Promise<T[]> {
      const cles = await this.listerCles(store);
      return cles.map((c) => base(store).get(c) as T);
    },
    dump() { return bases; },
  };
}

/** Client de persistance d'un device. */
export class ClientPersistance {
  readonly device: string;
  private stockage: StockageLocal;
  private cleAes: CryptoKey | null = null;
  private compteurVersion = 0;

  constructor(device: string, stockage: StockageLocal) {
    this.device = device;
    this.stockage = stockage;
  }

  /** Écrit une colonne : float32 → 2-bit + version + traceId. */
  async ecrireColonne(id: number, empreinte: string, poids: Float32Array, traceId: string, horodatage = Date.now()): Promise<ColonnePersistee> {
    const q = quantifier(poids, 2);
    this.compteurVersion += 1;
    const colonne: ColonnePersistee = {
      id,
      empreinte,
      version: Math.max(this.compteurVersion, (await this.lireColonne(id))?.version ?? 0) + 1,
      traceId,
      horodatage,
      codes: q.codes,
      echelle: q.echelle,
      nbPoids: poids.length,
    };
    this.compteurVersion = colonne.version;
    await this.stockage.put(STORES.colonnes, cleColonne(id), colonne);
    return colonne;
  }

  /** Lit une colonne et rend ses poids en Float32Array exacte. */
  async lireColonne(id: number): Promise<ColonnePersistee | null> {
    return (await this.stockage.get(STORES.colonnes, cleColonne(id))) as ColonnePersistee | null;
  }

  async poidsDeColonne(id: number): Promise<Float32Array | null> {
    const c = await this.lireColonne(id);
    return c ? dequantifier({ bits: 2, codes: c.codes, echelle: c.echelle, nbParams: c.nbPoids }) : null;
  }

  /** Mémoire épisodique locale. */
  async ecrireEpisode(id: string, contenu: string, traceId: string, horodatage = Date.now()): Promise<void> {
    await this.stockage.put(STORES.episodes, id, { id, traceId, horodatage, contenu });
  }

  async episodes(): Promise<Array<{ id: string; traceId: string; horodatage: number; contenu: string }>> {
    return this.stockage.listerValeurs(STORES.episodes);
  }

  /** Chiffrement AES-GCM (crypto.subtle) — clé dérivée PBKDF2 une fois. */
  async chiffre(clair: string, motDePasse: string): Promise<{ iv: string; donnees: string }> {
    const cle = await cleDe(motDePasse);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encode = new TextEncoder().encode(clair);
    const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cle, encode));
    return { iv: versB64(iv), donnees: versB64(chiffre) };
  }

  async dechiffre(paquet: { iv: string; donnees: string }, motDePasse: string): Promise<string> {
    const cle = await cleDe(motDePasse);
    const dechiffre = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(depuisB64(paquet.iv)) },
      cle,
      new Uint8Array(depuisB64(paquet.donnees)),
    );
    return new TextDecoder().decode(dechiffre);
  }
}

export const cleColonne = (id: number): string => `col-${id}`;

async function cleDe(motDePasse: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(motDePasse), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: new TextEncoder().encode("gen3-mesh-prive"), iterations: 100_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function versB64(octets: Uint8Array): string {
  return Buffer.from(octets).toString("base64");
}
function depuisB64(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, "base64"));
}
