/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — PREUVE DE DÉPLOIEMENT OUVRIER (session 10).      */
/*                                                                     */
/* Client de vérification pour un ouvrier VPS EN COURS D'EXÉCUTION :    */
/* soumission signée → lecture du résultat → purge → confirmation de    */
/* disparition. Utilisation :                                           */
/*   GEN3_VPS_OUVRIER_URL=http://127.0.0.1:8787 \                       */
/*   GEN3_ARRIERE_PLAN_SECRET=<secret> \                                */
/*   npx tsx scripts/vps/prouve-ouvrier.ts "votre question"             */
/* Sert de smoke-test après déploiement sur le VPS (même chemin HMAC    */
/* que l'app en production).                                            */
/* ------------------------------------------------------------------ */
import { randomUUID } from "node:crypto";

import { signerPayload } from "@/lib/arriere-plan/signature";

const URL_OUVRIER = process.env.GEN3_VPS_OUVRIER_URL?.trim() ?? "";
const SECRET = process.env.GEN3_ARRIERE_PLAN_SECRET?.trim() ?? "";
const QUESTION = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "Bonjour, qui es-tu ?";

if (!URL_OUVRIER || SECRET.length < 16) {
  console.error("GEN3_VPS_OUVRIER_URL et GEN3_ARRIERE_PLAN_SECRET (≥ 16 car.) requis.");
  process.exit(1);
}

async function appeler(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const enveloppe = signerPayload(payload, SECRET);
  const reponse = await fetch(URL_OUVRIER, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(enveloppe),
  });
  const corps = (await reponse.json()) as Record<string, unknown>;
  if (!reponse.ok) throw new Error(`ouvrier a refusé (${reponse.status}) : ${JSON.stringify(corps)}`);
  return corps;
}

async function main(): Promise<void> {
  const tacheId = randomUUID();
  console.info(`preuve ouvrier ${URL_OUVRIER} — tâche ${tacheId}`);

  // 1. SOUMISSION avec bail expiré (le moteur doit exécuter immédiatement).
  const soumise = await appeler({
    action: "soumettre",
    tacheId,
    conversationId: "preuve-deploy",
    userId: "preuve-deploy",
    question: QUESTION,
    dateLimiteAppareil: Date.now() - 1_000,
  });
  if (soumise.etat !== "executee") throw new Error(`attendu « executee », reçu : ${soumise.etat}`);
  console.info("soumise : exécutée ✓");

  // 2. LECTURE : le résultat est servi par « lire » (jamais dans la
  //    soumission — la copie ne quitte l'ouvrier que pour l'app).
  const lue = await appeler({ action: "lire", tacheId });
  if (lue.etat !== "executee") throw new Error(`lecture : état inattendu ${lue.etat}`);
  const resultat = lue.resultat as { texte: string; dureeMs: number };
  if (!resultat || typeof resultat.texte !== "string") throw new Error("résultat absent");
  console.info(`lue : résultat disponible ✓ (exécution ${resultat.dureeMs} ms)`);
  console.info(`réponse gen3 : ${resultat.texte.slice(0, 120)}${resultat.texte.length > 120 ? "…" : ""}`);

  // 3. PURGE puis confirmation de disparition (MANDAT anti-résidence).
  const purgee = await appeler({ action: "purger", tacheId });
  if (purgee.purger !== true) throw new Error("purge refusée");
  const relue = await appeler({ action: "lire", tacheId });
  if (relue.etat !== "absente") throw new Error(`après purge : état inattendu ${relue.etat}`);
  console.info("purge : aucune donnée résiduelle ✓");

  console.info("PREUVE COMPLÈTE : soumission signée → exécution moteur gen3 → lecture → purge ✓");
}

main().catch((e) => {
  console.error("preuve ÉCHOUÉE :", e instanceof Error ? e.message : e);
  process.exit(1);
});
