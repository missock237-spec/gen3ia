/**
 * CONFIG LIVE DEPUIS L'ENVIRONNEMENT — les variables cibles de la mission
 * GEN3IA LIVE (« GEN3IA_LIVE_ENABLED, MAX_SESSION_DURATION, FRAME_RATE,
 * VISION_PROVIDER… ») deviennent RÉELLEMENT LUES par la gateway au
 * démarrage (contrat honnête : chaque variable a un comportement mesuré,
 * borné et testé — jamais un simple commentaire).
 *
 * Comportements (mesurés dans config-env.test.ts) :
 *  · GEN3IA_LIVE_ENABLED : "false"/"0"/"off" → la gateway REFUSE les hello
 *    (aucune session Live possible) ; défaut ACTIVE.
 *  · GEN3IA_LIVE_FRAME_INTERVAL_MS : intervalle minimal entre frames
 *    acceptées (clamp 200–5000 ms, défaut 900) — pilote le cadre ~1 img/s.
 *  · GEN3IA_LIVE_MAX_SESSION_DURATION_MS : durée de session maximale
 *    (min 60 000, défaut 2 h) — au-delà, la gateway envoie « stop ».
 *  · GEN3IA_LIVE_VISION_PROVIDER : « interne » (défaut, décideur local
 *    réel) | « desactive » (les frames sont relayées mais AUCUNE décision
 *    d'action n'est calculée — observation seule, jamais d'actions).
 *
 * Pur : aucun accès process.env au chargement — l'appelant injecte l'objet
 * (process.env en production, objet fabriqué en tests).
 */

export interface ConfigLive {
  /** La gateway accepte-t-elle les connexions appareil ? */
  active: boolean;
  /** Intervalle minimal entre frames (ms) — borné [200, 5000]. */
  intervalleFrameMs: number;
  /** Durée maximale d'une session Live (ms) — min 60 000. */
  dureeMaxSessionMs: number;
  /** Fournisseur de décision vision : « interne » | « desactive ». */
  fournisseurVision: "interne" | "desactive";
}

const DEFAUTS: ConfigLive = {
  active: true,
  intervalleFrameMs: 900,
  dureeMaxSessionMs: 2 * 60 * 60 * 1000,
  fournisseurVision: "interne",
};

const INTERVALLE_MIN = 200;
const INTERVALLE_MAX = 5000;
const DUREE_MIN = 60_000;
const PROFOND_MAX = 24 * 60 * 60 * 1000;

function nombreBorne(brut: string | undefined, min: number, max: number, defaut: number): number {
  if (!brut) return defaut;
  const n = Number(brut);
  if (!Number.isFinite(n) || n <= 0) return defaut;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Parse la configuration Live depuis un objet d'environnement quelconque. */
export function configLiveDepuisEnv(env: Record<string, string | undefined> = {}): ConfigLive {
  const desactive = ["false", "0", "off"].includes((env.GEN3IA_LIVE_ENABLED ?? "").toLowerCase());
  const fournisseur = env.GEN3IA_LIVE_VISION_PROVIDER === "desactive" ? "desactive" : DEFAUTS.fournisseurVision;
  return {
    active: !desactive,
    intervalleFrameMs: nombreBorne(env.GEN3IA_LIVE_FRAME_INTERVAL_MS, INTERVALLE_MIN, INTERVALLE_MAX, DEFAUTS.intervalleFrameMs),
    dureeMaxSessionMs: Math.min(PROFOND_MAX, nombreBorne(env.GEN3IA_LIVE_MAX_SESSION_DURATION_MS, DUREE_MIN, PROFOND_MAX, DEFAUTS.dureeMaxSessionMs)),
    fournisseurVision: fournisseur,
  };
}

/** Configuration par défaut (démarrage sans environnement spécial). */
export function configParDefaut(): ConfigLive {
  return { ...DEFAUTS };
}
