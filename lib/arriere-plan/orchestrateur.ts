/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — ORCHESTRATEUR (session 10).                      */
/*                                                                     */
/* Décide QUI exécute et RELIE l'app à l'ouvrier VPS :                  */
/*   • balayerConversation : les tâches dont le bail appareil a expiré  */
/*     passent en « repli_vps » et sont poussées à l'ouvrier (date      */
/*     limite = maintenant → exécution immédiate côté VPS) ; les        */
/*     tâches déjà en repli y relisent leur résultat ;                  */
/*   • la sous-déclaration du repli est HONNÊTE : sans URL ni secret    */
/*     configurés, la tâche échoue avec une raison claire plutôt que    */
/*     de pendre indéfiniment ;                                         */
/*   • client VPS INJECTABLE — les tests branchent des doublures, la    */
/*     production branche le client HTTP signé.                         */
/* ------------------------------------------------------------------ */
import "server-only";

import { estIdentifiantTache, signerPayload } from "./signature";
import {
  DELAI_LOCATION_MS,
  TIMEOUT_HTTP_VPS_MS,
  type EtatTache,
  type TacheArrierePlan,
} from "./types";

/** Client ouvrier injectable (HTTP en prod, doublure en tests). */
export interface ClientVps {
  /** Dépose (ou relit) une tâche — renvoie l'état côté ouvrier. */
  soumettre(tache: TacheArrierePlan, dateLimiteAppareil: number): Promise<{ etat: string; resultat?: { texte: string; dureeMs: number } | null; erreur?: string | null } | null>;
  /** Purge la copie VPS (après livraison ou annulation). */
  purger(tacheId: string): Promise<boolean>;
}

export interface ConfigVps {
  readonly url: string;
  readonly secret: string;
}

/** Configuration du repli — null = repli honnêtement indisponible. */
export function configVps(): ConfigVps | null {
  const url = process.env.GEN3_VPS_OUVRIER_URL?.trim() ?? "";
  const secret = process.env.GEN3_ARRIERE_PLAN_SECRET?.trim() ?? "";
  if (!url || !secret || secret.length < 16) return null;
  // M4 (audit 20/12/2026) : la QUESTION et le RÉSULTAT de l'utilisateur
  // traversent ce lien — du texte personnel en clair sur du HTTP est une
  // fuite de confidentialité. HTTPS obligatoire, sauf localhost (dev).
  const hoteLocal = /^(http:\/\/)(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(url);
  if (!hoteLocal && !/^https:\/\//i.test(url)) return null;
  return { url, secret };
}

/** Client HTTP signé vers l'ouvrier VPS (production). */
export function creerClientVpsHttp(config: ConfigVps): ClientVps {
  async function appeler(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const enveloppe = signerPayload(payload, config.secret);
    const controleur = new AbortController();
    const chrono = setTimeout(() => controleur.abort(), TIMEOUT_HTTP_VPS_MS);
    try {
      const reponse = await fetch(config.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(enveloppe),
        signal: controleur.signal,
      });
      if (!reponse.ok) return null;
      return (await reponse.json()) as Record<string, unknown>;
    } catch {
      return null;
    } finally {
      clearTimeout(chrono);
    }
  }
  return {
    async soumettre(tache, dateLimiteAppareil) {
      const reponse = await appeler({
        action: "soumettre",
        tacheId: tache.id,
        conversationId: tache.conversationId,
        userId: tache.idempotenceHash, // identifiant technique, PAS l'uid réel
        question: tache.question,
        dateLimiteAppareil,
      });
      if (!reponse) return null;
      return {
        etat: String(reponse.etat ?? "inconnu"),
        resultat: (reponse.resultat as { texte: string; dureeMs: number } | null) ?? null,
        erreur: (reponse.erreur as string | null) ?? null,
      };
    },
    async purger(tacheId) {
      const reponse = await appeler({ action: "purger", tacheId });
      return Boolean(reponse && reponse.purger === true);
    },
  };
}

export interface DependanceBalayage {
  readonly clientVps: ClientVps | null;
  readonly maintenant?: Date;
  /** Persiste UNE transition via la machine à états (entrepôt) — null si
   *  la transition est interdite : le balayage ne court-circuite jamais
   *  les gardes d'état. */
  readonly persister: (
    tache: TacheArrierePlan,
    vers: EtatTache,
    patch: Partial<TacheArrierePlan>,
  ) => Promise<TacheArrierePlan | null>;
}

export interface ResultatBalayage {
  /** Tâches basculées vers le VPS à ce balayage. */
  readonly replis: number;
  /** Tâches devenues « terminee » (résultat VPS récupéré). */
  readonly recuperees: number;
  /** Tâches passées en échec honnête (repli indisponible, erreur moteur). */
  readonly echecs: number;
}

/** Le bail de l'appareil est-il expiré ? (le repli devient dû) */
export function bailExpiré(tache: TacheArrierePlan, maintenant: Date): boolean {
  if (!tache.locationJusqua) return false;
  return Date.parse(tache.locationJusqua) <= maintenant.getTime();
}

/** Un balayage : la machine à états du côté serveur, en une passe —
 *  chaque changement passe par `persister` (aucune mutation non durable). */
export async function balayerConversation(
  taches: readonly TacheArrierePlan[],
  deps: DependanceBalayage,
): Promise<ResultatBalayage> {
  const maintenant = deps.maintenant ?? new Date();
  const maintenantMs = maintenant.getTime();
  let replis = 0;
  let recuperees = 0;
  let echecs = 0;
  for (const tache of taches) {
    // 1. Bail expiré sous supervision serveur → délégation VPS.
    if (tache.etat === "en_cours_appareil" && bailExpiré(tache, maintenant)) {
      if (!deps.clientVps) {
        // Repli impossible : échec HONNÊTE (jamais pendre en silence).
        await deps.persister(tache, "echec", {
          erreur: "repli VPS indisponible (configuration absente)",
        });
        echecs += 1;
        continue;
      }
      const reponse = await deps.clientVps.soumettre(tache, maintenantMs);
      if (!reponse) {
        // Ouvrier injoignable : on RETENTE au prochain balayage (le bail
        // est prolongé pour éviter le martèlement) — pas d'échec définitif
        // sur une panne réseau ponctuelle.
        await deps.persister(tache, "en_cours_appareil", {
          locationJusqua: new Date(maintenantMs + DELAI_LOCATION_MS).toISOString(),
        });
        continue;
      }
      await deps.persister(tache, "repli_vps", { executeur: "vps" });
      replis += 1;
      if (reponse.etat === "executee") {
        if (reponse.resultat) {
          await deps.persister(tache, "terminee", {
            resultat: reponse.resultat.texte,
            dureeMs: reponse.resultat.dureeMs,
            erreur: null,
          });
          recuperees += 1;
        } else {
          await deps.persister(tache, "echec", {
            erreur: reponse.erreur ?? "exécution VPS en échec",
          });
          echecs += 1;
        }
      }
      continue;
    }
    // 2. Déjà en repli : relire le résultat côté ouvrier.
    if (tache.etat === "repli_vps" && deps.clientVps) {
      const reponse = await deps.clientVps.soumettre(tache, maintenantMs);
      if (reponse?.etat === "executee") {
        if (reponse.resultat) {
          await deps.persister(tache, "terminee", {
            resultat: reponse.resultat.texte,
            dureeMs: reponse.resultat.dureeMs,
            erreur: null,
          });
          recuperees += 1;
        } else {
          await deps.persister(tache, "echec", {
            erreur: reponse.erreur ?? "exécution VPS en échec",
          });
          echecs += 1;
        }
      }
    }
  }
  return { replis, recuperees, echecs };
}

/** Garde d'usage : identifiant de tâche validé avant tout appel externe. */
export function tacheIdValide(id: string): boolean {
  return estIdentifiantTache(id);
}
