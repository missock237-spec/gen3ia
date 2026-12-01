import "server-only";

/**
 * CONNEXION COGNITIVE — DÉFI ET VALIDATION SERVEUR (Phases 3-4).
 *
 * Protocole :
 *  1. DEMANDE — graine CSPRNG unique par tentative, associée à l'état C
 *     du compte, TTL 15-20 s, usage unique (suppression immédiate
 *     après usage → anti-rejeu) ;
 *  2. RÉSOLUTION MIROIR — le serveur rejoue le même moteur
 *     déterministe SANS rendu graphique et calcule les identifiants
 *     attendus selon la règle déchiffrée + l'état (variante C mod 4 ;
 *     rotation périodique ; bruit LPN actif 1 fois sur 3) ;
 *  3. VÉRIFICATION MULTI-CRITÈRES — séquence d'objets (clic leurre
 *     ignoré si LPN actif, position C mod 3), signature cinématique
 *     (durées d'appui dans la fenêtre calibrée), unicité de la graine ;
 *  4. INCRÉMENTATION / LOCKOUT — C++ après succès ; 3 échecs
 *     consécutifs → verrouillage à délai exponentiel (anti force brute).
 */

import { randomBytes } from "node:crypto";
import type { CleAttribut } from "./attributs";
import { genererScene, type EtatScene, type SceneCognitive } from "./moteur-scene";
import { chiffrerRegle, dechiffrerRegle, genererCodeSecours, hacherCodeSecours, type RegleChiffree } from "./regle";
import { selectionAvecRotation, variantePourC, type RegleCognitive } from "./selection";

/* --------------------------- Types de compte --------------------------- */

export interface CompteCognitif {
  readonly id: string;
  readonly etiquete: string; // libellé local (pas d'e-mail — plus d'inscription classique)
  readonly regleChiffree: RegleChiffree;
  /** Fenêtre de tolérance cinématique calibrée à l'enrôlement (ms). */
  readonly tolerance: { readonly appuiMedianMs: number; readonly ecart: number };
  /** Position de secours convenue à l'enrôlement (la position EFFECTIVE est C mod 3). */
  readonly positionLeurre: "apres_premier" | "avant_dernier";
  /** Compteur d'état C — partagé utilisateur/serveur (règle à état cyclique). */
  compteurC: number;
  echecsConsecutifs: number;
  /** Verrouillage exponentiel : époque (ms) jusqu'à laquelle le compte est fermé. */
  verrouilleJusqua: number;
  readonly codeSecoursHash: string;
  creeLe: string;
}

/** Réponse client normalisée (Phase 2 — interactions normalisées). */
export interface ClicNormalise {
  readonly objetId: number;
  readonly x: number;
  readonly y: number;
  /** Horodatage relatif (ms depuis le début de la scène côté client). */
  readonly tMs: number;
  /** Durée d'appui (ms) — canal cinématique invisible. */
  readonly dureeAppuiMs: number;
}

/* --------------------------- Constantes protocole --------------------------- */

export const TTL_DEFI_MS = 18_000; // fenêtre mission : 15-20 s
export const MAX_ECHECS = 3;
const FREQUENCE_LPN = 1 / 3; // environ 1 connexion sur 3
const INTERVALLE_MAX_MS = 12_000; // entre deux clics réels

/* --------------------------- Création du défi --------------------------- */

export interface EtatDefi {
  readonly seed: string;
  readonly compteId: string;
  readonly creeLe: number;
  readonly etatScene: EtatScene;
  readonly scene: SceneCognitive;
  readonly attendus: { readonly premier: number; readonly second: number };
  readonly regleEffective: RegleCognitive;
}

/**
 * Crée un défi : graine CSPRNG, état dérivé (adversaire alterné, LPN
 * bernoullien 1/3, rotation par C), scène générée DÉTERMINISTEMENT et
 * résolue en miroir. La VARIANTE (C mod 4) est appliquée UNE SEULE FOIS,
 * à l'intérieur de selectionAvecRotation.
 */
export function creerDefi(compte: CompteCognitif, numeroTentative: number): EtatDefi {
  const seed = randomBytes(16).toString("hex");
  const etatScene: EtatScene = {
    modeAdversaire: numeroTentative % 2 === 0 ? "convergence" : "dissociation",
    lpnActif: randomBytes(1)[0] / 256 < FREQUENCE_LPN,
    rotationActive: compte.compteurC > 0 && compte.compteurC % 15 === 0,
  };
  const regleBase = dechiffrerRegle(compte.regleChiffree, compte.id);
  // La VARIANTE (C mod 4) est appliquée UNE SEULE FOIS, à l'intérieur de
  // selectionAvecRotation — regleEffective n'en est que la projection pour
  // la fenêtre cinématique.
  const { regle: regleEffective } = variantePourC(regleBase, compte.compteurC);

  const scene = genererScene(seed, etatScene, {
    criterePrincipal: regleBase.principal.attribut as CleAttribut,
    sensCible: regleEffective.principal.sens,
    solvable: (objets) => {
      const sel = selectionAvecRotation(objets, regleBase, compte.compteurC);
      if (!sel) return false;
      // Le second clic doit être distinct du premier.
      return sel.second !== sel.premier;
    },
  });
  const attendus = selectionAvecRotation(scene.objets, regleBase, compte.compteurC);
  if (!attendus || attendus.second === attendus.premier) throw new Error("scène insolvable (solution non unique)");
  return { seed, compteId: compte.id, creeLe: Date.now(), etatScene, scene, attendus, regleEffective };
}

/* --------------------------- Vérification --------------------------- */

export interface ResultatVerification {
  readonly succes: boolean;
  readonly raisons: readonly string[];
  /** Détails traçables (audit, jamais exposés au client). */
  readonly details: { readonly lpnActif: boolean; readonly leurreDetecte: boolean; readonly cNouveau?: number };
}

/**
 * Position du leurre = C mod 3 (tête / milieu / queue) : DÉCOUPLÉE de la
 * variante de règle (C mod 4 — 3 et 4 sont premiers entre eux, donc sur
 * un cycle de 12 connexions toute combinaison position×variante apparaît
 * uniformément) — la position du leurre ne révèle RIEN de la variante.
 */
export type PositionLeurreEffective = "avant_premier" | "milieu" | "apres_dernier";

export function positionLeurreEffective(compteurC: number): PositionLeurreEffective {
  switch (compteurC % 3) {
    case 0: return "avant_premier";
    case 1: return "milieu";
    default: return "apres_dernier";
  }
}

/**
 * VÉRIFICATION MULTI-CRITÈRES (Phase 4, étape 3) :
 *  - graine jamais vue (usage unique) et non expirée (TTL) ;
 *  - séquence d'objets exacte, clic leurre ignoré si LPN actif (position
 *    effective C mod 3 — invisible pour un observateur) ;
 *  - signature cinématique : durée d'appui du clic concerné dans la
 *    fenêtre calibrée (médiane ± écart), intervalles plausibles.
 */
export function verifierReponse(
  defi: EtatDefi,
  compte: CompteCognitif,
  clics: readonly ClicNormalise[],
  graineDejaUtilisee: boolean,
  maintenant: number = Date.now(),
): ResultatVerification {
  const raisons: string[] = [];
  const lpnActif = defi.etatScene.lpnActif;

  // 0) Graine : unicité + TTL.
  if (graineDejaUtilisee) return { succes: false, raisons: ["graine déjà utilisée (anti-rejeu)"], details: { lpnActif, leurreDetecte: false } };
  if (maintenant - defi.creeLe > TTL_DEFI_MS) return { succes: false, raisons: ["défi expiré (TTL dépassé)"], details: { lpnActif, leurreDetecte: false } };
  if (clics.length < 2 || clics.length > 4) raisons.push("nombre de clics invalide");

  // 1) Séparation clics réels / leurre (le serveur SAIT où est le leurre ;
  //    un observateur ne peut pas le distinguer dans le flux).
  let clicsReels: ClicNormalise[];
  let leurreDetecte = false;
  if (lpnActif && clics.length >= 3) {
    const position = positionLeurreEffective(compte.compteurC);
    const iLeurre = position === "avant_premier" ? 0 : position === "milieu" ? 1 : clics.length - 1;
    leurreDetecte = true;
    clicsReels = clics.filter((_, i) => i !== iLeurre);
  } else {
    clicsReels = [...clics];
  }
  if (lpnActif && clics.length === 2) raisons.push("clic leurre attendu manquant (signal LPN actif)");

  // 2) Séquence d'objets attendue (résolution miroir).
  const { premier, second } = defi.attendus;
  if (clicsReels.length >= 2 && (clicsReels[0].objetId !== premier || clicsReels[1].objetId !== second)) {
    raisons.push("séquence d'objets incorrecte");
  }

  // 3) Signature cinématique : fenêtre de tolérance calibrée.
  const { appuiMedianMs, ecart } = compte.tolerance;
  const cible = defi.regleEffective.gestuel;
  const indexCible = cible.objet === "premier" ? 0 : 1;
  const clicCible = clicsReels[indexCible];
  if (!clicCible) {
    raisons.push("clic cinématique manquant");
  } else {
    const duree = clicCible.dureeAppuiMs;
    const borneBasse = Math.max(60, appuiMedianMs - ecart * 2);
    const borneHaute = appuiMedianMs + ecart * 2.5;
    if (cible.type === "appui_long" && (duree < borneBasse || duree > Math.min(borneHaute, 1600))) {
      raisons.push(`appui long hors fenêtre (${Math.round(duree)} ms, attendu ${Math.round(borneBasse)}-${Math.round(Math.min(borneHaute, 1600))} ms)`);
    }
    if (cible.type === "toucher_rapide" && duree > Math.min(180, appuiMedianMs + ecart)) {
      raisons.push(`toucher rapide trop long (${Math.round(duree)} ms, attendu ≤ ${Math.round(Math.min(180, appuiMedianMs + ecart))} ms)`);
    }
  }
  // Intervalles plausibles (humains) entre clics réels.
  for (let i = 1; i < clicsReels.length; i++) {
    const delta = clicsReels[i].tMs - clicsReels[i - 1].tMs;
    if (delta < 60 || delta > INTERVALLE_MAX_MS) raisons.push("intervalle entre clics hors plage humaine");
    break;
  }

  return {
    succes: raisons.length === 0,
    raisons,
    details: { lpnActif, leurreDetecte, cNouveau: raisons.length === 0 ? compte.compteurC + 1 : undefined },
  };
}

/**
 * GESTION DES ÉCHECS ET INCRÉMENTATION (Phase 4, étape 4) : succès →
 * C++ et remise à zéro des échecs ; échec → échecs++ ; 3 échecs
 * consécutifs → verrouillage à délai exponentiel (2^n minutes).
 */
export function appliquerIssue(compte: CompteCognitif, resultat: ResultatVerification, maintenant: number = Date.now()): { compteurC: number; echecsConsecutifs: number; verrouilleJusqua: number; verrouille: boolean } {
  if (resultat.succes) {
    return { compteurC: compte.compteurC + 1, echecsConsecutifs: 0, verrouilleJusqua: 0, verrouille: false };
  }
  const echecs = compte.echecsConsecutifs + 1;
  const verrouille = echecs >= MAX_ECHECS;
  const delaiMin = verrouille ? Math.min(60, 2 ** (echecs - MAX_ECHECS + 1)) : 0; // 2, 4, 8… min plafonné
  return {
    compteurC: compte.compteurC,
    echecsConsecutifs: echecs,
    verrouilleJusqua: verrouille ? maintenant + delaiMin * 60_000 : compte.verrouilleJusqua,
    verrouille,
  };
}

/** Compte verrouillé ? (contrôle à chaque demande de défi) */
export function estVerrouille(compte: CompteCognitif, maintenant: number = Date.now()): boolean {
  return compte.verrouilleJusqua > maintenant;
}

/* --------------------------- Enrôlement (Phase 1) --------------------------- */

export interface ResultatEnrolement {
  readonly compte: CompteCognitif;
  /** Code de secours — retourné UNE SEULE FOIS, jamais stocké en clair. */
  readonly codeSecours: string;
}

/**
 * FINALISE L'ENRÔLEMENT : règle choisie par l'utilisateur → chiffrée
 * immédiatement (clé maître dédiée) ; tolérance calibrée sur les 3-5
 * scènes d'entraînement (médiane ± écart absolu moyen des appuis) ;
 * code de secours généré et haché (jamais stocké en clair).
 */
export function finaliserEnrolement(params: {
  id: string;
  etiquete: string;
  regle: RegleCognitive;
  dureesAppuiMs: readonly number[];
  positionLeurre: CompteCognitif["positionLeurre"];
}): ResultatEnrolement {
  if (params.dureesAppuiMs.length < 3) throw new Error("enrôlement : au moins 3 scènes d'entraînement requises");
  const trie = [...params.dureesAppuiMs].sort((a, b) => a - b);
  const mediane = trie[Math.floor(trie.length / 2)];
  const ecartMoyen = trie.reduce((s, d) => s + Math.abs(d - mediane), 0) / trie.length;
  const ecart = Math.max(90, Math.min(320, Math.round(ecartMoyen)));
  const { code, hash } = genererCodeSecours();
  const compte: CompteCognitif = {
    id: params.id,
    etiquete: params.etiquete,
    regleChiffree: chiffrerRegle(params.regle, params.id),
    tolerance: { appuiMedianMs: Math.round(mediane), ecart },
    positionLeurre: params.positionLeurre,
    compteurC: 0,
    echecsConsecutifs: 0,
    verrouilleJusqua: 0,
    codeSecoursHash: hash,
    creeLe: new Date().toISOString(),
  };
  return { compte, codeSecours: code };
}

export { chiffrerRegle, dechiffrerRegle, type RegleChiffree };
