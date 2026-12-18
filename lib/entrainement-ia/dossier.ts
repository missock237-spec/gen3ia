import "server-only";

import { createHash } from "node:crypto";

import { newUlid, listJson, readJsonIfExists, userKey, userDir, writeJson } from "@/lib/storage/user-data-store";

import type { DossierEntrainementIA, MesuresEtape, ModeIA, Palier, ResultatExamen, VerdictUtilisateur } from "./types";

/* ------------------------------------------------------------------ */
/* DOSSIER D'ENTRAÎNEMENT — HISTORIQUE DURABLE PAR IA                     */
/*                                                                        */
/* Mandat : « gen3 doit garder en historique les différentes IA qu'il      */
/* entraîne pour savoir que si la même IA est ramenée il ne doit pas       */
/* l'entraîner depuis le début mais depuis le point sur lequel elle a     */
/* été arrêtée ».                                                         */
/*                                                                        */
/* Identité durable = EMPreinte sha256 du code source : la même IA        */
/* ré-envoyée (même code) → même empreinte → gen3 rouvre le dossier        */
/* existant et reprend au palier archivé.                                 */
/* ------------------------------------------------------------------ */

const PREFIXE_DOSSIERS = "entrainement-ia/dossiers";

function cleDossier(userId: string, dossierId: string): string {
  return userKey(userId, PREFIXE_DOSSIERS, `${dossierId}.json`);
}

/** Empreinte durable d'une IA (sha256 tronqué du code source). */
export function empreinteCodeSource(codeSource: string): string {
  return createHash("sha256").update(codeSource, "utf8").digest("hex").slice(0, 32);
}

/** Liste tous les dossiers d'entraînement d'un utilisateur. */
export async function listDossiersIA(userId: string): Promise<DossierEntrainementIA[]> {
  return listJson<DossierEntrainementIA>(userDir(userId, PREFIXE_DOSSIERS), { maxBytesPerDoc: 2_000_000 });
}

/** Ouvre (ou REPREND) le dossier d'entraînement d'une IA envoyée. */
export async function ouvrirDossier(
  userId: string,
  params: {
    nom: string;
    codeSource: string;
    mode: ModeIA;
    entrainementExterne: boolean;
    palierMesureInitial: Palier;
  },
): Promise<{ dossier: DossierEntrainementIA; reprise: boolean }> {
  const empreinte = empreinteCodeSource(params.codeSource);
  const existants = await listDossiersIA(userId);
  const ancien = existants.find((d) => d.empreinte === empreinte);

  if (ancien) {
    // REPRISE — jamais de ré-entraînement depuis zéro : gen3 repart du
    // palier archivé et de l'étape où l'IA s'était arrêtée.
    const repris: DossierEntrainementIA = {
      ...ancien,
      nom: params.nom || ancien.nom,
      dateMaj: new Date().toISOString(),
      statut: ancien.statut === "termine" ? "termine" : "en-cours",
      plansUtilises: [...ancien.plansUtilises],
    };
    await writeJson(cleDossier(userId, repris.id), repris);
    return { dossier: repris, reprise: true };
  }

  const dossier: DossierEntrainementIA = {
    id: newUlid(),
    empreinte,
    nom: params.nom,
    mode: params.mode,
    dateEnvoi: new Date().toISOString(),
    dateMaj: new Date().toISOString(),
    entrainementExterne: params.entrainementExterne,
    // IA déjà entraînée ailleurs → palier de départ MESURÉ (examen de
    // niveau réel) ; IA neuve → 0.
    palierDepart: params.palierMesureInitial,
    palierCourant: params.palierMesureInitial,
    statut: "nouveau",
    etapeActuelle: "injection",
    plansUtilises: [],
    mesures: [],
    examens: [],
    verdicts: [],
    totalPairesInjectees: 0,
    totalPairesSupervisees: 0,
  };
  await writeJson(cleDossier(userId, dossier.id), dossier);
  return { dossier, reprise: false };
}

/** Lit un dossier précis (null s'il est absent). */
export async function lireDossier(userId: string, dossierId: string): Promise<DossierEntrainementIA | null> {
  return readJsonIfExists<DossierEntrainementIA>(cleDossier(userId, dossierId), { maxBytes: 2_000_000 });
}

/** Retrouve un dossier par EMPREINTE (reprise inter-sessions). */
export async function trouverParEmpreinte(userId: string, empreinte: string): Promise<DossierEntrainementIA | null> {
  const dossiers = await listDossiersIA(userId);
  return dossiers.find((d) => d.empreinte === empreinte) ?? null;
}

/** Persiste une mesure d'étape + l'état courant du dossier. */
export async function enregistrerMesure(
  userId: string,
  dossierId: string,
  mutation: (d: DossierEntrainementIA) => DossierEntrainementIA,
): Promise<DossierEntrainementIA> {
  const dossier = await lireDossier(userId, dossierId);
  if (!dossier) throw new Error(`dossier introuvable : ${dossierId}`);
  const maj = { ...mutation(dossier), dateMaj: new Date().toISOString() };
  await writeJson(cleDossier(userId, dossierId), maj);
  return maj;
}

/** Archiver un examen inédit (étape 3). */
export function fusionExamen(dossier: DossierEntrainementIA, examen: ResultatExamen, etapeSuivante: DossierEntrainementIA["etapeActuelle"]): DossierEntrainementIA {
  const palierMesure = examen.palierMesure;
  return {
    ...dossier,
    examens: [...dossier.examens.slice(-9), examen],
    palierCourant: Math.max(dossier.palierCourant, palierMesure) as Palier,
    statut: "attente-verdict",
    etapeActuelle: etapeSuivante,
  };
}

/** Archiver une mesure d'étape 1/2. */
export function fusionMesure(dossier: DossierEntrainementIA, mesure: MesuresEtape, statut: DossierEntrainementIA["statut"], etapeSuivante: DossierEntrainementIA["etapeActuelle"]): DossierEntrainementIA {
  return {
    ...dossier,
    mesures: [...dossier.mesures.slice(-29), mesure],
    statut,
    etapeActuelle: etapeSuivante,
    totalPairesInjectees: dossier.totalPairesInjectees + (mesure.pairesInjectees ?? 0),
    totalPairesSupervisees: dossier.totalPairesSupervisees + (mesure.pairesSupervisees ?? 0),
  };
}

/** Archiver le verdict utilisateur (étape 4). */
export function fusionVerdict(dossier: DossierEntrainementIA, verdict: VerdictUtilisateur, statut: DossierEntrainementIA["statut"], etapeSuivante: DossierEntrainementIA["etapeActuelle"]): DossierEntrainementIA {
  return {
    ...dossier,
    verdicts: [...dossier.verdicts.slice(-19), verdict],
    statut,
    etapeActuelle: etapeSuivante,
    palierCourant: verdict.palierApres,
  };
}
