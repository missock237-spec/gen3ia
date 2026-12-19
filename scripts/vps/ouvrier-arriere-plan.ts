/* ------------------------------------------------------------------ */
/* ARRIÈRE-PLAN GEN3 — LANCEUR DE L'OUVRIER VPS (session 10).           */
/*                                                                     */
/* Service autonome déployé sur le VPS (aucune dépendance Next) :       */
/*   npx tsx scripts/vps/ouvrier-arriere-plan.ts --port 8787            */
/*                                                                     */
/*   • moteur = GEN3 RÉEL (cortex + résolveur de la plateforme) : le    */
/*     repli répond avec le même moteur qu'en direct, pas un simulacre ;*/
/*   • liaison 127.0.0.1 par défaut — derrière un proxy/tunnel ;        */
/*     --hote 0.0.0.0 pour exposer (HMAC obligatoire sur chaque action) ;*/
/*   • secret via GEN3_ARRIERE_PLAN_SECRET (exit honnête si absent) ;   */
/*   • mémoire seule : aucun fichier utilisateur écrit, purge           */
/*     automatique TTL + wipe à l'arrêt.                                */
/* ------------------------------------------------------------------ */
import { createServer } from "node:http";

import { creerOuvrierVps, type MoteurVps } from "@/lib/arriere-plan/ouvrier-vps";
import { secretArrierePlan } from "@/lib/arriere-plan/signature";

const args = process.argv.slice(2);
const valeur = (cle: string, defaut: string): string => {
  const indice = args.indexOf(`--${cle}`);
  return indice >= 0 && args[indice + 1] ? args[indice + 1] : defaut;
};

async function construireMoteurGen3(): Promise<MoteurVps> {
  // MOTEUR GEN3 RÉEL : le cortex est reconstruit à chaque démarrage
  // (corpus d'amorçage intégré) — la même base qu'en direct.
  const { CortexLangagierGen3 } = await import("@/lib/neural/generation/language");
  const { resoudre } = await import("@/lib/entrainement-masse/resolveur");
  const cortex = new CortexLangagierGen3();
  return async (question: string) => {
    const reponse = await resoudre(question, cortex, new Map(), { autoriserWeb: false });
    return { texte: reponse.refus ? reponse.texte : reponse.texte };
  };
}

async function main(): Promise<void> {
  const secret = secretArrierePlan();
  if (!secret) {
    console.error(
      "GEN3_ARRIERE_PLAN_SECRET absent ou trop court (≥ 16 caractères) : refus de démarrer sans signature HMAC.",
    );
    process.exit(1);
  }
  const moteur = await construireMoteurGen3();
  const ouvrier = creerOuvrierVps({ secret, moteur });
  const hote = valeur("hote", "127.0.0.1");
  const port = Number(valeur("port", "8787"));
  const serveur = createServer(ouvrier.gestionnaire);
  serveur.listen(port, hote, () => {
    console.info(`ouvrier arrière-plan GEN3 : http://${hote}:${port} — mémoire seule, purge TTL active`);
  });
  const fermer = (): void => {
    ouvrier.arreter(); // wipe mémoire (aucune donnée résiduelle)
    serveur.close(() => process.exit(0));
  };
  process.on("SIGTERM", fermer);
  process.on("SIGINT", fermer);
}

main().catch((e) => {
  console.error("démarrage ouvrier impossible :", e instanceof Error ? e.message : e);
  process.exit(1);
});
