/**
 * CONNEXION COGNITIVE — RÈGLE MENTALE EN 3 BRIQUES (Phase 1).
 *
 * Arbre compact : critère principal + critère secondaire + modificateur
 * gestuel (complexité cognitive limitée, combinatoire maximale :
 * > 5 000 règles distinctes possibles).
 *
 * Représentation canonique chiffrée : jamais stockée en clair côté
 * serveur, jamais exposée au client après l'enrôlement (AES-256-GCM,
 * clé maître dédiée). La logique de SÉLECTION pure est dans
 * selection.ts (isomorphe) — ce fichier n'ajoute que la validation et
 * le chiffrement côté serveur.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { CleAttribut } from "./attributs";
import { CATALOGUE_ATTRIBUTS } from "./attributs";
import type { RegleCognitive } from "./selection";

export type { Critere, ModificateurGestuel, RegleCognitive } from "./selection";
export { selectionnerObjets, selectionAvecRotation, regleInversee, valeurOrdonnee, ROTATION_PERIODE, variantePourC } from "./selection";

/** Attributs autorisés pour chaque brique (forme = angularité pour le secondaire). */
const ATTRIBUTS_PRINCIPAUX: readonly CleAttribut[] = ["vitesse", "taille", "luminance", "opacite", "courbure", "pulsation"];
const ATTRIBUTS_SECONDAIRES: readonly CleAttribut[] = ["forme", "texture", "rotation", "profondeur", "vitesse", "taille"];

export function attributsPrincipaux(): readonly CleAttribut[] {
  return ATTRIBUTS_PRINCIPAUX;
}

export function attributsSecondaires(): readonly CleAttribut[] {
  return ATTRIBUTS_SECONDAIRES;
}

/** Validation d'une règle soumise à l'enrôlement (entrée utilisateur). */
export function validerRegle(r: unknown): RegleCognitive {
  const regle = r as RegleCognitive;
  if (!regle?.principal?.attribut || !regle?.secondaire?.attribut || !regle?.gestuel?.type) {
    throw new Error("règle incomplète");
  }
  if (!ATTRIBUTS_PRINCIPAUX.includes(regle.principal.attribut)) throw new Error(`attribut principal interdit : ${regle.principal.attribut}`);
  if (!ATTRIBUTS_SECONDAIRES.includes(regle.secondaire.attribut)) throw new Error(`attribut secondaire interdit : ${regle.secondaire.attribut}`);
  if (regle.principal.sens !== "min" && regle.principal.sens !== "max") throw new Error("sens principal invalide");
  if (regle.secondaire.sens !== "min" && regle.secondaire.sens !== "max") throw new Error("sens secondaire invalide");
  if (regle.gestuel.type !== "appui_long" && regle.gestuel.type !== "toucher_rapide") throw new Error("geste invalide");
  if (regle.gestuel.objet !== "premier" && regle.gestuel.objet !== "second") throw new Error("objet du geste invalide");
  if (!Number.isFinite(regle.gestuel.dureeMs) || regle.gestuel.dureeMs < 150 || regle.gestuel.dureeMs > 1500) throw new Error("durée d'appui hors bornes (150-1500 ms)");
  return { principal: { ...regle.principal }, secondaire: { ...regle.secondaire }, gestuel: { ...regle.gestuel } };
}

/** Étiquettes lisibles des attributs (vecteur canonique type ATTR_SPEED_MIN). */
const ETIQUETTES: Record<CleAttribut, string> = {
  forme: "ATTR_SHAPE_ANGULAR",
  luminance: "ATTR_LUMINANCE",
  taille: "ATTR_SIZE",
  vitesse: "ATTR_SPEED",
  courbure: "ATTR_CURVATURE",
  rotation: "ATTR_SPIN",
  opacite: "ATTR_OPACITY",
  texture: "ATTR_TEXTURE",
  pulsation: "ATTR_PULSE",
  profondeur: "ATTR_DEPTH",
};

/** Vecteur canonique logique : ex « ATTR_SPEED_MIN -> ATTR_SHAPE_ANGULAR_MAX + HOLD_FIRST_700MS ». */
export function vecteurCanonique(regle: RegleCognitive): string {
  const geste = regle.gestuel.type === "appui_long" ? "HOLD" : "TAP";
  const objet = regle.gestuel.objet === "premier" ? "FIRST" : "SECOND";
  return `${ETIQUETTES[regle.principal.attribut]}_${regle.principal.sens.toUpperCase()} -> ${ETIQUETTES[regle.secondaire.attribut]}_${regle.secondaire.sens.toUpperCase()} + ${geste}_${objet}_${Math.round(regle.gestuel.dureeMs)}MS`;
}

/* ------------------- Chiffrement de la représentation canonique ------------------- */

/**
 * Clé maître DÉDIÉE (jamais la clé de session, jamais les credentials
 * Firebase). Production : CONNEXION_COGNITIVE_MASTER_KEY (>= 32 chars).
 * Développement : dérivée stable des variables locales — le vecteur
 * canonique n'est JAMAIS stocké en clair.
 */
function cleMaitre(): Buffer {
  const explicite = process.env.CONNEXION_COGNITIVE_MASTER_KEY?.trim();
  if (explicite && explicite.length >= 32) {
    return createHash("sha256").update(`connexion-cognitive|${explicite}`).digest();
  }
  const base = `${process.env.SESSION_SECRET ?? "dev-gen3ia"}|connexion-cognitive|master`;
  return createHash("sha256").update(base).digest();
}

export interface RegleChiffree {
  readonly iv: string;
  readonly donnees: string;
  readonly tag: string;
}

/** Chiffre la règle (AES-256-GCM) — stockage serveur uniquement. */
export function chiffrerRegle(regle: RegleCognitive, compteId: string): RegleChiffree {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cleMaitre(), iv);
  cipher.setAAD(Buffer.from(compteId));
  const donnees = Buffer.concat([cipher.update(JSON.stringify(regle), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), donnees: donnees.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

/** Déchiffre la règle (résolution miroir serveur) — jamais envoyé au client. */
export function dechiffrerRegle(chiffree: RegleChiffree, compteId: string): RegleCognitive {
  const decipher = createDecipheriv("aes-256-gcm", cleMaitre(), Buffer.from(chiffree.iv, "base64"));
  decipher.setAAD(Buffer.from(compteId));
  decipher.setAuthTag(Buffer.from(chiffree.tag, "base64"));
  const clair = Buffer.concat([decipher.update(Buffer.from(chiffree.donnees, "base64")), decipher.final()]).toString("utf8");
  return JSON.parse(clair) as RegleCognitive;
}

/* ------------------- Code de secours (récupération hors-bande) ------------------- */

const ALPHABET_SECOURS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sans I, O, 0, 1 (ambiguïtés)

/** Génère un code de secours lisible : 4 groupes de 5 caractères. */
export function genererCodeSecours(): { code: string; hash: string } {
  const groupes: string[] = [];
  for (let g = 0; g < 4; g++) {
    let groupe = "";
    const octets = randomBytes(5);
    for (let i = 0; i < 5; i++) groupe += ALPHABET_SECOURS[octets[i] % ALPHABET_SECOURS.length];
    groupes.push(groupe);
  }
  const code = groupes.join("-");
  return { code, hash: hacherCodeSecours(code) };
}

/** Hachage lent du code de secours (scrypt + sel) — jamais en clair. */
export function hacherCodeSecours(code: string): string {
  const sel = randomBytes(16);
  const derive = scryptSync(code.toUpperCase().replace(/\s/g, ""), sel, 32);
  return `${sel.toString("base64")}:${derive.toString("base64")}`;
}

/** Vérifie un code de secours contre son hachage (temps constant). */
export function verifierCodeSecours(code: string, hache: string): boolean {
  const [selB64, deriveB64] = hache.split(":");
  if (!selB64 || !deriveB64) return false;
  const attendu = Buffer.from(deriveB64, "base64");
  const calcule = scryptSync(code.toUpperCase().replace(/\s/g, ""), Buffer.from(selB64, "base64"), attendu.length);
  return attendu.length === calcule.length && timingSafeEqual(attendu, calcule);
}

/** Le catalogue reste exporté pour l'UI d'enrôlement (choix des briques). */
export { CATALOGUE_ATTRIBUTS };
