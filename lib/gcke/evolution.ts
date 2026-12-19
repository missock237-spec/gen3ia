import { idAleatoire } from "./ids";
import type { GckeStore } from "./store";
import type { Affirmation, VersionConnaissance } from "./types";

/**
 * MOTEUR 11 — KNOWLEDGE EVOLUTION.
 *
 * Cycle de vie des connaissances : versionner chaque changement majeur,
 * fusionner les doublons, marquer l'obsolescence (sans jamais supprimer),
 * permettre le retour arrière version par version, conserver l'historique.
 *
 * Règles :
 *  - toute évolution de statut/confiance majeure crée une VersionConnaissance ;
 *  - rollback = republication du CONTENU d'une version antérieure (nouvelle
 *    version en tête, jamais de suppression d'historique) ;
 *  - fusion de doublons = redirection des preuves vers l'affirmation
 *    canonique + archivage du doublon en `rejected` (fusion_note).
 */

export async function versionner(
  store: GckeStore,
  affirmation: Affirmation,
  note: string,
): Promise<VersionConnaissance> {
  const version: VersionConnaissance = {
    id: idAleatoire("vc"),
    affirmationId: affirmation.id,
    version: affirmation.version,
    contenu: { ...affirmation } as unknown as Record<string, unknown>,
    note,
    creeLe: new Date().toISOString(),
  };
  await store.enregistrerVersionConnaissance(version);
  return version;
}

/** Évolue une affirmation en archivant la version courante d'abord. */
export async function évoluer(
  store: GckeStore,
  id: string,
  mutation: (a: Affirmation) => Affirmation,
  note: string,
): Promise<Affirmation | null> {
  const actuelle = await store.affirmation(id);
  if (!actuelle) return null;
  await versionner(store, actuelle, note);
  const suivante = mutation(actuelle);
  const nouvelle: Affirmation = { ...suivante, version: actuelle.version + 1 };
  await store.enregistrerAffirmation(nouvelle);
  return nouvelle;
}

/** Rollback : republication du contenu d'une version antérieure. */
export async function restaurerVersion(store: GckeStore, versionId: string): Promise<Affirmation | null> {
  const version = await store.versionConnaissance(versionId);
  if (!version) return null;
  const contenu = version.contenu as unknown as Affirmation;
  const actuelle = await store.affirmation(version.affirmationId);
  if (!actuelle) return null;
  await versionner(store, actuelle, `rollback → v${version.version} (${version.note})`);
  const restaurée: Affirmation = { ...contenu, version: actuelle.version + 1, obsolete: false };
  await store.enregistrerAffirmation(restaurée);
  return restaurée;
}

/** Marque une affirmation périmée en pointant son successeur (conservée). */
export async function marquerObsolete(store: GckeStore, id: string, raison: string): Promise<Affirmation | null> {
  return évoluer(
    store,
    id,
    (a) => ({ ...a, obsolete: true, statut: "outdated", fraicheur: Math.min(a.fraicheur, 0.1) }),
    `obsolescence: ${raison}`.slice(0, 120),
  );
}

/**
 * Fusionne un doublon dans la canonique : les sources/preuves migrantes
 * sont ajoutées à la canonique (dédoublonnées), le doublon est archivé.
 */
export async function fusionnerDoublons(store: GckeStore, idCanonique: string, idDoublon: string): Promise<Affirmation | null> {
  if (idCanonique === idDoublon) return null;
  const canonique = await store.affirmation(idCanonique);
  const doublon = await store.affirmation(idDoublon);
  if (!canonique || !doublon) return null;
  await versionner(store, canonique, `fusion ← ${idDoublon}`);
  const fusion: Affirmation = {
    ...canonique,
    sources: [...new Set([...canonique.sources, ...doublon.sources])],
    preuves: [...new Set([...canonique.preuves, ...doublon.preuves])],
    version: canonique.version + 1,
  };
  await store.enregistrerAffirmation(fusion);
  await store.enregistrerAffirmation({
    ...doublon,
    statut: "rejected",
    contexte: `[fusionné dans ${idCanonique}] ${doublon.contexte}`.slice(0, 300),
    version: doublon.version + 1,
  });
  return fusion;
}
