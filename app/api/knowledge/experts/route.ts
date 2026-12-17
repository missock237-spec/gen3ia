import { REGISTRE_MODÈLES, sélectionnerModèle } from "@/lib/gcke/expert-router";
import { erreurCognitive, exigerAdmin, exigerService } from "@/lib/gcke/api-auth";

/**
 * API ADMIN — Modèles experts (Expert Models de la console cognitive).
 * GET  → registre réel des capacités + démo de sélection.
 * POST { domaine, tâche, difficulté, ramDisponibleMo?, modeEco? } → sélection.
 */
export async function GET(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  return Response.json({ registre: REGISTRE_MODÈLES });
}

export async function POST(request: Request) {
  const refus = (await exigerAdmin(request)) ?? (await exigerService(request.clone()));
  if (refus) return refus;
  try {
    const corps = (await request.json()) as { domaine?: unknown; tâche?: unknown; difficulté?: unknown; ramDisponibleMo?: unknown; modeEco?: unknown };
    const choix = sélectionnerModèle({
      domaine: typeof corps.domaine === "string" ? corps.domaine : "*",
      tâche: typeof corps.tâche === "string" ? corps.tâche : "recherche",
      difficulté: typeof corps.difficulté === "number" ? corps.difficulté : 0.5,
      ramDisponibleMo: typeof corps.ramDisponibleMo === "number" ? corps.ramDisponibleMo : undefined,
      modeEco: corps.modeEco === true,
    });
    return Response.json(choix);
  } catch (e) {
    return erreurCognitive(500, "erreur_moteur", (e as Error).message.slice(0, 200));
  }
}
