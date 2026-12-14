/**
 * PLANIFICATEUR EULER — reproduction exacte du `EulerDiscreteScheduler` de
 * diffusers pour le backbone SD-Turbo, à partir du `scheduler_config.json`
 * livré avec le bundle.
 *
 * POURQUOI CE MODULE (constat 2026-12-14, mesuré avec les vrais poids) :
 * le runtime photoréaliste appliquait un planning LINÉAIRE maison
 * (`sigma = sigmaMax * (1 - pas/T)`) et un pas d'Euler qui re-multipliait les
 * latents par `sigma/sigmaMax` à chaque itération (double mise à l'échelle).
 * Conséquences mesurées sur SD-Turbo 512×512 :
 *   · 1 pas  : correct (sigma/sigmaMax = 1, une seule itération) ;
 *   · 2 pas  : bruit coloré (« con con con… » au descripteur) ;
 *   · 4 pas  : image hors sujet (un oiseau sur une feuille au lieu du sujet).
 * Le vrai planning SD-Turbo (`timestep_spacing: "trailing"`, betas
 * `scaled_linear`) donne sigma = [14.6146, 4.0817, 1.6129, 0.6932, 0] pour
 * 4 pas, là où le planning linéaire produisait [14.61, 10.96, 7.31, 3.66].
 *
 * Module PUR (aucune dépendance Node) : testable sans ONNX ni poids.
 */

/** Sous-ensemble du `scheduler_config.json` réellement utilisé. */
export interface ConfigPlanificateur {
  beta_start?: number;
  beta_end?: number;
  beta_schedule?: string;
  num_train_timesteps?: number;
  timestep_spacing?: "linspace" | "leading" | "trailing";
  steps_offset?: number;
  prediction_type?: "epsilon" | "v_prediction" | "sample";
  trained_betas?: number[] | null;
}

/** Planning résolu : un timestep et un sigma par pas, plus le sigma final 0. */
export interface PlanificateurEuler {
  timesteps: number[];
  /** Longueur = pas + 1 ; `sigmas[pas]` vaut toujours 0 (dernier état propre). */
  sigmas: number[];
  predictionType: "epsilon" | "v_prediction" | "sample";
  pas: number;
}

const BETA_START_DEFAUT = 0.00085;
const BETA_END_DEFAUT = 0.012;
const PAS_TOTAUX_DEFAUT = 1000;

/** Betas du planning — `scaled_linear` (SD 1.x/2.x, donc SD-Turbo) ou linéaire. */
export function betasDepuisConfig(cfg: ConfigPlanificateur): Float64Array {
  const n = Math.max(2, Math.trunc(cfg.num_train_timesteps ?? PAS_TOTAUX_DEFAUT));
  const betas = new Float64Array(n);
  if (Array.isArray(cfg.trained_betas) && cfg.trained_betas.length === n) {
    for (let i = 0; i < n; i++) betas[i] = cfg.trained_betas[i];
    return betas;
  }
  const debut = cfg.beta_start ?? BETA_START_DEFAUT;
  const fin = cfg.beta_end ?? BETA_END_DEFAUT;
  if (cfg.beta_schedule === "scaled_linear") {
    const a = Math.sqrt(debut);
    const b = Math.sqrt(fin);
    for (let i = 0; i < n; i++) {
      const v = a + ((b - a) * i) / (n - 1);
      betas[i] = v * v;
    }
    return betas;
  }
  for (let i = 0; i < n; i++) betas[i] = debut + ((fin - debut) * i) / (n - 1);
  return betas;
}

/** Sigmas k-diffusion : sqrt((1 - ᾱ) / ᾱ), indexés par timestep d'entraînement. */
export function sigmasDepuisBetas(betas: Float64Array): Float64Array {
  const sigmas = new Float64Array(betas.length);
  let alphaBarre = 1;
  for (let i = 0; i < betas.length; i++) {
    alphaBarre *= 1 - betas[i];
    sigmas[i] = Math.sqrt((1 - alphaBarre) / alphaBarre);
  }
  return sigmas;
}

/**
 * Timesteps du planning, avec la même arithmétique que diffusers :
 * `trailing` (défaut SD-Turbo) descend depuis la fin de l'entraînement,
 * `leading` monte depuis 0 (avec `steps_offset`), `linspace` répartit.
 */
export function timestepsDepuisConfig(
  cfg: ConfigPlanificateur,
  pas: number,
): number[] {
  const n = Math.max(2, Math.trunc(cfg.num_train_timesteps ?? PAS_TOTAUX_DEFAUT));
  const total = Math.max(1, Math.trunc(pas));
  const espacement = cfg.timestep_spacing ?? "leading";
  const timesteps: number[] = [];
  if (espacement === "trailing") {
    const ratio = n / total;
    for (let i = 0; i < total; i++) {
      timesteps.push(Math.round(n - i * ratio) - 1);
    }
    return timesteps;
  }
  if (espacement === "linspace") {
    for (let i = 0; i < total; i++) {
      timesteps.push(Math.round((n - 1) - (i * (n - 1)) / total));
    }
    return timesteps;
  }
  const ratio = Math.floor(n / total);
  const offset = cfg.steps_offset ?? 1;
  for (let i = 0; i < total; i++) timesteps.push(i * ratio + offset);
  return timesteps.reverse();
}

/** Interpolation linéaire des sigmas aux timesteps choisis (comme numpy.interp). */
function interpolerSigmas(
  sigmas: Float64Array,
  timesteps: readonly number[],
): number[] {
  const n = sigmas.length;
  return timesteps.map((t) => {
    const borne = Math.min(Math.max(t, 0), n - 1);
    const i0 = Math.floor(borne);
    const i1 = Math.min(n - 1, i0 + 1);
    const f = borne - i0;
    return sigmas[i0] * (1 - f) + sigmas[i1] * f;
  });
}

/** Construit le planning complet pour un nombre de pas donné. */
export function construirePlanificateurEuler(
  cfg: ConfigPlanificateur,
  pas: number,
): PlanificateurEuler {
  const total = Math.max(1, Math.min(16, Math.trunc(pas) || 1));
  const betas = betasDepuisConfig(cfg);
  const sigmasComplets = sigmasDepuisBetas(betas);
  const timesteps = timestepsDepuisConfig(cfg, total);
  const sigmas = interpolerSigmas(sigmasComplets, timesteps);
  // diffusers ajoute un sigma nul final : l'état livré est entièrement débruité.
  sigmas.push(0);
  return {
    timesteps,
    sigmas,
    predictionType: cfg.prediction_type ?? "epsilon",
    pas: total,
  };
}

/**
 * Sortie du UNet → x0 (image latente prédite), selon le `prediction_type`
 * déclaré par le bundle. SD-Turbo est en `epsilon` ; `v_prediction` reste
 * supporté pour les backbones dérivés qui l'utilisent.
 */
export function predireX0(
  latents: Float32Array,
  epsilon: Float32Array,
  sigma: number,
  predictionType: PlanificateurEuler["predictionType"],
): Float32Array {
  const x0 = new Float32Array(latents.length);
  const denom = sigma * sigma + 1;
  const racine = Math.sqrt(denom);
  for (let i = 0; i < latents.length; i++) {
    if (predictionType === "v_prediction") {
      x0[i] = epsilon[i] * (-sigma / racine) + latents[i] / denom;
    } else if (predictionType === "sample") {
      x0[i] = epsilon[i];
    } else {
      x0[i] = latents[i] - sigma * epsilon[i];
    }
  }
  return x0;
}

/**
 * Pas d'Euler déterministe (k-diffusion / diffusers) :
 *   entrée UNet = latents / sqrt(σ² + 1)
 *   dérivée    = (latents − x0) / σ
 *   latents    = latents + dérivée · (σ_next − σ)
 * Aucune re-mise à l'échelle des latents par σ/σ_max (l'erreur corrigée ici).
 */
export function pasEuler(
  latents: Float32Array,
  epsilon: Float32Array,
  sigma: number,
  sigmaSuivant: number,
  predictionType: PlanificateurEuler["predictionType"],
): Float32Array {
  const x0 = predireX0(latents, epsilon, sigma, predictionType);
  const dt = sigmaSuivant - sigma;
  const sortie = new Float32Array(latents.length);
  const sigmaSecurise = sigma === 0 ? 1e-8 : sigma;
  for (let i = 0; i < latents.length; i++) {
    sortie[i] = latents[i] + ((latents[i] - x0[i]) / sigmaSecurise) * dt;
  }
  return sortie;
}

/** Entrée UNet normalisée (`scale_model_input`) pour un sigma donné. */
export function normaliserEntreeUnet(
  latents: Float32Array,
  sigma: number,
): Float32Array {
  const facteur = Math.sqrt(sigma * sigma + 1);
  const sortie = new Float32Array(latents.length);
  for (let i = 0; i < latents.length; i++) sortie[i] = latents[i] / facteur;
  return sortie;
}
